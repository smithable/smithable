import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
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

test("a detached process left in the folder is stopped, one outside it is not", {
  skip: !existsSync("/proc"),
}, async () => {
  const root = mkdtempSync(join(tmpdir(), "stop-leftovers-"));
  const inside = join(root, "app", "nested");
  const outside = mkdtempSync(join(tmpdir(), "stop-leftovers-other-"));
  mkdirSync(inside, { recursive: true });
  const sleeper = (cwd) => spawn("sleep", ["60"], { cwd, detached: true, stdio: "ignore" });
  const left = sleeper(inside);
  const kept = sleeper(outside);
  try {
    await new Promise((r) => setTimeout(r, 200));
    const stopped = stopProcessesIn(root);
    assert.deepEqual(stopped, [left.pid]);
    await new Promise((resolve) => left.once("exit", resolve));
    assert.equal(alive(kept.pid), true);
    assert.deepEqual(stopProcessesIn(join(tmpdir(), "stop-leftovers-none")), []);
  } finally {
    for (const child of [left, kept])
      try {
        process.kill(-child.pid);
      } catch {}
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});
