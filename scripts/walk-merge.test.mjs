import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { variants } from "./feature-pairs.mjs";
import { one } from "./full-groups.mjs";
import { walkOf, walksPassed } from "./walk-merge.mjs";
import { WALKS, walksAt } from "./walk-record.mjs";

const APP = WALKS["scripts/test-apps.mjs"];
const missing = [{ file: "scripts/x.mjs", blob: "b2", walks: ["studio:walk", "studio:look"] }];
const both = () => missing[0].walks;
const blobAt = (commit) => ({ old: "b1", new: "b2" })[commit];
const ONE = ".github/workflows/one.yml";
const CI = ".github/workflows/ci.yml";
const run = (id, more = {}) => ({
  id,
  path: ONE,
  head_sha: "new",
  status: "completed",
  conclusion: "success",
  ...more,
});
const job = (name, conclusion, minute = 0, status = "completed") => ({
  name,
  conclusion,
  status,
  completed_at: conclusion && `2026-12-22T09:${String(minute).padStart(2, "0")}:00Z`,
});
const verdict = (runs, jobs) =>
  walksPassed(
    missing,
    runs,
    (id) => jobs[id],
    (commit) => blobAt(commit),
    both,
  ).verdict;

test("the names the two workflows give their jobs are the walks they run", () => {
  assert.equal(walkOf("one app crm"), APP);
  assert.equal(walkOf("full-apps clinic contacts crew"), APP);
  assert.equal(walkOf("one studio walk"), "studio:walk");
  assert.equal(walkOf("full-studio walk"), "studio:walk");
  assert.equal(walkOf("one studio look"), "studio:look");
  for (const other of [
    "one studio release-review",
    "one app $" + "{{ matrix.group }}",
    "units",
    "full-plan",
  ])
    assert.equal(walkOf(other), undefined, other);
  // The names and the steps are the workflows' own.
  const file = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  assert.match(file(ONE), /name: one app \$\{\{ matrix\.group \}\}/);
  assert.match(file(ONE), /name: one studio \$\{\{ matrix\.part \}\}/);
  assert.match(file(ONE), /\n {2}plan:\n/);
  assert.match(file(CI), /name: full-apps \$\{\{ matrix\.group \}\}/);
  assert.match(file(CI), /name: full-studio \$\{\{ matrix\.part \}\}/);
  assert.match(file(CI), /\n {2}full-plan:\n/);
  // What those jobs run is the walk.
  for (const path of [ONE, CI]) {
    assert.match(file(path), /run: node scripts\/test-apps-parallel\.mjs ["$]/);
    assert.match(file(path), /- run: \$\{\{ matrix\.run \}\}/);
  }
  const { scripts } = JSON.parse(file("package.json"));
  for (const [entry, walk] of Object.entries(WALKS)) {
    if (walk === APP) continue;
    const { run } = one(walk, []).studio.include[0];
    const command = run.replace(/^pnpm (\S+)$/, (_, name) => scripts[name]);
    assert.equal(command.replace(/^([A-Z_]+=\S+ )+/, ""), `node ${entry}`);
  }
});

test("a file two walks share is satisfied by either, from either workflow", () => {
  assert.equal(verdict([run(1)], { 1: [job("one studio look", "success")] }), "pass");
  assert.equal(
    verdict([run(1, { path: CI })], { 1: [job("full-studio walk", "success")] }),
    "pass",
  );
  // The full check failed elsewhere: its walk passed all the same.
  assert.equal(
    verdict([run(1, { path: CI, conclusion: "failure" })], {
      1: [job("full-apps crm", "failure"), job("full-studio walk", "success")],
    }),
    "pass",
  );
  assert.equal(
    verdict([run(1, { path: ".github/workflows/x.yml" })], {
      1: [job("one studio walk", "success")],
    }),
    "refuse",
  );
});

test("a walk that failed after it passed with the same content is red until it passes again", () => {
  const jobs = {
    1: [job("one studio walk", "success", 1)],
    2: [job("one studio walk", "failure", 2)],
    3: [job("one studio walk", "success", 3)],
    4: [job("one studio walk", "cancelled", 4)],
  };
  // GitHub lists the newest first; the times decide, not the order.
  assert.equal(verdict([run(2), run(1)], jobs), "refuse");
  assert.equal(verdict([run(1), run(2)], jobs), "refuse");
  assert.equal(verdict([run(4), run(3), run(2), run(1)], jobs), "pass");
});

test("only a run that can still say is waited for", () => {
  const going = { status: "in_progress", conclusion: null };
  const plan = (conclusion) => job("plan", conclusion, 0, conclusion ? "completed" : "in_progress");
  assert.equal(verdict([run(1, going)], { 1: [] }), "wait");
  assert.equal(verdict([run(1, going)], { 1: [plan(null)] }), "wait");
  assert.equal(
    verdict([run(1, going)], { 1: [plan("success"), job("one studio walk", null, 0, "queued")] }),
    "wait",
  );
  assert.equal(
    verdict([run(1, going)], { 1: [plan("success"), job("one app crm", null, 0, "queued")] }),
    "refuse",
  );
  // Between the plan's end and its jobs' start neither is listed yet.
  const none = job(`one app $${"{{ matrix.group }}"}`, "skipped");
  assert.equal(verdict([run(1, going)], { 1: [plan("success"), none] }), "wait");
  assert.equal(verdict([run(1, going)], { 1: [plan("failure"), none] }), "refuse");
  // One that is going can fail after an earlier one passed.
  const both = { 1: [job("one studio walk", "success")], 2: [plan(null)] };
  assert.equal(verdict([run(2, going), run(1)], both), "wait");
  // CI's short run makes no walk: it is not waited for.
  const short = [job("units", null, 0, "in_progress"), job("full-plan", "skipped")];
  assert.equal(verdict([run(1, { ...going, path: CI })], { 1: short }), "refuse");
  assert.equal(verdict([run(1, { ...going, path: CI })], { 1: [] }), "wait");
  assert.equal(
    verdict([run(1, { ...going, path: CI })], { 1: [job("full-studio walk", null, 0, "queued")] }),
    "wait",
  );
  // The apps' jobs can be listed before Studio's.
  const apps = [job("full-plan", "success"), job("full-apps crm", null, 0, "queued")];
  assert.equal(verdict([run(1, { ...going, path: CI })], { 1: apps }), "wait");
  assert.equal(verdict([run(1, { path: CI })], { 1: apps }), "refuse");
  // Of a file both use, one's failure leaves the other to be waited for.
  const shared = [{ ...missing[0], walks: [APP, "studio:walk"] }];
  const half = [job("full-plan", "success"), job("full-apps crm", "failure")];
  const at = (more) =>
    walksPassed(
      shared,
      [run(1, { path: CI, ...more })],
      () => half,
      () => "b2",
      () => shared[0].walks,
    ).verdict;
  assert.equal(at(going), "wait");
  assert.equal(at({}), "refuse");
  // A run at another content says nothing, going or not.
  assert.equal(verdict([run(1, { ...going, head_sha: "old" })], { 1: [] }), "refuse");
});

test("a run whose commit cannot be had is no pass, and is named", () => {
  const { verdict, why } = walksPassed(
    missing,
    [run(7)],
    () => [job("one studio walk", "success")],
    () => null,
    both,
  );
  assert.equal(verdict, "refuse");
  assert.match(why, /the commit run 7 tested is gone/);
  // It can hide a failure with this content that is newer than a pass.
  const jobs = {
    1: [job("one studio walk", "success", 1)],
    7: [job("one studio walk", "failure", 2)],
  };
  const said = (minute) => {
    jobs[1][0].completed_at = `2026-12-22T09:0${minute}:00Z`;
    return walksPassed(
      missing,
      [run(7, { head_sha: "gone" }), run(1)],
      (id) => jobs[id],
      (commit) => (commit === "gone" ? null : blobAt(commit)),
      both,
    ).verdict;
  };
  assert.equal(said(1), "refuse");
  assert.equal(said(3), "pass");
});

test("a pass noted here counts until a run asked for by name fails after it", () => {
  const here = [{ ...missing[0], ran: "Look", at: "2026-12-22T09:05:00.000Z" }];
  const judged = (runs, jobs) =>
    walksPassed(
      here,
      runs,
      (id) => jobs[id],
      (commit) => blobAt(commit),
      both,
    );
  assert.match(judged([], {}).why, /scripts\/x\.mjs passed here \(Look\)/);
  assert.equal(judged([], {}).verdict, "pass");
  assert.equal(judged([run(1)], { 1: [job("one studio look", "failure", 4)] }).verdict, "pass");
  assert.equal(judged([run(1)], { 1: [job("one studio look", "failure", 6)] }).verdict, "refuse");
});

test("a run says nothing of a file its walk did not import at that commit yet", () => {
  const parts = (at) =>
    walksPassed(
      missing,
      [run(1)],
      () => [job("one studio look", "success")],
      () => "b2",
      () => at,
    ).verdict;
  assert.equal(parts([]), "refuse");
  assert.equal(parts(["studio:walk"]), "refuse");
  assert.equal(parts(["studio:look"]), "pass");
  const now = walksAt("HEAD");
  for (const [entry, walk] of Object.entries(WALKS)) assert.ok(now.get(entry).includes(walk));
  assert.equal(now.get("package.json"), undefined);
});

test("a change of the pair apps needs each of them on the head: no other app's run counts (T6084)", () => {
  const changed = [
    {
      file: "scripts/x.mjs",
      blob: "b2",
      walks: [APP],
      ran: "booking",
      pairs: ["pair-a", "pair-b"],
    },
  ];
  const judged = (runs, jobs, files = changed) =>
    walksPassed(
      files,
      runs,
      (id) => jobs[id],
      () => "b2",
      () => [APP],
      "new",
    );
  const said = (...args) => judged(...args).verdict;
  // Neither a run of another app nor a note from here, whatever it names.
  const booking = judged([run(1)], { 1: [job("one app booking", "success")] });
  assert.equal(booking.verdict, "refuse");
  assert.match(booking.why, /pair-a: no run of it has passed on this head/);
  assert.match(booking.why, /scripts\/ci-one\.sh pair-b/);
  assert.equal(said([], {}, [{ ...changed[0], ran: "pair-a pair-b" }]), "refuse");
  const a = job("one app pair-a", "success", 1);
  const b = job("one app pair-b", "success", 1);
  assert.equal(said([run(1)], { 1: [a] }), "refuse");
  assert.equal(said([run(1), run(2)], { 1: [a], 2: [b] }), "pass");
  const full = [job("full-apps pair-a", "success"), job("full-apps pair-b", "success")];
  assert.equal(said([run(1, { path: CI })], { 1: full }), "pass");
  // The same file at an earlier head is not this head.
  assert.equal(said([run(1), run(2, { head_sha: "old" })], { 1: [a], 2: [b] }), "refuse");
  // One asked for by name that failed later is red, until it passes again.
  const red = { 1: [a], 2: [b], 3: [job("one app pair-b", "failure", 2)] };
  assert.equal(said([run(1), run(2), run(3)], red), "refuse");
  red[4] = [job("one app pair-b", "success", 3)];
  assert.equal(said([run(1), run(2), run(3), run(4)], red), "pass");
  // One that is going is waited for.
  const going = run(2, { status: "in_progress", conclusion: null });
  const queued = [job("plan", "success"), job("one app pair-b", null, 0, "queued")];
  assert.equal(said([run(1), going], { 1: [a], 2: queued }), "wait");
});

test("a pair app is one of the selections scripts/ci-one.sh can ask for (T6084)", () => {
  for (const name of variants) {
    assert.deepEqual(one(name, []), { apps: { include: [{ group: name }] }, studio: null });
    assert.equal(walkOf(`one app ${name}`), APP);
  }
  assert.equal(one("pair-nope", []), null);
});
