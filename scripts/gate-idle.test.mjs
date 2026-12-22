import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const gate = fileURLToPath(new URL("./gate.sh", import.meta.url));

// A test of the scripts never waits on the machine's own work (T3050). gate.sh sweeps old folders
// from TMPDIR on every call, and when one is old it reads every process's open files (27 s on a
// loaded machine): these tests' gates sweep an empty folder of their own.
const ownTmp = mkdtempSync(join(tmpdir(), "smithable-gate-idle-tmp-"));
process.env.TMPDIR = ownTmp;
process.on("exit", () => rmSync(ownTmp, { recursive: true, force: true }));
// verify.sh exports this to its own children: the tests below ask for the real answer.
delete process.env.GATE_IDLE_GATES_ONLY;
// The machine's own load must not hold these gates up (T2817): the one test of the wait sets it itself.
process.env.GATE_LOAD_WAIT = "0";
// Tests of the boot sweep provide their own systemctl. Other tests have no boot in progress.
const ownBin = join(ownTmp, "bin");
mkdirSync(ownBin);
writeFileSync(join(ownBin, "systemctl"), "#!/bin/sh\necho active\n", { mode: 0o755 });
process.env.PATH = `${ownBin}:${process.env.PATH}`;
// Out of any repository too: in a worktree, gate.sh first lints the files it changed against main,
// minutes on a loaded machine and a branch far behind main. The one test of that lint (T1780) makes
// a repository of its own.
const away = mkdtempSync(join(ownTmp, "cwd-"));
process.chdir(away);
// Only to end a test that hangs: a loaded machine must never reach it (T2299). What would hold a
// gate up in a broken one sleeps longer, so it is r.error that tells.
const HANG = 300_000;
// A job that waits for the file "left". It ends by itself: a gate killed over it (HANG, or a run cut
// off) does not take its job along, and would leave it polling for ever (T2325).
const untilLeft = (turns = HANG / 200, each = "") =>
  `n=0; until [ -s "$GATE_HOME/left" ]; do n=$((n + 1)); [ -d "$GATE_HOME" ] && [ "$n" -le ${turns} ] || exit 1; ${each}sleep 0.2; done`;
const idle = (home) =>
  spawnSync("bash", [gate, "--idle"], { env: { ...process.env, GATE_HOME: home }, timeout: HANG })
    .status;

test("--idle: 0 on an empty queue, 1 while a gate holds the lock or a live one waits", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "smithable-gate-idle-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  assert.equal(idle(home), 0, "nothing runs or waits");

  // One process takes the lock, says so, and holds it until its stdin closes.
  const holder = spawn("bash", [
    "-c",
    'exec 9>>"$0"; flock 9; echo locked; read -r _',
    join(home, ".gate-lock"),
  ]);
  t.after(() => holder.kill());
  await new Promise((done) => holder.stdout.once("data", done));
  assert.equal(idle(home), 1, "a gate holds the lock");
  const exited = new Promise((done) => holder.on("exit", done));
  holder.stdin.end();
  await exited;
  assert.equal(idle(home), 0, "the lock is free again");

  writeFileSync(join(home, ".gate-queue", `1.${process.pid}`), "a\t/tmp/wt\n");
  assert.equal(idle(home), 1, "a live gate waits");
  rmSync(join(home, ".gate-queue", `1.${process.pid}`));
  writeFileSync(join(home, ".gate-queue", "2.999999999"), "b\t/tmp/wt\n");
  assert.equal(idle(home), 0, "a ticket whose process is gone is dropped, not counted");
});

