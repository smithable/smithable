import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { findings } from "./workflow-guards.mjs";

const wf = (jobs, on = "pull_request") => `on: ${on}\njobs:\n${jobs}`;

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

test("a required check is the job's name when it has one, else its id", () => {
  const named = { "a.yml": wf("  one:\n    name: shown\n    timeout-minutes: 1\n") };
  assert.deepEqual(findings(named, ["shown"]), []);
  assert.deepEqual(findings(named, ["one"]), ['required check "one" has no job in any workflow']);
  const plain = { "a.yml": wf("  two:\n    timeout-minutes: 1\n") };
  assert.deepEqual(findings(plain, ["two"]), []);
});

test("a workflow that does not run on pull requests supplies no required check", () => {
  for (const on of ["push", "{ schedule: [{ cron: '1 1 * * *' }] }"]) {
    const files = { "a.yml": wf("  one:\n    timeout-minutes: 1\n", on) };
    assert.equal(findings(files, ["one"]).length, 1, on);
  }
  const files = {
    "a.yml": wf("  one:\n    timeout-minutes: 1\n", "{ pull_request: { branches: [main] } }"),
  };
  assert.deepEqual(findings(files, ["one"]), []);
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

// An app walk writes its failed page as smithable-failure-<time>.png in the temp folder itself
// (test-apps.mjs), a Studio check as failure.png in a folder of its own (T6528). The repository
// is public: each upload step takes these files and nothing wider.
test("a failed app walk's picture is kept with the run", () => {
  const walk = readFileSync(new URL("test-apps.mjs", import.meta.url), "utf8");
  assert.match(walk, /join\(tmpdir\(\), `smithable-failure-\$\{Date\.now\(\)\}\.png`\)/);
  const { parse } = createRequire(new URL("../packages/core/package.json", import.meta.url))(
    "yaml",
  );
  for (const [file, artifact] of [
    ["ci.yml", /^full-apps-failure-/],
    ["one.yml", /^one-app-failure$/],
  ]) {
    const url = new URL(`../.github/workflows/${file}`, import.meta.url);
    const steps = Object.values(parse(readFileSync(url, "utf8")).jobs).flatMap(
      (j) => j.steps ?? [],
    );
    const uploads = steps.filter((s) => artifact.test(s.with?.name ?? ""));
    assert.equal(uploads.length, 1, `${file}: one upload step`);
    assert.deepEqual(uploads[0].with.path.trim().split("\n"), [
      "${{ runner.temp }}/smithable-*/failure.png",
      "${{ runner.temp }}/smithable-failure-*.png",
    ]);
  }
});
