// T4643: which of a head's runs answers for its full-ci or all-apps label, from GitHub's answers as they are.
// The waiting and refusing in merge-green.sh is in merge-green.test.mjs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fullRun } from "./full-run.mjs";

const HEAD = "a".repeat(40);
const T = (second) => new Date(Date.UTC(2026, 11, 22, 9, 0, second)).toISOString();
const PR = 2081;
const pull = (...labels) => ({
  number: PR,
  head: { sha: HEAD },
  labels: labels.map((name) => ({ name })),
});
const added = (name, second) => ({ event: "labeled", label: { name }, created_at: T(second) });
const run = (id, second, conclusion, more = {}) => ({
  id,
  path: ".github/workflows/ci.yml",
  event: "pull_request",
  head_sha: HEAD,
  created_at: T(second),
  pull_requests: [{ number: PR }],
  status: conclusion === null ? "in_progress" : "completed",
  conclusion,
  ...more,
});
const plan = (labels) => ({
  name: "full-plan",
  conclusion: "success",
  steps: [{ name: "Set up job" }, { name: `Plan the full check:${labels}` }],
});
const jobs = (full = "success", ...more) => {
  const list = [
    { name: "check", conclusion: "success" },
    { name: "full-result", conclusion: full },
    { name: "one", conclusion: "skipped" },
    ...(more.some((j) => j.name === "full-plan") ? [] : [plan(" full-ci all-apps")]),
    ...more,
  ];
  return () => ({ total_count: list.length, jobs: list });
};
const said = (
  runs,
  { labels = ["full-ci"], events = [added("full-ci", 10)], of = jobs(), head = HEAD } = {},
) => fullRun(pull(...labels), events, runs, head, of);

test("without the label nothing more is asked", () => {
  assert.equal(said([], { labels: ["docs"], events: [] }).verdict, "pass");
});

test("a green check from before the label is no full run", () => {
  assert.equal(said([run(1, 5, "success")]).verdict, "missing");
  assert.equal(said([run(1, 5, "success"), run(2, 12, null)]).verdict, "wait");
  assert.equal(said([run(1, 5, "success"), run(2, 12, "success")]).verdict, "pass");
  // Added again, or all-apps after full-ci: the run since the last of them counts.
  assert.equal(
    said([run(2, 12, "success")], { events: [added("full-ci", 10), added("full-ci", 20)] }).verdict,
    "missing",
  );
  const both = {
    labels: ["full-ci", "all-apps"],
    events: [added("full-ci", 10), added("all-apps", 20)],
  };
  assert.equal(said([run(2, 12, "success")], both).verdict, "missing");
  assert.equal(said([run(2, 12, "success"), run(3, 21, "success")], both).verdict, "pass");
});

test("of runs made together the cancelled one is passed over, whichever number is higher", () => {
  assert.equal(said([run(9, 12, "cancelled"), run(8, 12, "success")]).verdict, "pass");
  assert.equal(said([run(9, 12, "cancelled"), run(8, 12, null)]).verdict, "wait");
  assert.match(said([run(8, 12, "success"), run(9, 14, "cancelled")]).why, /9 ended cancelled/);
  assert.match(said([run(9, 12, "cancelled")]).why, /9 ended cancelled/);
});

test("a run cancelled before it had a job is no result, however late it was made (T5469)", () => {
  const of = (id) => (id === 9 ? { total_count: 0, jobs: [] } : jobs()());
  assert.equal(said([run(8, 12, "success"), run(9, 14, "cancelled")], { of }).verdict, "pass");
  assert.equal(said([run(8, 12, null), run(9, 14, "cancelled")], { of }).verdict, "wait");
  // Alone it is as if no run had started.
  assert.equal(said([run(9, 14, "cancelled")], { of }).verdict, "missing");
});

test("a failed run stands until a later one is green, and one still going is waited for", () => {
  for (const ended of ["failure", "timed_out", "startup_failure", "action_required"])
    assert.equal(said([run(1, 12, ended)]).verdict, "refuse", ended);
  assert.equal(said([run(1, 12, "failure"), run(2, 14, "success")]).verdict, "pass");
  assert.equal(said([run(1, 12, "success"), run(2, 14, "failure")]).verdict, "refuse");
  assert.equal(said([run(1, 12, "success"), run(2, 14, null)]).verdict, "wait");
});

test("runs of another head, workflow or event, and those of other labels, say nothing", () => {
  for (const more of [
    { head_sha: "b".repeat(40) },
    { path: ".github/workflows/one.yml" },
    { event: "workflow_dispatch" },
    { conclusion: "skipped" },
  ])
    assert.equal(said([run(1, 12, "success", more)]).verdict, "missing");
});

