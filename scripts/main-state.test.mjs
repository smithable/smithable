// T5511: whether main may take a pull request, from GitHub's answers as they are. The refusal itself is in
// merge-green.test.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { firstParents, mainState, mends, runsOnPush, shared, shortChecks } from "./main-state.mjs";

const HEAD = "a".repeat(40);
const BUILT = "b".repeat(40);
const FORKED = "c".repeat(40);
const PR = 12;
const job = (name, conclusion, ...steps) => ({
  name,
  conclusion,
  steps: steps.map((s) => ({ name: s })),
});
const GREEN = [job("build", "success"), job("short-result", "success")];
const RED = [job("build", "failure"), job("units", "failure"), job("short-result", "failure")];
const CUT = [job("build", "cancelled"), job("short-result", "failure")];
const headRun = (id, second, more = {}) => ({
  id,
  path: ".github/workflows/ci.yml",
  event: "pull_request",
  conclusion: "success",
  head_sha: HEAD,
  created_at: new Date(Date.UTC(2026, 11, 25, 9, 0, second)).toISOString(),
  pull_requests: [{ number: PR }],
  ...more,
});
/** main: the jobs of its runs, newest first; since: the files main has changed since a commit. */
const said = (
  {
    mark,
    main = [GREEN],
    metadata = [],
    base = "main",
    runs = [],
    jobs = {},
    own = ["src/a.ts"],
    since = {},
  } = {},
  docs = false,
) =>
  mainState(
    {
      mark: () => mark,
      mainRuns: () =>
        main.map((_, i) => ({ id: `main${i}`, head_sha: "d".repeat(40), ...metadata[i] })),
      recent: () => [metadata[0]?.head_sha ?? "d".repeat(40)],
      jobs: (id) => (String(id).startsWith("main") ? main[Number(id.slice(4))] : jobs[id]),
      pull: () => ({ base: { ref: base } }),
      headRuns: () => runs,
      files: () => own.map((filename) => ({ filename })),
      forked: () => FORKED,
      since: (commit) => (since[commit] ?? []).map((filename) => ({ filename })),
    },
    { pr: PR, head: HEAD, docs },
  );

test("a sound main that changed none of its files takes it", () => {
  assert.equal(said().ok, true);
  assert.equal(said({ since: { [FORKED]: ["src/b.ts"] } }).ok, true);
});

test("the last run of main that finished its short checks speaks for main", () => {
  assert.match(
    said({ main: [RED, GREEN] }).why,
    /main is red: build, units failed in run main0, on ddddddddd/,
  );
  assert.equal(said({ main: [GREEN, RED] }).ok, true);
  // One that was cancelled, was skipped or is going says nothing: the run before it does.
  for (const none of [CUT, [], [job("build", "skipped")], [job("build", null)]]) {
    assert.equal(said({ main: [none, RED] }).ok, false);
    assert.equal(said({ main: [none, GREEN] }).ok, true);
  }
  // A long check of main that failed is no broken main.
  assert.equal(said({ main: [[...GREEN, job("full-studio walk", "failure")]] }).ok, true);
  assert.equal(shortChecks([job("lint", "timed_out")]).state, "red");
  // Plain documents are asked about main's state alone.
  assert.equal(said({ main: [RED] }, true).ok, false);
  assert.equal(said({ own: ["a.ts"], since: { [FORKED]: ["a.ts"] } }, true).ok, true);
});

