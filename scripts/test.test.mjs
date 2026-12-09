import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { isFull } from "./test.mjs";

const script = fileURLToPath(new URL("./test.mjs", import.meta.url));
const env = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !["CI", "SMITHABLE_FULL_UNITS"].includes(k)),
);

test("a full run is told from one that names a path or a filter", () => {
  assert.ok(isFull([]));
  assert.ok(isFull(["--maxWorkers", "4", "--reporter=dot", "-u"]));
  assert.ok(!isFull(["packages/cli/src/a.test.ts"]));
  assert.ok(!isFull(["-t", "name"]));
  assert.ok(!isFull(["--changed"]));
  assert.ok(!isFull(["--maxWorkers", "4", "packages/core"]));
  assert.ok(isFull(["--testTimeout", "5000"]));
  assert.ok(isFull(["--testTimeout", "60000"]));
  assert.ok(isFull(["--pool", "forks"]));
  assert.ok(isFull(["--bail", "1"]));
  assert.ok(isFull(["--config", "x"]));
  assert.ok(!isFull(["a.test.ts"]));
  assert.ok(!isFull(["scripts"]));
  assert.ok(isFull(["--", "--reporter=dot"]));
  assert.ok(!isFull(["--", "packages/core"]));
});

test("pnpm test with no path is refused before vitest starts, outside CI and a gate", () => {
  const r = spawnSync(process.execPath, [script], {
    env: { ...env, PATH: "/nonexistent" },
    encoding: "utf8",
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^A full local unit run is refused: run scripts\/verify\.sh/);
});

test("CI and the gate's units step run it", () => {
  for (const extra of [{ CI: "true" }, { SMITHABLE_FULL_UNITS: "1" }]) {
    // pnpm is not on this PATH, so reaching it fails with a status other than the refusal's text.
    const r = spawnSync(process.execPath, [script], {
      env: { ...env, ...extra, PATH: "/nonexistent" },
      encoding: "utf8",
    });
    assert.doesNotMatch(r.stderr, /refused/);
  }
});
