import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { askTurn, openPr } from "./open-pr.mjs";

const URL_ = "https://github.com/o/r/pull/7";

/** A GitHub whose runs are `answers`, one list for each question (the last one repeats). */
function fake(answers) {
  const calls = [];
  let asked = 0;
  let waited = 0;
  const gh = (args) => {
    if (args[0] === "run") {
      const runs = answers[Math.min(asked++, answers.length - 1)];
      calls.push(`runs ${runs.map(([id, status]) => `${id}:${status}`).join(" ")}`);
      return JSON.stringify(runs.map(([databaseId, status]) => ({ databaseId, status })));
    }
    calls.push(args.join(" "));
    if (args[1] === "create") return `${URL_}\n`;
    return args[1] === "view" ? JSON.stringify({ headRefOid: "abc" }) : "";
  };
  const wait = async (seconds) => {
    waited += seconds;
  };
  const turn = () => ({ ok: true, text: "" });
  return { calls, deps: { gh, wait, say: () => {}, turn }, waited: () => waited };
}

test("the label is not given to gh pr create, and is added once the first run is under way", async () => {
  const hub = fake([[], [[1, "queued"]], [[1, "in_progress"]]]);
  await openPr(["--title", "--label", "--label", "full-ci", "--body=x"], hub.deps);
  assert.deepEqual(hub.calls, [
    "pr create --title --label --body=x",
    `pr view ${URL_} --json headRefOid`,
    "runs ",
    "runs 1:queued",
    "runs 1:in_progress",
    `pr edit ${URL_} --add-label full-ci`,
  ]);
});

test("two labels go one at a time, the second only when the first label's run is under way", async () => {
  const hub = fake([
    [[1, "in_progress"]],
    // The first label's run has not appeared yet: the old run is not taken for it.
    [[1, "completed"]],
    [
      [1, "completed"],
      [2, "pending"],
    ],
    [
      [1, "completed"],
      [2, "in_progress"],
    ],
  ]);
  await openPr(["-l", "full-ci,all-apps", "-R", "o/r"], hub.deps);
  const after = hub.calls.slice(
    hub.calls.indexOf(`pr edit ${URL_} --repo o/r --add-label full-ci`) + 1,
  );
  assert.deepEqual(after, [
    "runs 1:completed",
    "runs 1:completed 2:pending",
    "runs 1:completed 2:in_progress",
    `pr edit ${URL_} --repo o/r --add-label all-apps`,
  ]);
});

test("no run at all (plain documents), or one that never starts, is said and no label added", async () => {
  for (const [runs, said, seconds] of [
    [[], /no CI run appeared/, 180],
    [[[1, "queued"]], /has not started/, 1200],
  ]) {
    const hub = fake([runs]);
    await assert.rejects(openPr(["--label", "full-ci"], hub.deps), said);
    assert.equal(hub.waited(), seconds);
    assert.ok(!hub.calls.some((call) => call.startsWith("pr edit")));
  }
});

test("told to wait for its turn it adds no label that orders a full run, and says which are left", async () => {
  const hub = fake([[[1, "in_progress"]], [[2, "in_progress"]]]);
  const asked = [];
  const turn = (url) => {
    asked.push(url);
    return { ok: false, text: "#7 waits: #5 has the turn." };
  };
  await assert.rejects(
    openPr(["--label", "no-fix-file,full-ci,all-apps"], { ...hub.deps, turn }),
    /pull\/7 is open, without full-ci, all-apps: #7 waits: #5 has the turn\./,
  );
  assert.deepEqual(asked, [URL_]);
  assert.deepEqual(
    hub.calls.filter((call) => call.startsWith("pr edit")),
    [`pr edit ${URL_} --add-label no-fix-file`],
  );
  // One that orders no full run asks for none.
  await openPr(["--label", "no-fix-file"], { ...fake([[[1, "in_progress"]]]).deps, turn });
  assert.equal(asked.length, 1);
});

test("the turn is the script's word: 0 goes on, anything else waits, and without it nothing is asked", () => {
  const dir = mkdtempSync(join(tmpdir(), "open-pr-"));
  try {
    const script = join(dir, "turn");
    assert.deepEqual(askTurn(URL_, script), { ok: true, text: "" });
    const says = (body) => {
      writeFileSync(script, `#!/usr/bin/env bash\n${body}\n`);
      chmodSync(script, 0o755);
      return askTurn(URL_, script);
    };
    assert.deepEqual(says('echo "$*"'), { ok: true, text: `turn ${URL_}` });
    assert.deepEqual(says('echo "#7 waits"; exit 75'), { ok: false, text: "#7 waits" });
    assert.deepEqual(says("exit 1"), { ok: false, text: "its turn could not be asked" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("without a label it only opens the pull request", async () => {
  const hub = fake([[]]);
  await openPr(["--title", "t"], hub.deps);
  assert.deepEqual(hub.calls, ["pr create --title t"]);
});
