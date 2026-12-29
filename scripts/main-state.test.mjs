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
      workflow: () => "on: push\n",
      runsOf: () => [],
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
  const [first, second, third] = ["1", "2", "3"].map((c) => c.repeat(40));
  const run = (id, sha) => ({ id, head_sha: sha });
  const of = ({
    list,
    byCommit = {},
    commits = [first, second, third],
    age = 1,
    jobs,
    on = "on:\n  push:\n    branches: [main]\njobs:\n",
  }) =>
    mainState(
      {
        mark: () => undefined,
        mainRuns: () => list,
        recent: () => commits,
        workflow: () => on ?? undefined,
        runsOf: (sha) => byCommit[sha] ?? [],
        made: () => Date.now() - age * 60_000,
        jobs: (id) => jobs[id],
        pull: () => ({ base: { ref: "main" } }),
      },
      { pr: PR, head: HEAD, docs: true },
    );
  const jobs = { old: RED, was: GREEN, red: RED, green: GREEN, going: [job("build", null)] };
  const old = [run("old", BUILT)];
  const wasGreen = [run("was", BUILT)];
  for (const list of [old, wasGreen, []]) {
    const none = of({ list, jobs });
    assert.equal(none.ok, false);
    assert.match(none.why, /^GitHub's list of main's runs is older than main/);
    // By commit: the newest that has finished speaks for main, and the old list never does.
    const going = { [first]: [run("going", first)] };
    assert.match(
      of({ list, jobs, byCommit: { ...going, [second]: [run("going", second)] } }).why,
      /no run of 333333333|older than main/,
    );
    const red = { ...going, [second]: [run("red", second)], [third]: [run("green", third)] };
    assert.match(of({ list, jobs, byCommit: red }).why, /^main is red: .* in run red/);
    const green = { ...going, [second]: [run("green", second)], [third]: [run("red", third)] };
    assert.equal(of({ list, jobs, byCommit: green }).ok, true);
  }
  // It lacks only the last merges: those are found by commit, before it.
  const short = [run("green", third)];
  const none = { [second]: [run("going", second)] };
  assert.match(
    of({ list: short, jobs, byCommit: { [second]: [run("red", second)] } }).why,
    /^main is red: .* in run red/,
  );
  assert.equal(of({ list: short, jobs, byCommit: none }).ok, true);
  // One in between that the list lacks is found by commit; one that nothing names holds the merge, unless a later one
  // has finished. The newest may be without a run yet.
  for (const newest of ["going", "cut"]) {
    const gap = [run(newest, first), run("green", third)];
    const more = { ...jobs, cut: CUT };
    assert.match(
      of({ list: gap, jobs: more, byCommit: { [second]: [run("red", second)] } }).why,
      /^main is red: .* in run red/,
    );
    assert.match(of({ list: gap, jobs: more }).why, /^GitHub names no run of 222222222 on main/);
  }
  assert.equal(of({ list: [run("green", first), run("red", third)], jobs }).ok, true);
  assert.equal(of({ list: [run("green", second), run("red", third)], jobs }).ok, true);
  const fourth = "4".repeat(40);
  // A commit that the list holds may have a newer run that it lacks: started by hand, say.
  const all = [run(3, first), run(2, second), run(1, third)];
  const known = { 9: RED, 8: GREEN, 3: GREEN, 2: GREEN, 1: GREEN };
  const byHand = (id) => of({ list: all, jobs: known, byCommit: { [first]: [run(id, first)] } });
  assert.match(byHand(9).why, /^main is red: .* in run 9/);
  known[3] = RED;
  assert.equal(byHand(8).ok, true);
  assert.equal(byHand(3).ok, false);
  // The commits are so far behind that the list holds none of them: its newer runs still speak first, its older never.
  const apart = (id) =>
    of({
      list: [run(id, BUILT)],
      jobs: { ...known, 3: GREEN, 0: RED },
      byCommit: { [first]: [run(3, first)], [second]: [run(2, second)], [third]: [run(1, third)] },
    });
  assert.match(apart(9).why, /^main is red: .* in run 9/);
  assert.equal(apart(0).ok, true);
  // The newest may be without a run just after its merge, and not later: it can have failed then.
  const late = { list: [run("green", second), run("green", third)], jobs };
  assert.equal(of(late).ok, true);
  assert.match(of({ ...late, age: 3 }).why, /^GitHub names no run of 111111111 on main/);
  // With a path filter the list alone speaks, however old, and nothing else is asked.
  const some = { ...late, age: 3, on: "on:\n  push:\n    paths-ignore: [docs]\n" };
  assert.equal(of({ ...some, byCommit: { [first]: [run("red", first)] } }).ok, true);
  assert.match(of({ ...some, list: old }).why, /^main is red: .* in run old/);
  // Only the newest is listed, and is going; no run of the others is found.
  assert.match(of({ list: [run("going", first)], jobs }).why, /lacks some/);
  // Or runs of each of the last five are found, none has finished, and the list has nothing before them.
  const five = ["1", "2", "3", "4", "5"].map((c) => c.repeat(40));
  const busy = Object.fromEntries(five.map((sha, i) => [sha, [run(10 - i, sha)]]));
  const goes = Object.fromEntries(five.map((_, i) => [10 - i, [job("build", null)]]));
  const list = [run(10, five[0])];
  assert.match(of({ list, commits: five, byCommit: busy, jobs: goes }).why, /older than main or/);
  const before = { list: [...list, run("was", BUILT)], commits: five, byCommit: busy };
  assert.equal(of({ ...before, jobs: { ...goes, ...jobs } }).ok, true);
  // The commits are the ones that are behind: a newer run than theirs still speaks first.
  const behind = [run("red", fourth), run("green", first), run("green", third)];
  assert.match(
    of({ list: behind, jobs, byCommit: { [second]: [run("green", second)] } }).why,
    /^main is red: .* in run red, on 444444444/,
  );
  // A trigger that is not read is no reason to go on, and none to call main red.
  assert.match(of({ list: old, jobs, on: "on: *events\n" }).why, /could not be read from ci\.yml/);
  // Nor has a repository without the workflow a run to miss.
  assert.equal(of({ list: [], jobs, on: null }).ok, true);
  // Where a push to main starts no run, the last one stands, however old.
  assert.equal(of({ list: wasGreen, jobs, on: "on:\n  pull_request:\njobs:\n" }).ok, true);
});

