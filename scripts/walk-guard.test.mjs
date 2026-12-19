import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  fullRunRunning,
  heavyRunning,
  siteMissing,
  startsFewFiles,
  walkRunning,
} from "./walk-guard.mjs";

// The machine's own load must not hold the gates these tests run up (T2817).
process.env.GATE_LOAD_WAIT = "0";

// A test of the scripts never waits on the machine's own work (T3050). gate.sh sweeps old folders
// from TMPDIR on every call, and when one is old it reads every process's open files (27 s on a
// loaded machine): these tests' gates sweep an empty folder of their own.
const ownTmp = mkdtempSync(join(tmpdir(), "smithable-walk-guard-tmp-"));
process.env.TMPDIR = ownTmp;
process.on("exit", () => rmSync(ownTmp, { recursive: true, force: true }));
// Only to end a gate that hangs: a loaded machine must never reach it (T3050; 60 s was reached).
const HANG = 300_000;

const folder = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "smithable-walk-guard-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test("refused while a gate holds the lock in a Studio walk's step, not otherwise", async (t) => {
  const home = folder(t);
  const proc = folder(t);
  const asked = (env = {}) => walkRunning({ env: { GATE_HOME: home, ...env }, proc });
  assert.equal(asked(), undefined, "no lock file at all");
  const step = (name) => writeFileSync(join(home, ".gate-lock.step"), `${name}\n`);
  writeFileSync(join(home, ".gate-lock"), "");
  writeFileSync(join(home, ".gate-lock.who"), "a in /tmp/wt since 12:00\n");
  step("studio");
  assert.equal(asked(), undefined, "a step left by a stopped gate, its lock free");

  const holder = spawn("bash", [
    "-c",
    'exec 9>>"$0"; flock 9; echo locked; read -r _',
    join(home, ".gate-lock"),
  ]);
  t.after(() => holder.kill());
  await new Promise((done) => holder.stdout.once("data", done));
  assert.match(asked(), /studio step \(for 0 min; a in \/tmp\/wt since 12:00\).*wait for it/);
  assert.equal(asked({ GATE_OWN: "1" }), undefined, "the gate's own checks");
  step("release-review");
  assert.match(asked(), /release-review step/);
  for (const name of ["units", "apps", "visual", "job"]) {
    step(name);
    assert.equal(asked(), undefined, name);
  }
});

test("a heavy run is refused while a job holds the lock, not beside a gate or for its own", async (t) => {
  const home = folder(t);
  const asked = (env = {}) => heavyRunning({ env: { GATE_HOME: home, ...env }, proc: folder(t) });
  writeFileSync(join(home, ".gate-lock"), "");
  writeFileSync(join(home, ".gate-lock.who"), "b in /tmp/wt since 04:57\n");
  assert.equal(asked(), undefined, "its lock free");

  const holder = spawn("bash", [
    "-c",
    'exec 9>>"$0"; flock 9; echo locked; read -r _',
    join(home, ".gate-lock"),
  ]);
  t.after(() => holder.kill());
  await new Promise((done) => holder.stdout.once("data", done));
  for (const step of ["units", "apps"]) {
    writeFileSync(join(home, ".gate-lock.step"), `${step}\n`);
    assert.equal(asked(), undefined, `a gate in ${step}`);
  }
  writeFileSync(join(home, ".gate-lock.step"), "job\n");
  assert.match(asked(), /holds the queue: b in \/tmp\/wt since 04:57/);
  assert.equal(asked({ GATE_OWN: "1" }), undefined, "the holder's own");
});

