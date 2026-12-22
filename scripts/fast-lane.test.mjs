// T4627: the fast lane's batches: what a head's newest run checked, when a batch may open, who may join it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { coverage, joins, laneState, membersIn, WALK_EVERY } from "./fast-lane.mjs";

const MIN = 60_000;
const NOW = Date.parse("2026-12-24T12:00:00Z");
const run = (id, jobs, status = "completed") => ({ id, status, jobs });
const FAST = { scope: "success", fast: "success", "lint-build-units": "skipped", check: "success" };
const BROAD = {
  scope: "success",
  fast: "skipped",
  "lint-build-units": "success",
  check: "success",
};

test("the newest real run of a head says what was checked", () => {
  assert.equal(coverage([]), "none");
  assert.equal(coverage([run(1, FAST)]), "fast");
  assert.equal(coverage([run(1, BROAD)]), "broad");
  // full-ci added after a green fast check: its old green counts for nothing while the new run goes.
  assert.equal(coverage([run(2, {}, "in_progress"), run(1, FAST)]), "running");
  assert.equal(coverage([run(2, {}, "queued"), run(1, FAST)]), "running");
  assert.equal(coverage([run(1, FAST), run(2, BROAD)]), "broad");
  assert.equal(coverage([run(2, { ...BROAD, check: "failure" }), run(1, FAST)]), "failed");
  assert.equal(
    coverage([run(2, { scope: "cancelled" }), run(1, FAST)]),
    "failed",
    "a cancelled newer run",
  );
  // Another label's run skips every job and changes nothing.
  assert.equal(coverage([run(3, { scope: "skipped", check: "skipped" }), run(1, FAST)]), "fast");
  // A green check over neither is not understood.
  assert.equal(coverage([run(1, { scope: "success", check: "success" })]), "failed");
});

const check = (minutesAgo, over = {}) => ({
  sha: "a".repeat(40),
  members: 0,
  walk: false,
  status: "completed",
  conclusion: "success",
  started: NOW - minutesAgo * MIN,
  ended: NOW - (minutesAgo - 7) * MIN,
  ...over,
});
const state = (over) =>
  laneState({
    now: NOW,
    since: NOW - 2000 * MIN,
    main: "a".repeat(40),
    checks: [check(30)],
    uncovered: [],
    opened: null,
    ...over,
  });
const failure = { conclusion: "failure" };

test("a batch opens on a green main alone, one at a time", () => {
  assert.equal(state().state, "open");
  assert.equal(state({ since: Number.NaN }).state, "off");
  assert.equal(state({ checks: [] }).state, "needs-base");
  assert.equal(state({ main: "b".repeat(40) }).state, "needs-base", "main moved on since");
  assert.equal(state({ opened: NOW - MIN }).state, "pending");
  assert.equal(
    state({
      checks: [check(5, { status: "in_progress", conclusion: null, members: 2 }), check(30)],
    }).state,
    "pending",
  );
});

test("late, cancelled, run again, failed or uncovered: shut until a check that started later passes", () => {
  const going = { status: "in_progress", conclusion: null, members: 1 };
  assert.equal(
    state({ checks: [check(21, going), check(60)] }).state,
    "frozen",
    "20 minutes without a result",
  );
  assert.equal(
    state({ opened: NOW - 21 * MIN }).state,
    "frozen",
    "a batch whose checks never started",
  );
  assert.equal(state({ uncovered: ["c".repeat(40)] }).state, "frozen");
  for (const conclusion of ["cancelled", "rerun"]) {
    assert.equal(
      state({ checks: [check(100, { conclusion, members: 1 }), check(200)] }).state,
      "frozen",
      conclusion,
    );
    assert.equal(
      state({ checks: [check(30), check(100, { conclusion, members: 1 })] }).state,
      "open",
      `${conclusion}, then green`,
    );
  }
  assert.equal(
    state({ checks: [check(12, { ...failure, members: 1 }), check(60)] }).state,
    "frozen",
  );
  // Started before the failure was known, so it is no answer to it.
  assert.equal(
    state({ checks: [check(12, failure), check(13, { ended: NOW - MIN }), check(60)] }).state,
    "frozen",
  );
});

test("a failed walk is healed by a walk only", () => {
  const before = { since: NOW - 60 * MIN };
  const red = check(300, { ...failure, walk: true });
  const got = state({ ...before, checks: [check(30), red] });
  assert.equal(got.state, "frozen");
  assert.equal(got.rewalk, true);
  assert.equal(state({ ...before, checks: [check(30, { walk: true }), red] }).state, "open");
});