test("a list of main's runs that is older than main is no answer: neither red nor green (T6697)", () => {
  const recent = ["1", "2", "3"].map((c) => c.repeat(40));
  const run = (id, sha) => ({ id, head_sha: sha });
  const of = ({
    lists,
    byCommit = {},
    jobs,
    on = "on:\n  push:\n    branches: [main]\njobs:\n",
  }) => {
    let asked = 0;
    let waits = 0;
    const verdict = mainState(
      {
        mark: () => undefined,
        mainRuns: () => lists[Math.min(asked++, lists.length - 1)],
        recent: () => recent,
        workflow: () => on,
        runsOf: (sha) => byCommit[sha] ?? [],
        wait: () => waits++,
        jobs: (id) => jobs[id],
        pull: () => ({ base: { ref: "main" } }),
      },
      { pr: PR, head: HEAD, docs: true },
    );
    return { ...verdict, asked, waits };
  };
  const [first, second, third] = recent;
  const jobs = { old: RED, was: GREEN, red: RED, green: GREEN, going: [job("build", null)] };
  const old = [run("old", BUILT)];
  const wasGreen = [run("was", BUILT)];
  for (const list of [old, wasGreen, []]) {
    const none = of({ lists: [list], jobs });
    assert.equal(none.ok, false);
    assert.match(none.why, /^GitHub's list of main's runs is older than main/);
    assert.deepEqual([none.asked, none.waits], [4, 3]);
    // By commit: the newest that has finished speaks for main, and the old list never does.
    const going = { [first]: [run("going", first)] };
    assert.match(of({ lists: [list], jobs, byCommit: going }).why, /older than main/);
    const red = { ...going, [second]: [run("red", second)], [third]: [run("green", third)] };
    assert.match(of({ lists: [list], jobs, byCommit: red }).why, /^main is red: .* in run red/);
    const green = { ...going, [second]: [run("green", second)], [third]: [run("red", third)] };
    assert.equal(of({ lists: [list], jobs, byCommit: green }).ok, true);
  }
  // Asked again, the list is whole.
  const late = of({ lists: [old, [run("green", first)]], jobs });
  assert.deepEqual([late.ok, late.asked, late.waits], [true, 2, 1]);
  // It lacks only the last merges: those are asked by commit, before it and without a wait.
  const short = [run("green", third)];
  assert.match(
    of({ lists: [short], jobs, byCommit: { [second]: [run("red", second)] } }).why,
    /^main is red: .* in run red/,
  );
  const fresh = of({ lists: [short], jobs });
  assert.deepEqual([fresh.ok, fresh.asked, fresh.waits], [true, 1, 0]);
  // Where a push to main starts no run, the last one stands, however old.
  assert.equal(of({ lists: [wasGreen], jobs, on: "on:\n  pull_request:\njobs:\n" }).ok, true);
});

test("whether a push to main starts a run is read from the workflow, and main's commits by first parent", () => {
  assert.equal(runsOnPush(readFileSync(".github/workflows/ci.yml", "utf8")), true);
  assert.equal(runsOnPush("name: CI\non: [push, pull_request]\njobs:\n"), true);
  assert.equal(runsOnPush("on:\n  pull_request:\n  push:\n    branches: [main]\njobs:\n"), true);
  for (const none of [
    "on:\n  pull_request:\n    paths-ignore: [a]\n  workflow_dispatch:\njobs:\n  push:\n    x: 1\n",
    'on:\n  push:\n    branches: [main]\n    paths-ignore:\n      - "*.md"\njobs:\n',
  ])
    assert.equal(runsOnPush(none), false);
  const commit = (sha, ...parents) => ({ sha, parents: parents.map((p) => ({ sha: p })) });
  const list = [commit("m2", "m1", "x"), commit("x", "m0"), commit("m1", "m0"), commit("m0", "l")];
  assert.deepEqual(firstParents(list), ["m2", "m1", "m0"]);
  assert.deepEqual(firstParents(list, 2), ["m2", "m1"]);
});

test("a scheduled report of the same full failure needs earlier green short checks on that head", () => {
  const sha = "dc10a91687a52f9b22cd66f28f242a8795d32e6b";
  const schedule = { event: "schedule", head_sha: sha };
  const push = { event: "push", head_sha: sha };
  const plan = { name: "Full check or short run", conclusion: "success" };
  const report = { name: `Repeat scheduled full failure on ${sha}`, conclusion: "failure" };
  const scope = { ...job("scope", "failure"), steps: [plan, report] };
  const full = [...GREEN, job("full-studio", "failure"), job("full-result", "failure")];
  const sequence = { main: [[scope], full, GREEN], metadata: [schedule, schedule, push] };
  assert.equal(said(sequence).ok, true);
  assert.equal(said({ ...sequence, mark: "broken" }).ok, false);
  assert.equal(said({ ...sequence, since: { [FORKED]: ["src/a.ts"] } }).ok, false);
  for (const main of [[[scope]], [[scope], RED, GREEN], [[scope], CUT, RED]]) {
    assert.equal(said({ ...sequence, main }).ok, false);
  }
  assert.equal(
    said({ ...sequence, metadata: [schedule, { ...schedule, head_sha: HEAD }] }).ok,
    false,
  );
  assert.equal(said({ ...sequence, metadata: [push, schedule, push] }).ok, false);
  for (const first of [
    [job("scope", "failure")],
    [{ ...scope, conclusion: "timed_out" }],
    [{ ...scope, steps: [report] }],
    [{ ...scope, steps: [plan, { ...report, name: "other" }] }],
    [{ ...scope, steps: [plan, report, { name: "post", conclusion: "failure" }] }],
    [scope, job("policy", "failure")],
    [scope, job("units", "timed_out")],
  ])
    assert.equal(said({ ...sequence, main: [first, full, GREEN] }).ok, false);
});