test("a run is small when its filters match one to three files, anything else is full", async () => {
  const files = ["a/generate.test.ts", "a/look.test.ts", "b/x.test.ts", "b/y.test.ts"];
  // As vitest's glob does: a file is run when any filter is part of its path.
  const project = {
    globTestFiles: async (filters) => ({
      testFiles: files.filter((file) => filters.some((f) => file.includes(f))),
    }),
  };
  const few = (line) => startsFewFiles(project, line.split(" "));
  for (const line of [
    "run a/look.test.ts",
    "run generate.test -u",
    "run -u all generate.test",
    "run a/ b/x.test.ts",
    "run look",
    "run b/x.test.ts:12 --maxWorkers 2",
    "run generate -t schema",
  ])
    assert.equal(await few(line), true, line);
  for (const line of [
    "run",
    "run --maxWorkers=4",
    "run -u generate.test",
    "run --update generate.test",
    "-u generate.test",
    "run --changed generate.test",
    "run -- generate.test",
    "run a b",
    "run test",
    "run no-such-file",
    "run -t schema",
    "related a/look.test.ts",
  ])
    assert.equal(await few(line), false, line);
});

test("a job run in the queue is let by its own lock", (t) => {
  const home = folder(t);
  const r = spawnSync("bash", [fileURLToPath(new URL("./gate.sh", import.meta.url))], {
    cwd: home,
    env: {
      ...process.env,
      GATE_HOME: home,
      GATE_OWN: "",
      SESSION: "b",
      GATE_RUN: "echo own=$GATE_OWN",
    },
    encoding: "utf8",
    timeout: HANG,
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^own=1$/m);
});

// A new script that starts a browser asks the guard too. test-public-look.mjs is a module of
// Studio's walk, which asks for it.
test("every script that starts a browser asks the guard", () => {
  const dir = fileURLToPath(new URL(".", import.meta.url));
  const without = readdirSync(dir)
    .filter((f) => f.endsWith(".mjs") && !f.endsWith(".test.mjs") && f !== "test-public-look.mjs")
    .filter((f) => {
      const source = readFileSync(join(dir, f), "utf8");
      return (
        /chromium\.launch|launchPersistent/.test(source) &&
        !/walkGuard\(\)|checkPorts\(/.test(source)
      );
    });
  assert.deepEqual(without, [], "call walkGuard() from ./walk-guard.mjs");
});

test("a full unit run is refused beside a gate in any step or a smoke outside the queue, not for its own", async (t) => {
  const home = folder(t);
  const proc = folder(t);
  const asked = (env = {}, self) =>
    fullRunRunning({ env: { GATE_HOME: home, ...env }, proc, self });
  assert.equal(asked(), undefined, "no lock file at all");
  writeFileSync(join(home, ".gate-lock"), "");
  writeFileSync(join(home, ".gate-lock.who"), "a in /tmp/wt since 12:00\n");
  assert.equal(asked(), undefined, "its lock free");

  const holder = spawn("bash", [
    "-c",
    'exec 9>>"$0"; flock 9; echo locked; read -r _',
    join(home, ".gate-lock"),
  ]);
  t.after(() => holder.kill());
  await new Promise((done) => holder.stdout.once("data", done));
  for (const step of ["lint", "units", "apps", "job"]) {
    writeFileSync(join(home, ".gate-lock.step"), `${step}\n`);
    assert.match(asked(), new RegExp(`full unit run.*step ${step}.*a in /tmp/wt`), step);
  }
  assert.equal(asked({ GATE_OWN: "1" }), undefined, "the gate's own checks");
  holder.kill();
  await new Promise((done) => holder.once("exit", done));
  assert.equal(asked(), undefined, "the gate ended");

  const process_ = (pid, ...args) => {
    mkdirSync(join(proc, String(pid)));
    writeFileSync(join(proc, String(pid), "cmdline"), `${args.join("\0")}\0`);
    writeFileSync(join(proc, String(pid), "stat"), `${pid} (x) S 1 1 1`);
  };
  process_(40, "node", "other.mjs");
  assert.equal(asked({}, 20), undefined, "an unrelated process");
  process_(41, "/usr/bin/node", "/tmp/wt/scripts/test-apps-one.mjs");
  assert.match(asked({}, 20), /test-apps-one\.mjs runs outside the queue \(pid 41\)/);
  assert.equal(asked({}, 41), undefined, "the smoke itself");
});

test("refused while a walk started outside a gate runs, but not for its own children", (t) => {
  const home = folder(t);
  const proc = folder(t);
  const process_ = (pid, parent, ...args) => {
    mkdirSync(join(proc, String(pid)));
    writeFileSync(join(proc, String(pid), "cmdline"), `${args.join("\0")}\0`);
    writeFileSync(join(proc, String(pid), "stat"), `${pid} (a (b) c) S ${parent} 1 1`);
  };
  const asked = (self) => walkRunning({ env: { GATE_HOME: home }, proc, self });
  process_(30, 1, "node", "scripts/test-studio.mjs");
  assert.equal(asked(20), undefined, "no gate lock file: never refused");
  rmSync(join(proc, "30"), { recursive: true });
  writeFileSync(join(home, ".gate-lock"), "");
  process_(10, 1, "bash", "-c", "node scripts/test-studio.mjs");
  process_(11, 1, "/usr/bin/node", "scripts/test-studio-look.mjs");
  process_(20, 1, "node", "other.mjs");
  process_(21, 1, "node", "node_modules/.bin/biome", "check", "scripts/test-studio.mjs");
  assert.equal(asked(20), undefined);
  process_(30, 1, "/usr/bin/node", "/tmp/wt/scripts/test-studio.mjs");
  assert.match(asked(20), /test-studio\.mjs runs \(pid 30/);
  assert.equal(asked(30), undefined, "the walk itself");
  process_(31, 30, "node", "child.mjs");
  assert.equal(asked(31), undefined, "its child");
});

test("CI's ticket takes the next turn, but not twice in a row while a session waits", (t) => {
  const home = folder(t);
  mkdirSync(join(home, ".gate-queue"));
  const gate = fileURLToPath(new URL("./gate.sh", import.meta.url));
  // Tickets of live processes (this one), in order of arrival: a, b, ci.
  for (const [i, who] of ["a", "b", "ci"].entries())
    writeFileSync(join(home, ".gate-queue", `${i + 1}.${process.pid}`), `${who}\t/tmp/${who}\n`);
  const order = (served) => {
    writeFileSync(join(home, ".gate-turns"), served.map((s) => `${s}\n`).join(""));
    const r = spawnSync("bash", [gate, "--queue"], {
      env: { ...process.env, GATE_HOME: home },
      encoding: "utf8",
    });
    return [...r.stdout.matchAll(/^waiting \d+: (\S+)/gm)].map((m) => m[1]).join(" ");
  };
  assert.equal(order([]), "ci a b");
  assert.equal(order(["ci", "a"]), "ci b a", "ahead of a session that has had fewer turns");
  assert.equal(order(["a", "ci"]), "b a ci", "just served: the sessions first");
});

test("a gate whose order differs from an older worktree's does not leave the lock free for good", (t) => {
  const home = folder(t);
  mkdirSync(join(home, ".gate-queue"));
  // A CI ticket that never takes its turn, as one run by an older gate.sh that sees ours as first.
  writeFileSync(join(home, ".gate-queue", `1.${process.pid}`), "ci\t/tmp/ci\n");
  writeFileSync(join(home, ".gate-turns"), "ci\na\n");
  const r = spawnSync("bash", [fileURLToPath(new URL("./gate.sh", import.meta.url))], {
    cwd: home,
    env: { ...process.env, GATE_HOME: home, SESSION: "b", GATE_RUN: "echo ran" },
    encoding: "utf8",
    timeout: HANG,
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^ran$/m);
});

test("a walk without the built site is refused with one line naming pnpm site (T4195)", () => {
  const repo = mkdtempSync(join(tmpdir(), "smithable-site-"));
  try {
    assert.match(
      siteMissing(repo),
      /site\/theme-lab\/index\.html and site\/vad is not built here[\s\S]*run pnpm site first/,
    );
    mkdirSync(join(repo, "site/theme-lab"), { recursive: true });
    writeFileSync(join(repo, "site/theme-lab/index.html"), "x");
    assert.match(siteMissing(repo), /^site\/vad is not built here/);
    mkdirSync(join(repo, "site/vad"));
    assert.equal(siteMissing(repo), undefined);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});
