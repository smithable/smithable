import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { stopProcessesIn } from "./stop-leftovers.mjs";

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const workingIn = (folder) =>
  readdirSync("/proc").filter((name) => {
    try {
      return /^\d+$/.test(name) && readlinkSync(`/proc/${name}/cwd`) === folder;
    } catch {
      return false;
    }
  });

test("what works in the folder is stopped; other groups' leaders, outsiders and our own group are not", {
  skip: !existsSync("/proc"),
}, async () => {
  const root = mkdtempSync(join(tmpdir(), "stop-leftovers-"));
  const inside = join(root, "app", "nested");
  const outside = mkdtempSync(join(tmpdir(), "stop-leftovers-other-"));
  mkdirSync(inside, { recursive: true });
  const children = [];
  const start = (command, args, options) => {
    const child = spawn(command, args, { stdio: "ignore", ...options });
    children.push(child);
    return child;
  };
  // A detached group led from inside the folder, like Studio's preview: stopped whole.
  const preview = start("sleep", ["60"], { cwd: inside, detached: true });
  // A group led from outside with one member inside: that member alone is stopped.
  const mixed = start("sh", ["-c", `(cd "${inside}" && exec sleep 61) & exec sleep 60`], {
    cwd: outside,
    detached: true,
  });
  // In this process's own group, working inside: never touched.
  const ours = start("sleep", ["60"], { cwd: inside });
  try {
    await pause(300);
    assert.equal(workingIn(inside).length, 3);
    const signalled = stopProcessesIn(root, 1000);
    assert.ok(signalled.includes(-preview.pid), `preview's group in ${signalled}`);
    assert.ok(!signalled.includes(-mixed.pid), "the mixed group is not stopped whole");
    await pause(200);
    assert.equal(alive(mixed.pid), true);
    assert.equal(alive(ours.pid), true);
    assert.deepEqual(workingIn(inside), [String(ours.pid)]);
    assert.deepEqual(stopProcessesIn(join(tmpdir(), "stop-leftovers-none")), []);
  } finally {
    for (const child of children) {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {}
      try {
        process.kill(child.pid, "SIGKILL");
      } catch {}
    }
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});
