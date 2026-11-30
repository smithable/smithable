import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { walkRunning } from "./walk-guard.mjs";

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

test("refused while a walk started outside a gate runs, but not for its own children", (t) => {
  const home = folder(t);
  const proc = folder(t);
  const process_ = (pid, parent, ...args) => {
    mkdirSync(join(proc, String(pid)));
    writeFileSync(join(proc, String(pid), "cmdline"), `${args.join("\0")}\0`);
    writeFileSync(join(proc, String(pid), "stat"), `${pid} (a (b) c) S ${parent} 1 1`);
  };
  const asked = (self) => walkRunning({ env: { GATE_HOME: home }, proc, self });
  process_(10, 1, "bash", "-c", "node scripts/test-studio.mjs");
  process_(11, 1, "/usr/bin/node", "scripts/test-studio-look.mjs");
  process_(20, 1, "node", "other.mjs");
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