test("a mark holds everything but the mend it names, also when main's runs are green", () => {
  assert.match(
    said({ mark: "the cli does not build" }).why,
    /marked as broken \("the cli does not build"\)/,
  );
  assert.equal(said({ mark: "mend #13: no build" }).ok, false);
  assert.equal(said({ mark: "mend #12: no build", main: [RED] }).ok, true);
  assert.equal(said({ mark: "Mend #13, #12", main: [RED] }).ok, true);
  assert.equal(said({ mark: " " }).ok, true);
  // Named as something else, or as part of another number, it is no mend.
  for (const mark of ["broken by #12", "mend #123", "mend #13, broken by #12"])
    assert.equal(mends(mark, PR), false);
  // The mend is held to the files as any other.
  assert.equal(said({ mark: "mend #12", own: ["a.ts"], since: { [FORKED]: ["a.ts"] } }).ok, false);
});

test("a file both have changed since main as the green run had it is refused", () => {
  const files = {
    own: ["src/a.ts", "src/b.ts"],
    since: { [FORKED]: ["src/a.ts"], [BUILT]: ["src/b.ts"] },
  };
  const built = [job("check", "success", "Set up job", `Built with main ${BUILT}`)];
  assert.match(
    said(files).why,
    /^both sides changed src\/a\.ts: main has since ccccccccc,.*Merge main into the branch, push and wait/,
  );
  assert.match(
    said({ ...files, runs: [headRun(1, 5)], jobs: { 1: built } }).why,
    /src\/b\.ts: main has since bbbbbbbbb/,
  );
  // A run from before the step was there: the commit the branch left main at.
  assert.match(
    said({ ...files, runs: [headRun(1, 5)], jobs: { 1: [job("check", "success")] } }).why,
    /ccccccccc/,
  );
  // The newest green run of this pull request on this head, and no other.
  const other = [job("check", "success", `Built with main ${"e".repeat(40)}`)];
  for (const more of [
    { conclusion: "failure" },
    { event: "push" },
    { head_sha: "9".repeat(40) },
    { pull_requests: [{ number: 13 }] },
    { path: ".github/workflows/one.yml" },
  ])
    assert.match(
      said({ ...files, runs: [headRun(2, 9, more), headRun(1, 5)], jobs: { 1: built, 2: other } })
        .why,
      /bbbbbbbbb/,
    );
  assert.equal(
    said({ ...files, runs: [headRun(1, 5), headRun(2, 9)], jobs: { 1: built, 2: other } }).ok,
    true,
  );
});

test("Markdown and embedded files are left out, a snapshot is not; a renamed file counts under both names", () => {
  const names = ["docs/spec/v0.1.md", "src/fixes.gen.ts"];
  assert.equal(said({ own: names, since: { [FORKED]: names } }).ok, true);
  // smithable#2513 (T5778): main's new examples stood in the snapshot under the names the pull request took away.
  const snapshot = [...names, "src/__snapshots__/a.test.ts.snap"];
  assert.match(
    said({ own: snapshot, since: { [FORKED]: snapshot } }).why,
    /^both sides changed src\/__snapshots__\/a\.test\.ts\.snap: /,
  );
  assert.deepEqual(
    shared([{ filename: "new.ts", previous_filename: "old.ts" }], [{ filename: "old.ts" }]),
    ["old.ts"],
  );
  assert.deepEqual(
    shared([{ filename: "old.ts" }], [{ filename: "new.ts", previous_filename: "old.ts" }]),
    ["old.ts"],
  );
});

test("more changed files than GitHub names are refused, and another base than main is not asked about", () => {
  const many = Array.from({ length: 300 }, (_, i) => `f${i}`);
  assert.match(said({ since: { [FORKED]: many } }).why, /300 files or more/);
  assert.equal(said({ base: "side", mark: "broken", main: [RED] }).ok, true);
});

test("ci.yml names the short checks and the step as they are read here", () => {
  const ci = readFileSync(".github/workflows/ci.yml", "utf8");
  assert.match(
    ci,
    /\n {2}short-result:\n {4}needs: \[scope, secrets, policy, lint, build, units\]\n/,
  );
  const check = ci.slice(ci.indexOf("\n  check:\n"));
  assert.match(check, /- name: Built with main \$\{\{ needs\.scope\.outputs\.main \}\}\n/);
});
