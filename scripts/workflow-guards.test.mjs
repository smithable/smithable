import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { findings } from "./workflow-guards.mjs";

const wf = (jobs) => `on: push\njobs:\n${jobs}`;

test("a job without timeout-minutes is named", () => {
  const out = findings(
    { "a.yml": wf("  one:\n    runs-on: x\n  two:\n    timeout-minutes: 5\n") },
    [],
  );
  assert.deepEqual(out, ["a.yml: job one has no timeout-minutes"]);
});

test("a job that calls a reusable workflow needs none", () => {
  assert.deepEqual(findings({ "a.yml": wf("  one:\n    uses: ./x.yml\n") }, []), []);
});

test("a required check needs a job id or a plain name", () => {
  const files = { "a.yml": wf("  one:\n    name: shown\n    timeout-minutes: 1\n") };
  assert.deepEqual(findings(files, ["one", "shown"]), []);
  assert.deepEqual(findings(files, ["gone"]), ['required check "gone" has no job in any workflow']);
});

test("a name with an expression never stands for a required check", () => {
  const files = { "a.yml": wf("  one:\n    name: p (${{ matrix.x }})\n    timeout-minutes: 1\n") };
  assert.equal(findings(files, ["p (${{ matrix.x }})"]).length, 1);
});

test("this repository's workflows pass", () => {
  const dir = new URL("../.github/workflows/", import.meta.url);
  const files = Object.fromEntries(
    readdirSync(dir).map((f) => [f, readFileSync(new URL(f, dir), "utf8")]),
  );
  assert.deepEqual(findings(files), []);
});
