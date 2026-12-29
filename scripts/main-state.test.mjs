// T5511: whether main may take a pull request, from GitHub's answers as they are. The refusal itself is in
// merge-green.test.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { mainState, mends, shared, shortChecks } from "./main-state.mjs";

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