test("a green run counts only when it made the full check and every job is green", () => {
  const green = [run(1, 12, "success")];
  assert.match(said(green, { of: jobs("skipped") }).why, /did not make the full check/);
  assert.match(
    said(green, { of: jobs("success", { name: "full-studio walk", conclusion: null }) }).why,
    /full-studio walk/,
  );
  assert.match(
    said(green, { of: () => ({ total_count: 9, jobs: jobs()().jobs }) }).why,
    /does not list all/,
  );
});

test("another pull request's run on the same commit never counts, and one of both is refused", () => {
  const other = { pull_requests: [{ number: 999 }] };
  assert.equal(said([run(1, 12, "success", other)]).verdict, "missing");
  assert.equal(said([run(1, 12, "success", { pull_requests: [] })]).verdict, "missing");
  const both = { pull_requests: [{ number: PR }, { number: 999 }] };
  assert.match(said([run(1, 12, "success", both)]).why, /another pull request's too/);
});

test("a run counts only for the labels it was started with", () => {
  const both = {
    labels: ["full-ci", "all-apps"],
    events: [added("full-ci", 12), added("all-apps", 12)],
  };
  // Both labels in one second: the sampled run is green and the one for every app was cancelled.
  const runs = [run(1, 12, "success"), run(2, 12, "cancelled")];
  const only = said(runs, { ...both, of: jobs("success", plan(" full-ci")) });
  assert.match(only.why, /run 1 was not started with all-apps/);
  assert.equal(only.verdict, "refuse");
  assert.equal(
    said(runs, { ...both, of: jobs("success", plan(" full-ci all-apps")) }).verdict,
    "pass",
  );
  // Of two green ones made in one second, the one that had them all, wherever it is listed.
  const of = (id) => jobs("success", plan(id === 1 ? " full-ci" : " full-ci all-apps"))();
  for (const list of [
    [1, 2],
    [2, 1],
  ])
    assert.equal(
      said(
        list.map((id) => run(id, 12, "success")),
        { ...both, of },
      ).verdict,
      "pass",
    );
  // A run from before ci.yml named its labels says nothing of them; nor do words that only look so.
  for (const words of ["", " all-apps full-ci", " full-ci-later"])
    assert.equal(
      said([run(1, 12, "success")], { of: jobs("success", plan(words)) }).verdict,
      "refuse",
    );
});

test("the plan's step in ci.yml is named as it is read here", () => {
  const ci = readFileSync(".github/workflows/ci.yml", "utf8");
  const name = /- name: "(Plan the full check:.*)"\n\s+id: plan\n/.exec(ci)?.[1] ?? "";
  for (const label of ["full-ci", "all-apps"])
    assert.ok(
      name.includes(
        `contains(github.event.pull_request.labels.*.name, '${label}') && ' ${label}' || ''`,
      ),
    );
  assert.ok(name.indexOf("full-ci") < name.indexOf("all-apps"));
});

test("in doubt it refuses: a moved head, a label nobody is seen to add, a time that is none", () => {
  assert.equal(said([run(1, 12, "success")], { head: "b".repeat(40) }).verdict, "refuse");
  assert.equal(said([run(1, 12, "success")], { events: [] }).verdict, "refuse");
  assert.throws(() => said([run(1, 12, "success", { created_at: null })]), /no time/);
});

test("merge-green's own scan of plain documents reads what a merge commit itself brings in", () => {
  const options =
    /--log-opts="(.*) \$base\.\.\$head"/.exec(
      readFileSync("scripts/merge-green.sh", "utf8"),
    )?.[1] ?? "";
  const dir = mkdtempSync(join(tmpdir(), "full-run-"));
  try {
    const git = (...a) =>
      execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], {
        cwd: dir,
        encoding: "utf8",
      }).trim();
    const commit = (file, text) => {
      writeFileSync(join(dir, file), text);
      git("add", "-A");
      git("commit", "-q", "-m", file);
    };
    git("init", "-q", "-b", "main");
    commit("a.md", "a\n");
    git("checkout", "-q", "-b", "pr");
    commit("b.md", "b\n");
    git("checkout", "-q", "main");
    commit("c.md", "c\n");
    const base = git("rev-parse", "main");
    git("checkout", "-q", "pr");
    git("merge", "-q", "--no-ff", "--no-commit", "main");
    commit("d.md", "only in the merge\n");
    // As the scanner calls git: log -p -U0, then the options.
    assert.match(
      git("log", "-p", "-U0", ...options.split(" ").filter(Boolean), `${base}..pr`),
      /^\+only in the merge$/m,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
