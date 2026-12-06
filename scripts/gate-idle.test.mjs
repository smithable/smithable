import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const gate = fileURLToPath(new URL("./gate.sh", import.meta.url));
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
    const r = spawnSync("bash", [gate], {
      env: {
        ...process.env,
        GATE_HOME: home,
        SESSION: "t",
        GATE_RUN: "sleep 3.5",
        GATE_LOAD_EVERY: "1",
      },
      encoding: "utf8",
    });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /gate\.sh: \d\d:\d\d load [\d.]+ [\d.]+ [\d.]+; busiest:\n/);
    // Under heavy load top may not finish before the gate ends, or a process may exit between top and
    // ps, so rows are optional (T1553); each row that is there has its pid, its share and a folder.
    for (const row of r.stdout.split("\n").filter((l) => l.startsWith("  "))) {
      assert.match(row, /^ {2}\d+ [\d.]+% .* in /);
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
    const ended = new Promise((done, fail) => job.on("error", fail).on("close", done));
    await Promise.race([
      new Promise((done) => job.stdout.once("data", done)),
      ended.then((code) => assert.fail(`ended (${code}) before a turn`)),
    ]);
    await new Promise((done) => setTimeout(done, 1000));
    assert.equal(job.exitCode, null, "it waits while the folder is there");
    rmSync(folder, { recursive: true });
    // A job that misses it fails the test in seconds, not at the timeout above (T2338).
    const late = setTimeout(() => job.kill(), 10_000);
    assert.equal(await ended, 1, "no folder, no wait");
    clearTimeout(late);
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
          GATE_SWEEP_EVERY: "1",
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
    assert.match(limited.stdout, /ran after [2-4]\n/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// The change is GATE_CHANGED alone: HEAD against HEAD, so no output differs and nothing is stale.
const plan = (changed, env = {}) =>
  spawnSync("bash", [gate, "--plan"], {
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

test("a format error in a changed file stops a heavy run before it queues (T1780)", () => {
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