test("whether a push to main starts a run is read from the workflow, and main's commits by first parent", () => {
  assert.equal(runsOnPush(readFileSync(".github/workflows/ci.yml", "utf8")), true);
  const main = "    branches: [main]\n";
  for (const [on, each] of [
    ["name: CI\non: [push, pull_request]\njobs:\n", true],
    ["on: push\n", true],
    ['"on":\n  push:\n', true],
    ["on:\n    - pull_request\n    - push\n", true],
    [`on:\n  pull_request:\n  push:\n${main}jobs:\n`, true],
    ['on:\n    push:\n        branches:\n            - release\n            - "main"\n', true],
    [`on:\n  push:\n${main}    tags: [v1]\n`, true],
    ["on: pull_request # no push\n", false],
    ["on:\n  pull_request:\n    paths-ignore: [a]\njobs:\n  push:\n    x: 1\n", false],
    ["on:\n  push:\n    branches: [release]\n", false],
    ["on:\n  push:\n    tags: [v1]\n", false],
    [`on:\n  push:\n${main}    paths-ignore:\n      - "*.md"\njobs:\n`, false],
    ["on:\n  push:\n    branches: [release]\n    paths: [a]\n", false],
    // Not read, and so not guessed.
    ['on:\n  push: { branches: [main], paths-ignore: ["*.md"] }\n', undefined],
    ["on:\n  push:\n    branches-ignore: [main]\n", undefined],
    ['on:\n  push:\n    branches: ["**", "!main"]\n', undefined],
    ["on: { push: }\n", undefined],
    ["jobs:\n", undefined],
  ])
    assert.equal(runsOnPush(on), each, on);
  const commit = (sha, ...parents) => ({ sha, parents: parents.map((p) => ({ sha: p })) });
  const list = [commit("m2", "m1", "x"), commit("x", "m0"), commit("m1", "m0"), commit("m0", "l")];
  // One that the page of commits lacks, behind a long side branch, is asked for by itself.
  const asked = [];
  const alone = (sha) => {
    asked.push(sha);
    return commit(sha);
  };
  assert.deepEqual(firstParents("m2", list, alone), ["m2", "m1", "m0", "l"]);
  assert.deepEqual(asked, ["l"]);
  // The branch is where main is, also when the page of commits is behind it.
  const tip = (sha) => commit(sha, ...(sha === "m3" ? ["m2"] : []));
  assert.deepEqual(firstParents("m3", list, tip, 3), ["m3", "m2", "m1"]);
  assert.deepEqual(firstParents("m2", list, alone, 2), ["m2", "m1"]);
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
