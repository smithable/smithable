import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { browserTests, groups, leftOut, matrices, one } from "./full-groups.mjs";

test("every example is in exactly one group, the slowest alone", () => {
  const examples = readdirSync(new URL("../examples/", import.meta.url), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name);
  const g = groups(examples);
  assert.deepEqual(g.flatMap((x) => x.split(" ")).toSorted(), examples.toSorted());
  assert.ok(g.includes("crm") && g.includes("booking") && g.includes("ultra"));
  assert.ok(g.every((x) => x.split(" ").length <= 3));
});

test("a new example lands in a group without any change to the list", () => {
  const g = groups(["crm", "booking", "a", "b", "c", "d", "new-one"]);
  assert.deepEqual(g, ["crm", "booking", "a b c", "d new-one"]);
});

test("a missing slowest example is not invented", () => {
  assert.deepEqual(groups(["a"]), ["a"]);
});

test("main's full check: every app and every Studio part asked for", () => {
  const m = matrices("apps=all studio=yes visual=yes why=x", ["crm", "a", "b"], {
    selection: true,
    burst: true,
  });
  assert.deepEqual(m.apps, {
    include: [
      { group: "crm" },
      { group: "a b" },
      { group: "pair-merge-split" },
      { group: "pair-merge-copy" },
      { group: "pair-split-copy" },
    ],
  });
  assert.deepEqual(
    m.studio.include.map((p) => p.part),
    ["walk", "release-review", "look", "visual", "selection", "burst"],
  );
});

test("every browser test in scripts/ is run by a part or says why not (T3421)", () => {
  const files = readdirSync(new URL(".", import.meta.url)).filter((f) =>
    f.endsWith("-browser.test.mjs"),
  );
  const { studio } = matrices("apps=none studio=yes visual=no why=x", [], { browser: true });
  const run = studio.include.find((p) => p.part === "browser-tests").run;
  assert.ok(browserTests.length > 0);
  for (const f of leftOut)
    assert.match(readFileSync(new URL(f, import.meta.url), "utf8"), /Not in main.s daily check/);
  for (const f of files.filter(
    (f) => f !== "release-review-browser.test.mjs" && !leftOut.includes(f),
  ))
    assert.ok(browserTests.includes(f) && run.includes(`scripts/${f}`), f);
  assert.ok(studio.include.some((p) => p.part === "release-review"));
  assert.ok(studio.include.some((p) => p.part === "first-look"));
});

test("a pull request's plan: only the named apps that exist, Studio only when planned", () => {
  const m = matrices("apps=crm gone status studio=no visual=no why=row 6", [
    "crm",
    "status",
    "kiosk",
  ]);
  assert.deepEqual(m.apps, { include: [{ group: "crm" }, { group: "status" }] });
  assert.equal(m.studio, null);
});

test("nothing planned gives no job, not an empty matrix", () => {
  const m = matrices("apps=none studio=yes visual=no why=only Studio", ["crm"], { lockage: true });
  assert.equal(m.apps, null);
  assert.deepEqual(
    m.studio.include.map((p) => p.part),
    ["walk", "release-review", "look", "lockage"],
  );
});

test("a malformed plan line fails rather than planning nothing", () => {
  assert.throws(() => matrices("garbage", ["crm"]));
});

test("one app or one Studio step alone, and nothing else (T2450)", () => {
  const examples = ["crm", "booking", "barbers", "a$(id)", "Big App"];
  assert.deepEqual(one("barbers", examples), {
    apps: { include: [{ group: "barbers" }] },
    studio: null,
  });
  assert.deepEqual(one("studio:walk", examples), {
    apps: null,
    studio: { include: [{ part: "walk", run: "pnpm test:studio" }] },
  });
  for (const bad of [
    "",
    "nope",
    "crm booking",
    "studio:",
    "studio:toString",
    "studio:walk;x",
    "../crm",
  ])
    assert.equal(one(bad, examples), null, bad);
});

test("the full-ci sample includes each combination app once, a single app walk includes none", () => {
  const planned = matrices("apps=crm studio=no visual=no why=sample", ["crm"], { selection: true });
  assert.deepEqual(
    planned.apps.include.map((job) => job.group),
    ["crm", "pair-merge-split", "pair-merge-copy", "pair-split-copy"],
  );
  assert.deepEqual(one("crm", ["crm"]).apps.include, [{ group: "crm" }]);
});
