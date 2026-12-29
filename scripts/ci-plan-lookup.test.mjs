// T2136: the scope job's plan step on a scheduled run reads earlier runs through `gh`. A lookup
// that fails (a GitHub API error) is no check, so the full check runs; and the "last scheduled run
// failed" rule reads only the full job's conclusion, so a run whose plan step failed does not keep
// main's scheduled runs red until main moves. T2861: a run that is going without a full job is no
// check, and the previous scheduled run is the newest with a lower run id. The step's own shell is taken from ci.yml and run
// under `bash -e` (a step's default) with a fake `gh`.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const { parse } = createRequire(new URL("../packages/core/package.json", import.meta.url))("yaml");
const workflow = parse(
  readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8"),
);
const step = workflow.jobs.scope.steps.find((s) => s.id === "scope");

const FAKE_GH = `#!/bin/bash
case "$*" in
  *"--branch main"*) [ "$FAKE_LIST" = fail ] && exit 1; printf '%s' "$FAKE_LIST" ;;
  *"--event schedule"*) [ "$FAKE_LAST" = fail ] && exit 1; printf '%s\\n' "$FAKE_LAST" ;;
  *"--json status,jobs"*) [ "$FAKE_STATE" = fail ] && exit 1; printf '%s\\n' "$FAKE_STATE" ;;
  *"--json jobs"*) v="RESULT_$3"; r="\${!v-$FAKE_RESULT}"; [ "$r" = fail ] && exit 1; printf '%s\\n' "$r" ;;
  *) exit 2 ;;
esac
`;

/** Runs the plan step as a scheduled run on abc; returns its exit status and the full output. */
function run(fake) {
  const dir = mkdtempSync(join(tmpdir(), "ci-plan-"));
  try {
    mkdirSync(join(dir, "bin"));
    writeFileSync(join(dir, "bin", "gh"), FAKE_GH);
    chmodSync(join(dir, "bin", "gh"), 0o755);
    writeFileSync(join(dir, "step.sh"), step.run);
    writeFileSync(join(dir, "out"), "");
    writeFileSync(join(dir, "summary"), "");
    const done = spawnSync("bash", ["-e", join(dir, "step.sh")], {
      cwd: dir,
      encoding: "utf8",
      env: {
        PATH: `${join(dir, "bin")}:${process.env.PATH}`,
        GITHUB_EVENT_NAME: "schedule",
        GITHUB_SHA: "abc",
        GITHUB_RUN_ID: "100",
        GITHUB_OUTPUT: join(dir, "out"),
        GITHUB_STEP_SUMMARY: join(dir, "summary"),
        FULL_CI: "",
        LABELLED: "false",
        BASE: "",
        SCHEDULE: "",
        FAKE_LIST: "",
        FAKE_LAST: "",
        FAKE_STATE: "",
        FAKE_RESULT: "",
        ...fake,
      },
    });
    const out = readFileSync(join(dir, "out"), "utf8");
    if (/^repeat=true$/m.test(out)) {
      assert.equal(done.status, 0);
      assert.doesNotMatch(out, /^(full|basics)=true$/m);
      const report = workflow.jobs.scope.steps.find(
        (s) => s.name === `Repeat scheduled full failure on \${{ github.sha }}`,
      );
      assert.equal(
        report.if,
        "github.event_name == 'schedule' && steps.scope.outputs.repeat == 'true'",
      );
      assert.equal(report.run, "exit 1");
      return { status: 1, repeat: true };
    }
    return {
      status: done.status,
      full: /^full=(\w+)$/m.exec(readFileSync(join(dir, "out"), "utf8"))?.[1],
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the step has the shell this test runs", () => {
  assert.ok(step?.run?.includes("whose last scheduled run failed"));
});

test("another full run of this head that passed: the run is skipped", () => {
  assert.deepEqual(run({ FAKE_LIST: "7\n", FAKE_STATE: "completed success" }), {
    status: 0,
    full: "false",
  });
});

test("another full run that is going: the run is skipped", () => {
  assert.deepEqual(run({ FAKE_LIST: "7\n", FAKE_STATE: "in_progress " }), {
    status: 0,
    full: "false",
  });
});

test("an unreadable list of runs is no check: the full runs", () => {
  assert.deepEqual(run({ FAKE_LIST: "fail" }), { status: 0, full: "true" });
});

test("an unreadable run is no check: the full runs", () => {
  assert.deepEqual(run({ FAKE_LIST: "7\n", FAKE_STATE: "fail" }), { status: 0, full: "true" });
});

test("the last scheduled run of this head failed in its full job: this run fails", () => {
  assert.deepEqual(run({ FAKE_LAST: "5 abc", FAKE_RESULT: "failure" }), {
    status: 1,
    repeat: true,
  });
});

test("the last scheduled run of this head had no full job (the plan step failed): the full runs", () => {
  for (const result of ["skipped", "", "cancelled", "success"])
    assert.deepEqual(
      run({ FAKE_LAST: "5 abc", FAKE_RESULT: result }),
      { status: 0, full: "true" },
      result,
    );
});

test("an unreadable last run, or its job, is no check: the full runs", () => {
  assert.deepEqual(run({ FAKE_LAST: "fail" }), { status: 0, full: "true" });
  assert.deepEqual(run({ FAKE_LAST: "5 abc", FAKE_RESULT: "fail" }), { status: 0, full: "true" });
});

test("a failed scheduled run of another head does not count", () => {
  assert.deepEqual(run({ FAKE_LAST: "5 def", FAKE_RESULT: "failure" }), {
    status: 0,
    full: "true",
  });
});

test("a running run with no full job (yet, or at all) is no check: the full runs", () => {
  assert.deepEqual(run({ FAKE_LIST: "7\n", FAKE_STATE: "none" }), { status: 0, full: "true" });
});

test("the previous scheduled run is the newest with a lower run id", () => {
  // This run is 100. 101 started later (a rerun or a late start); 5 is the one before this one.
  const runs = "101 abc\n100 abc\n5 abc";
  assert.equal(
    run({ FAKE_LAST: runs, RESULT_5: "failure", RESULT_100: "success", RESULT_101: "success" })
      .status,
    1,
  );
  assert.deepEqual(
    run({ FAKE_LAST: runs, RESULT_5: "success", RESULT_100: "failure", RESULT_101: "failure" }),
    { status: 0, full: "true" },
  );
});

test("the previous scheduled run is the greatest lower run id, whatever the list order", () => {
  const runs = "101 abc\n5 abc\n99 abc\n100 abc";
  assert.equal(run({ FAKE_LAST: runs, RESULT_5: "success", RESULT_99: "failure" }).status, 1);
  assert.deepEqual(run({ FAKE_LAST: runs, RESULT_5: "failure", RESULT_99: "success" }), {
    status: 0,
    full: "true",
  });
});

test("no earlier scheduled run: the full runs", () => {
  assert.deepEqual(run({ FAKE_LAST: "101 abc\n100 abc", RESULT_100: "failure" }), {
    status: 0,
    full: "true",
  });
  assert.deepEqual(run({ FAKE_LAST: "" }), { status: 0, full: "true" });
});