test("the lane ends on a main red for over 15 minutes, or two failed batches in a day", () => {
  assert.equal(state({ checks: [check(40, { ...failure, members: 1 })] }).state, "ended");
  const quick = (ago) => [
    check(ago - 8, { ended: NOW - (ago - 14) * MIN }),
    check(ago, { ...failure, members: 1 }),
  ];
  assert.equal(state({ checks: quick(100) }).state, "open", "healed in time");
  assert.equal(state({ checks: [...quick(100), ...quick(400)] }).state, "ended");
  assert.equal(
    state({ checks: [...quick(100), ...quick(1700)] }).state,
    "open",
    "more than a day apart",
  );
  assert.equal(
    state({ since: NOW - 60 * MIN, checks: quick(100) }).state,
    "open",
    "before it was switched on again",
  );
});

test("every fifth batch walks", () => {
  const some = (n, walkAt) =>
    Array.from({ length: n }, (_, i) => check(30 + i * 20, { members: 1, walk: i === walkAt }));
  assert.equal(state({ checks: some(WALK_EVERY - 2) }).walk, false);
  assert.equal(state({ checks: some(WALK_EVERY - 1) }).walk, true);
  assert.equal(state({ checks: some(8, 2) }).walk, false);
  assert.equal(state({ checks: some(8, 4) }).walk, true);
});

const families = { opus: "p", sonnet: "p", sol: "q", astra: "q", "@only:q": ["astra"] };
const good = {
  pr: { state: "OPEN", isDraft: false, baseRefName: "main", body: "x\n\nFast lane: filtering" },
  cover: "fast",
  labels: [],
  reads: [
    {
      reader: "astra",
      verdict: "verdict=approve",
      note: "read it all, class=filtering, fine".replace(",", ""),
    },
  ],
  authors: ["opus"],
  families,
};
const read = (over) => [{ ...good.reads[0], note: "class=filtering", ...over }];

test("a member needs its class signed by an independent reader of that head", () => {
  assert.equal(joins({ ...good, reads: read() }), "");
  for (const [name, over] of Object.entries({
    "no read": { reads: [] },
    "another class": { reads: read({ note: "class=navigation" }) },
    "no class": { reads: read({ note: "fine" }) },
    "its own family": { reads: read({ reader: "sonnet" }) },
    "a reader its family does not send": { reads: read({ reader: "sol" }) },
    "not an approval": { reads: read({ verdict: "verdict=low" }) },
    "an unknown author": { reads: read(), authors: ["opus", "claude"] },
    "no author": { reads: read(), authors: [] },
    "the text no longer claims it": { reads: read(), pr: { ...good.pr, body: "x" } },
    closed: { reads: read(), pr: { ...good.pr, state: "CLOSED" } },
    "another base": { reads: read(), pr: { ...good.pr, baseRefName: "x" } },
    "full-ci": { reads: read(), labels: ["full-ci"] },
    "all-apps": { reads: read(), labels: ["all-apps"] },
    "a broad run": { reads: read(), cover: "broad" },
    "a run going": { reads: read(), cover: "running" },
  }))
    assert.notEqual(joins({ ...good, ...over }), "", name);
});

const batch = createRequire(new URL("../packages/core/package.json", import.meta.url))(
  "yaml",
).parse(readFileSync(new URL("../.github/workflows/fast-batch.yml", import.meta.url), "utf8"));

test("a batch run's title names its members, and its verdict needs every part", () => {
  const h = (c) => c.repeat(40);
  assert.deepEqual(membersIn(`Fast batch: #12@${h("a")} #13@${h("b")} walk`), [
    { pr: 12, head: h("a") },
    { pr: 13, head: h("b") },
  ]);
  assert.deepEqual(membersIn("Fast batch: base check"), []);
  assert.deepEqual(batch.jobs["batch-result"].needs, ["verify", "smoke", "walk"]);
  const says = (VERIFY, SMOKE, WALK, WALK_ASKED) =>
    spawnSync("bash", ["-e", "-c", batch.jobs["batch-result"].steps[0].run], {
      env: { PATH: process.env.PATH, VERIFY, SMOKE, WALK, WALK_ASKED },
    }).status === 0;
  assert.ok(says("success", "success", "skipped", "false"));
  assert.ok(says("success", "success", "success", "true"));
  assert.ok(!says("success", "success", "skipped", "true"));
  for (const r of ["failure", "cancelled", "skipped", ""]) {
    assert.ok(!says(r, "success", "skipped", "false"), r);
    assert.ok(!says("success", r, "skipped", "false"), r);
    assert.ok(!says("success", "success", r, "true"), r);
  }
});