test("an argument it does not know exits 2 and queues no gate", () => {
  const home = mkdtempSync(join(tmpdir(), "smithable-gate-args-"));
  try {
    for (const args of [["--idel"], ["--idle", "now"], ["check"]]) {
      const r = spawnSync("bash", [gate, ...args], {
        env: { ...process.env, GATE_HOME: home, SESSION: "t" },
        encoding: "utf8",
      });
      assert.equal(r.status, 2, args.join(" "));
      assert.match(r.stderr, /no gate started/);
    }
    assert.equal(idle(home), 0, "no ticket was left in the queue");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("while its checks run, the log gets the load and the busiest processes", () => {
  const home = mkdtempSync(join(tmpdir(), "smithable-gate-load-"));
  try {
    const bin = join(home, "bin");
    mkdirSync(bin);
    // Let the sampler reach top before the job ends, even if the sampler starts late.
    writeFileSync(
      join(bin, "top"),
      '#!/bin/sh\nprintf "top - first\ntop - second\n999999999 x x x x x x x 12.5\n"\necho sampled > "$GATE_HOME/left"\n',
      { mode: 0o755 },
    );
    const r = spawnSync("bash", [gate], {
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        GATE_HOME: home,
        SESSION: "t",
        GATE_RUN: untilLeft(),
        GATE_LOAD_EVERY: "1",
      },
      encoding: "utf8",
      timeout: HANG,
    });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /gate\.sh: \d\d:\d\d load [\d.]+ [\d.]+ [\d.]+; busiest:\n/);
    // The gate can finish while the sampler formats its rows (T1553).
    for (const row of r.stdout.split("\n").filter((line) => line.startsWith("  "))) {
      assert.match(row, /^ {2}999999999 12\.5% .* in -$/);
    }
    assert.doesNotMatch(r.stdout, / in \//, "no full path");
    assert.equal(idle(home), 0, "the lock is free again");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a process the sampler leaves behind does not keep the lock (T1836)", () => {
  const home = mkdtempSync(join(tmpdir(), "smithable-gate-left-"));
  const left = join(home, "left");
  // One line for each sample: a slow machine may take more than one before the job ends.
  const pids = () => readFileSync(left, "utf8").split("\n").filter(Boolean).map(Number);
  try {
    // A top that leaves a process of its own, as a sampler's grandchild outlives the gate under load.
    const bin = join(home, "bin");
    mkdirSync(bin);
    writeFileSync(
      join(bin, "top"),
      '#!/bin/sh\nsleep 3600 >/dev/null 2>&1 &\necho $! >> "$GATE_HOME/left"\n',
      { mode: 0o755 },
    );
    const r = spawnSync("bash", [gate], {
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        GATE_HOME: home,
        SESSION: "t",
        // The job ends only once the sampler has left its process behind.
        GATE_RUN: untilLeft(),
        GATE_LOAD_EVERY: "1",
      },
      encoding: "utf8",
      timeout: HANG,
    });
    assert.equal(r.error, undefined, "the gate ended by itself");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(idle(home), 0, "the lock is free again");
    assert.ok(process.kill(pids()[0], 0), "the process left behind is still running");
  } finally {
    if (existsSync(left)) spawnSync("kill", pids().map(String));
    rmSync(home, { recursive: true, force: true });
  }
});

test("the wait for that file ends without it, and when its folder goes (T2325)", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "smithable-gate-wait-"));
  const wait = (folder, turns) =>
    spawnSync("bash", ["-c", untilLeft(turns)], {
      env: { ...process.env, GATE_HOME: folder },
      timeout: HANG / 2,
    });
  try {
    assert.equal(wait(home, 2).status, 1, "bounded");
    // The folder goes while the job waits, so a job that looked for it once would stay.
    const folder = join(home, "folder");
    mkdirSync(folder);
    // It speaks each turn, after it has found the folder.
    const job = spawn("bash", ["-c", untilLeft(undefined, "echo up; ")], {
      env: { ...process.env, GATE_HOME: folder },
      timeout: HANG / 2,
    });
    t.after(() => job.kill());
    const ended = once(job, "close");
    let turns = 0;
    for await (const line of createInterface({ input: job.stdout })) {
      assert.equal(line, "up");
      if (++turns === 2) {
        rmSync(folder, { recursive: true });
        break;
      }
    }
    assert.equal(turns, 2, "it checks again while the folder is there");
    assert.deepEqual(await ended, [1, null], "no folder, no wait");
    writeFileSync(join(home, "left"), "1\n");
    assert.equal(wait(home, 2).status, 0, "the file is there");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("the gate's own status comes back, and the sampler ends with it at once", () => {
  const home = mkdtempSync(join(tmpdir(), "smithable-gate-status-"));
  try {
    const r = spawnSync("bash", [gate], {
      env: {
        ...process.env,
        GATE_HOME: home,
        SESSION: "t",
        GATE_RUN: "exit 37",
        GATE_LOAD_EVERY: "3600",
      },
      encoding: "utf8",
      timeout: HANG,
    });
    assert.equal(r.error, undefined, "no sampler kept the output open");
    assert.equal(r.status, 37, r.stderr);
    assert.match(r.stdout, /^gate\.sh: times: queued \d+s, job \d+s; \d+s run, exit 37\.$/m);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("while a step runs, a file beside the lock names it, and it goes with the step", () => {
  const home = mkdtempSync(join(tmpdir(), "smithable-gate-step-"));
  try {
    const r = spawnSync("bash", [gate], {
      env: {
        ...process.env,
        GATE_HOME: home,
        SESSION: "t",
        GATE_RUN: 'cat "$GATE_HOME/.gate-lock.step"',
      },
      encoding: "utf8",
      timeout: HANG,
    });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^job$/m);
    assert.ok(!existsSync(join(home, ".gate-lock.step")));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a gate waits while the boot's clean-up of /tmp runs, and no longer than its limit", () => {
  const home = mkdtempSync(join(tmpdir(), "smithable-gate-sweep-"));
  try {
    // A systemctl that says "activating" until it has been asked as often as there are lines in left.
    const bin = join(home, "bin");
    mkdirSync(bin);
    // SECONDS is normally wall time. Freeze it in this gate's Bash and advance it only
    // when the sweep sleeps, so the deadline is independent of scheduling delays.
    const clock = join(home, "clock.sh");
    writeFileSync(
      clock,
      'unset SECONDS\nSECONDS=0\nsleep() { if [ "$1" = 0.123 ]; then SECONDS=$((SECONDS + 1)); else command sleep "$@"; fi; }\n',
    );
    writeFileSync(
      join(bin, "systemctl"),
      '#!/bin/sh\necho x >> "$ASKED"\n[ "$(wc -l < "$ASKED")" -le "$SWEEPING" ] && echo activating || echo active\n',
      { mode: 0o755 },
    );
    const run = (sweeping, env = {}) => {
      rmSync(join(home, "asked"), { force: true });
      return spawnSync("bash", [gate], {
        env: {
          ...process.env,
          PATH: `${bin}:${process.env.PATH}`,
          ASKED: join(home, "asked"),
          SWEEPING: String(sweeping),
          BASH_ENV: clock,
          GATE_SWEEP_EVERY: "0.123",
          GATE_HOME: home,
          SESSION: "t",
          GATE_RUN: 'echo "ran after $(wc -l < "$ASKED")"',
          ...env,
        },
        encoding: "utf8",
        timeout: HANG,
      });
    };
    const waited = run(2);
    assert.equal(waited.status, 0, waited.stderr);
    assert.match(waited.stdout, /waiting for the boot's clean-up[\s\S]*ran after 3\n/);
    const none = run(0);
    assert.doesNotMatch(none.stdout, /clean-up/);
    assert.match(none.stdout, /ran after 1\n/);
    const limited = run(1000, { GATE_SWEEP_MAX: "2" });
    assert.equal(limited.status, 0, limited.stderr);
    assert.match(limited.stdout, /waiting for the boot's clean-up[\s\S]*ran after 3\n/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a gate waits for the load to fall below the cores, no longer than its limit, and not at 0 (T2817)", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "smithable-gate-load-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const loadfile = join(home, "loadavg");
  const gateRun = (load, env = {}, onOut) =>
    new Promise((resolve) => {
      writeFileSync(loadfile, `${load} 1.00 1.00 1/100 1\n`);
      const child = spawn("bash", [gate], {
        timeout: HANG,
        env: {
          ...process.env,
          GATE_HOME: home,
          SESSION: "t",
          GATE_RUN: "echo job-ran",
          GATE_LOADAVG: loadfile,
          GATE_LOAD_POLL: "1",
          GATE_LOAD_WAIT: "900",
          TEST_PATIENCE: "",
          ...env,
        },
      });
      let out = "";
      child.stdout.on("data", (d) => {
        out += d;
        onOut?.(out);
      });
      child.on("close", (status) => resolve({ status, out }));
    });
  const quiet = await gateRun("0.10");
  assert.equal(quiet.status, 0);
  assert.doesNotMatch(quiet.out, /waiting for it to fall/);
  const off = await gateRun("999.00", { GATE_LOAD_WAIT: "0" });
  assert.equal(off.status, 0);
  assert.doesNotMatch(off.out, /waiting for it to fall/);
  // The low load is written when the gate says it waits, not after a time: a busy machine reaches that line late.
  let lowered = false;
  const fell = await gateRun("999.00", {}, (out) => {
    if (lowered || !/waiting for it to fall/.test(out)) return;
    lowered = true;
    // Put in place whole: a file written over is empty for a moment, and the gate may read it then.
    writeFileSync(`${loadfile}.new`, "0.20 1.00 1.00 1/100 1\n");
    renameSync(`${loadfile}.new`, loadfile);
  });
  assert.equal(fell.status, 0);
  assert.match(
    fell.out,
    /load 999.00 on \d+ cores: waiting for it to fall below the cores, 900 seconds at most[\s\S]*went on after \d+ seconds, load 0.20\.[\s\S]*job-ran/,
  );
  assert.match(fell.out, /TEST_PATIENCE=2/);
  // The looks are further apart than the limit: the last wait is cut to what is left of it.
  const limited = await gateRun("999.00", { GATE_LOAD_WAIT: "2", GATE_LOAD_POLL: "600" });
  assert.equal(limited.status, 0);
  assert.match(
    limited.out,
    /went on after \d+ seconds, load 999.00\.[\s\S]*TEST_PATIENCE=3[\s\S]*job-ran/,
  );
});

test("a job of its own waits a minute for the load at most, a gate fifteen (T4792)", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "smithable-gate-load-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  // A folder with no checks of its own: the gate is ended once it has said how long it waits.
  mkdirSync(join(home, "scripts"));
  writeFileSync(join(home, "scripts/gate-ports.mjs"), "");
  const loadfile = join(home, "loadavg");
  writeFileSync(loadfile, "999.00 1.00 1.00 1/100 1\n");
  const said = (env) =>
    new Promise((resolve) => {
      const child = spawn("bash", [gate], {
        cwd: home,
        timeout: HANG,
        killSignal: "SIGKILL",
        env: {
          ...process.env,
          GATE_HOME: home,
          SESSION: "t",
          GATE_LOADAVG: loadfile,
          GATE_LOAD_POLL: "1",
          GATE_LOAD_WAIT: "",
          // Another's unit run or a boot's clean-up is not waited for here.
          GATE_VERIFY_MAX: "0",
          GATE_SWEEP_MAX: "0",
          ...env,
        },
      });
      let out = "";
      child.stdout.on("data", (d) => {
        out += d;
        if (/seconds at most/.test(out)) child.kill("SIGKILL");
      });
      child.on("close", () => resolve(out));
    });
  assert.match(await said({ GATE_RUN: "echo job-ran" }), /below the cores, 60 seconds at most/);
  assert.match(await said({ GATE_RUN: "" }), /below the cores, 900 seconds at most/);
  assert.match(
    await said({ GATE_RUN: "echo job-ran", GATE_LOAD_WAIT: "900" }),
    /below the cores, 900 seconds at most/,
  );
});

// The change is GATE_CHANGED alone: HEAD against HEAD, so no output differs and nothing is stale.
// The planner reads this repository, so these gates run in it.
const plan = (changed, env = {}) =>
  spawnSync("bash", [gate, "--plan"], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: {
      ...process.env,
      SESSION: "t",
      GATE_BASICS_DONE: "",
      GATE_CHANGED: changed,
      GATE_BASE: "HEAD",
      GATE_HEAD: "HEAD",
      GATE_ALL_APPS: "",
      GATE_BRANCH: "no-such-branch",
      ...env,
    },
    encoding: "utf8",
  }).stdout;

test("a change to the example apps' check alone runs no Studio check", () => {
  assert.match(
    plan("scripts/test-apps.mjs\nscripts/test-apps-parallel.mjs"),
    /^apps=all studio=no /,
  );
  assert.match(plan("scripts/test-apps.mjs\npackages/core/src/a.ts"), /^apps=all studio=yes /);
});

test("only CI's gate skips lint and the units, and only when told", () => {
  const changed = "packages/core/src/a.ts";
  assert.match(plan(changed, { SESSION: "ci", GATE_BASICS_DONE: "1" }), /units are skipped/);
  assert.doesNotMatch(plan(changed, { GATE_BASICS_DONE: "1" }), /skipped/);
  assert.doesNotMatch(plan(changed, { SESSION: "ci" }), /skipped/);
});

// It needs this worktree's own Biome (T4195): without node_modules it is skipped, with the way to get them.
const biomeHere = existsSync(fileURLToPath(new URL("../node_modules/.bin/biome", import.meta.url)));
test("a format error in a changed file stops a heavy run before it queues (T1780)", {
  skip: biomeHere
    ? false
    : "no node_modules here: run pnpm install --frozen-lockfile (or scripts/prepare-worktree-deps.sh)",
}, () => {
  const dir = mkdtempSync(join(tmpdir(), "smithable-gate-lint-"));
  try {
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
    );
    const repo = join(dir, "repo");
    const home = join(dir, "home");
    mkdirSync(join(repo, "node_modules/.bin"), { recursive: true });
    symlinkSync(
      fileURLToPath(new URL("../node_modules/.bin/biome", import.meta.url)),
      join(repo, "node_modules/.bin/biome"),
    );
    const git = (...args) =>
      assert.equal(
        spawnSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...args], {
          env,
        }).status,
        0,
        args.join(" "),
      );
    const bad = "export const a    =  1\n";
    writeFileSync(join(repo, "biome.json"), "{}\n");
    writeFileSync(join(repo, ".gitignore"), "node_modules\n");
    writeFileSync(join(repo, "old.js"), bad);
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "main");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    const run = (session = "t") =>
      spawnSync("bash", [gate], {
        cwd: repo,
        env: { ...env, GATE_HOME: home, SESSION: session, GATE_RUN: "echo ran-the-job" },
        encoding: "utf8",
      });
    writeFileSync(join(repo, "notes.md"), "notes\n");
    assert.match(run().stdout, /^ran-the-job$/m, "an old error and a file biome does not read");
    writeFileSync(join(repo, "new file.js"), bad);
    for (const commit of [false, true]) {
      if (commit) {
        git("add", "-A");
        git("commit", "-qm", "change");
      }
      const r = run();
      assert.equal(r.status, 77, r.stderr);
      assert.match(r.stderr, /new file\.js[\s\S]*run pnpm fix/);
      assert.doesNotMatch(r.stdout, /ran-the-job/);
    }
    assert.equal(idle(home), 0, "no ticket was left in the queue");
    assert.match(run("ci").stdout, /^ran-the-job$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A unit run names itself beside the lock and has a matching process command line (T2417).
const verifier = (home, command = "verify.sh") => {
  const pid = "123";
  const proc = join(home, "proc");
  const cmdline = join(proc, pid, "cmdline");
  mkdirSync(join(proc, pid), { recursive: true });
  writeFileSync(cmdline, `bash\0${command}\0`);
  writeFileSync(join(home, `.verify.${pid}`), "x\t/tmp/wt-x\n");
  return { proc, cmdline, note: join(home, `.verify.${pid}`) };
};

test("a unit run counts as busy for --idle and --queue, not for the gates' own check; a stale note goes (T2417)", (t) => {
  const home = mkdtempSync(join(tmpdir(), "smithable-gate-verify-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const { proc, cmdline, note } = verifier(home);
  const env = { ...process.env, GATE_HOME: home, GATE_VERIFY_PROC: proc, SESSION: "t" };
  const ask = (flag, overrides) =>
    spawnSync("bash", [gate, flag], { env: { ...env, ...overrides }, timeout: HANG });

  assert.equal(ask("--idle").status, 1, "a unit run goes");
  assert.equal(
    ask("--idle", { GATE_IDLE_GATES_ONLY: "1" }).status,
    0,
    "verify.sh's own check asks about gates alone",
  );
  assert.match(ask("--queue").stdout.toString(), /^unit run: x in \/tmp\/wt-x$/m);
  rmSync(cmdline);
  assert.equal(ask("--idle").status, 0, "it ended: its note does not count");
  assert.equal(existsSync(note), false, "and is dropped");

  verifier(home, "some-other-command");
  assert.equal(ask("--idle").status, 0, "a reused pid is not a verify.sh run");
});

test("a job in the gate's turn waits for a unit run, up to GATE_VERIFY_MAX (T2417)", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "smithable-gate-verifywait-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const { proc, cmdline } = verifier(home);
  const env = {
    ...process.env,
    GATE_HOME: home,
    GATE_VERIFY_PROC: proc,
    UNIT_CMDLINE: cmdline,
    SESSION: "t",
  };
  const gateRun = spawn("bash", [gate], {
    env: { ...env, GATE_RUN: 'test ! -e "$UNIT_CMDLINE" && echo job-ran' },
    timeout: HANG,
  });
  t.after(() => gateRun.kill());
  let out = "";
  gateRun.stdout.on("data", (chunk) => (out += chunk));
  const ended = once(gateRun, "close");
  let waited = false;
  for await (const line of createInterface({ input: gateRun.stdout })) {
    if (!line.includes("waiting for a unit run to end")) continue;
    assert.match(line, /waiting for a unit run to end \(x\s+\/tmp\/wt-x/);
    assert.doesNotMatch(out, /^job-ran$/m, "the job waits while the unit run goes");
    rmSync(cmdline);
    waited = true;
    break;
  }
  assert.ok(waited, `Gate exited before its wait message: ${out}`);
  assert.deepEqual(await ended, [0, null]);
  assert.equal(out.match(/waiting for a unit run to end/g)?.length, 1);
  assert.match(out, /^job-ran$/m, "it ran once the unit run ended");

  const stuck = verifier(home);
  const capped = spawnSync("bash", [gate], {
    env: {
      ...env,
      GATE_VERIFY_MAX: "1",
      GATE_RUN: 'test -e "$UNIT_CMDLINE" && echo job-ran',
    },
    encoding: "utf8",
    timeout: HANG,
  });
  assert.equal(capped.status, 0, capped.stderr || capped.error?.message);
  assert.match(capped.stdout, /^job-ran$/m, "the cap let the job start");
  assert.ok(existsSync(stuck.cmdline), "the fixture was still running");
});

test("verify.sh keeps its note while the unit run goes and removes it after (T2417)", (t) => {
  const repo = mkdtempSync(join(tmpdir(), "smithable-verify-note-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const home = join(repo, "gate-home");
  mkdirSync(home);
  const scripts = join(repo, "scripts");
  mkdirSync(scripts);
  const stub = (name, body) => writeFileSync(join(scripts, name), body, { mode: 0o755 });
  const verify = fileURLToPath(new URL("./verify.sh", import.meta.url));
  writeFileSync(join(scripts, "verify.sh"), readFileSync(verify), { mode: 0o755 });
  stub("mark-verified.sh", "#!/bin/sh\necho tree\n");
  stub("gate.sh", '#!/bin/sh\necho "$GATE_IDLE_GATES_ONLY" > "$GATE_HOME/asked"\nexit 0\n');
  writeFileSync(join(scripts, "slow-tests.txt"), "");
  writeFileSync(join(scripts, "embed.mjs"), "");
  // what verify.sh asks for first (T4195): this worktree's own Biome
  mkdirSync(join(repo, "node_modules/.bin"), { recursive: true });
  writeFileSync(join(repo, "node_modules/.bin/biome"), "", { mode: 0o755 });
  const bin = join(repo, "bin");
  mkdirSync(bin);
  // Every pnpm call records which notes are there while it runs.
  writeFileSync(
    join(bin, "pnpm"),
    '#!/bin/sh\nls -A "$GATE_HOME" | grep "^.verify" >> "$GATE_HOME/seen"\nexit 0\n',
    {
      mode: 0o755,
    },
  );
  spawnSync("git", ["init", "-q"], { cwd: repo });
  const r = spawnSync("bash", ["scripts/verify.sh"], {
    cwd: repo,
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GATE_HOME: home, SESSION: "t" },
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(readFileSync(join(home, "seen"), "utf8"), /^\.verify\.\d+$/m, "named while it runs");
  assert.equal(
    readFileSync(join(home, "asked"), "utf8").trim(),
    "1",
    "its own check asks about gates alone",
  );
  assert.deepEqual(
    readdirSync(home).filter((f) => f.startsWith(".verify")),
    [],
    "gone after",
  );
});
