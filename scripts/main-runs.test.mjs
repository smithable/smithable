import assert from "node:assert/strict";
import test from "node:test";
import { fullOf, report, scheduledLines } from "./main-runs.mjs";

const run = (day, full) => ({ createdAt: `2026-01-0${day}T12:00:00Z`, url: `u${day}`, full });
const since = Date.parse("2026-01-03T00:00:00Z");

test("a skipped or running full job is not a completed run", () => {
  const out = report([run(4, "in_progress"), run(3, "skipped"), run(2, "success")], since);
  assert.equal(out.ok, false);
  assert.match(out.lines.join("\n"), /last completed full run: success, 2026-01-02/);
  assert.match(out.lines.at(-1), /gh workflow run/);
});

test("the last completed run in the time decides", () => {
  assert.equal(report([run(4, "success"), run(3, "failure")], since).ok, true);
  assert.equal(report([run(4, "failure"), run(3, "success")], since).ok, false);
  assert.equal(report([], since).ok, false);
});

test("the full check is full-result, or full in a run before the hosted check", () => {
  const j = (name, conclusion) => ({ name, conclusion, status: "completed" });
  // After the change: full is skipped on main, full-result stands for the check.
  assert.equal(fullOf([j("full", "skipped"), j("full-result", "success")]).conclusion, "success");
  assert.equal(fullOf([j("full-result", "failure"), j("full", "skipped")]).conclusion, "failure");
  // Before it: only full.
  assert.equal(
    fullOf([j("lint-build-units", "success"), j("full", "success")]).conclusion,
    "success",
  );
  // Nothing ran: skipped, so no completed check; no such job at all: undefined.
  assert.equal(fullOf([j("full", "skipped"), j("full-result", "skipped")]).conclusion, "skipped");
  assert.equal(fullOf([j("scope", "success")]), undefined);
});

test("the newest scheduled runs on main show failures, active runs, and older weekly results", () => {
  const workflows = [
    { id: 8, name: "Stack advisories", state: "active" },
    { id: 9, name: "One-off", state: "active" },
    { id: 10, name: "Disabled", state: "disabled_manually" },
    { id: 11, name: "Weekly properties", state: "active" },
    { id: 12, name: "CI", state: "active" },
  ];
  const checked = [];
  const calls = new Map([
    [
      "8",
      { conclusion: "failure", status: "completed", createdAt: "2026-01-04T20:00:00Z", url: "u8" },
    ],
    [
      "11",
      { conclusion: "success", status: "completed", createdAt: "2026-01-01T20:00:00Z", url: "u11" },
    ],
    [
      "12",
      { conclusion: "", status: "in_progress", createdAt: "2026-01-04T22:00:00Z", url: "u12" },
    ],
  ]);
  const lines = scheduledLines((...args) => {
    if (args[0] === "api") {
      assert.deepEqual(args, [
        "api",
        "--paginate",
        "--slurp",
        "repos/{owner}/{repo}/actions/workflows?per_page=100",
      ]);
      return [{ workflows: workflows.slice(0, 3) }, { workflows: workflows.slice(3) }];
    }
    const id = args[3];
    assert.deepEqual(args, [
      "run",
      "list",
      "--workflow",
      id,
      "--branch",
      "main",
      "--event",
      "schedule",
      "--limit",
      "1",
      "--json",
      "createdAt,status,conclusion,url",
    ]);
    checked.push(id);
    return calls.has(id) ? [calls.get(id)] : [];
  });
  assert.deepEqual(checked, ["8", "9", "11", "12"]);
  assert.deepEqual(lines, [
    "Stack advisories: failure, 2026-01-04T20:00:00Z u8",
    "Weekly properties: success, 2026-01-01T20:00:00Z u11",
    "CI: in_progress, 2026-01-04T22:00:00Z u12",
  ]);
});
