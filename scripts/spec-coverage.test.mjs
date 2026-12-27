import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  excluded,
  expectedFeatures,
  features,
  forbidden,
  fixture as pairSpec,
  variants,
  witnesses,
} from "./feature-pairs.mjs";
import {
  checkInventory,
  contains,
  entries,
  evidence,
  recorder,
  recordRun,
  verified,
} from "./spec-coverage.mjs";

test("keys and listed values use the file and path, ignoring repeated alternatives and version spellings", () => {
  const versions = { enum: ["0.1", 0.1] };
  const schema = {
    properties: {
      version: versions,
      pages: {
        additionalProperties: {
          properties: {
            cells: { items: { anyOf: [{ enum: [2, false] }, { const: 2 }] } },
          },
        },
      },
    },
    dependencies: { kept: { properties: { generated: { const: true } } } },
    allOf: [
      { properties: { version: versions } },
      { not: { properties: { excluded: { const: true } } } },
    ],
  };
  assert.deepEqual(
    entries({ "a.yml": schema, "b.yml": { properties: { version: versions } } }),
    new Set([
      "a.yml.generated",
      "a.yml.generated=true",
      "a.yml.version",
      "a.yml.version=0.1",
      "a.yml.pages",
      "a.yml.pages.*.cells",
      "a.yml.pages.*.cells[]=2",
      "a.yml.pages.*.cells[]=false",
      "b.yml.version",
      "b.yml.version=0.1",
    ]),
  );
});

test("a section with a reserved name counts once, and the page's own fields still count", () => {
  const section = { properties: { image: { type: "string" } } };
  const page = {
    additionalProperties: section,
    properties: {
      custom: { oneOf: [{ type: "string" }, structuredClone(section)] },
      document: { properties: { ...section.properties, print: { type: "string" } } },
    },
  };
  const all = entries({
    "smithable.content.yml": { properties: { pages: { additionalProperties: page } } },
  });
  assert.deepEqual(
    [...all].sort(),
    [
      "pages",
      "pages.*.*.image",
      "pages.*.custom",
      "pages.*.document",
      "pages.*.document.print",
    ].map((k) => `smithable.content.yml.${k}`),
  );
});

test("lint rejects a new key and a new choice even under a parent with a task", () => {
  const tested = new Map([["app.yml.look", "test"]]);
  const pending = "T123 app.yml.look= blue|green";
  const schema = { properties: { look: { enum: ["blue", "green"] } } };
  const lint = () => checkInventory(entries({ "app.yml": schema }), tested, pending);
  lint();
  schema.properties.invented = {};
  assert.throws(lint, /app\.yml\.invented/);
  delete schema.properties.invented;
  schema.properties.look.enum.push("red");
  assert.throws(lint, /app\.yml\.look=red/);
});

test("stale entries, missing tasks and overlapping lists fail lint", () => {
  const all = new Set(["app.yml.a"]);
  assert.throws(() => checkInventory(all, new Map(), "app.yml. a"), /Expected task/);
  assert.throws(() => checkInventory(all, new Map(), "T1 app.yml. old"), /Unknown/);
  assert.throws(
    () => checkInventory(all, new Map([["app.yml.a", 1]]), "T1 app.yml. a"),
    /duplicate/,
  );
});

const links = [["app", "flow", "days", ["app.yml.pages.*.days[]=seven"]]];
const call = 'if (example === "app") await flow();';
const check = 'if (specFailed("days", actual !== 7)) throw new Error("wrong days");';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "spec-check-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "app.yml"), "pages: { schedule: { days: [seven] } }\n");
  return dir;
}

test("lint needs a unique marked predicate and a direct call for that app", () => {
  const flow = `async function flow() { ${check} }`;
  assert.match(evidence(flow + call, links).get("app.yml.pages.*.days[]=seven")[2], /actual !== 7/);
  for (const source of [
    flow,
    call,
    flow + call.replace("app", "other"),
    flow + call.replace(") await", " && deep) await"),
    flow.replace("actual !== 7", "false") + call,
    flow.replace(check, check + check) + call,
    flow.replace(check, 'if (false) throw new Error("days");') + call,
    flow.replace(check, 'if (actual !== 7) throw new Error("days");') + call,
  ])
    assert.throws(() => evidence(source, links), /Missing/);
});

test("unreached checks and swallowed failures cannot earn credit", (t) => {
  const dir = fixture(t);
  for (const body of [
    (run) => {
      if (links.length === 0) run.specFailed("days", false);
    },
    (run) => {
      if (dir === "other") run.specFailed("days", false);
    },
    (run) => {
      const never = () => run.specFailed("days", false);
      return never;
    },
    (run) => {
      try {
        if (run.specFailed("days", true)) throw new Error("days");
      } catch {
        /* swallowed */
      }
    },
    (run) => {
      run.specFailed("days", true);
      run.specFailed("days", false);
    },
  ]) {
    const run = recorder("app", dir, links);
    body(run);
    assert.throws(() => run.finish(), /not passed/);
  }
  const other = recorder("other", dir, links);
  assert.throws(() => other.specFailed("days", false), /Unexpected/);
});

test("a flow that returns before its check contributes nothing", (t) => {
  const run = recorder("app", fixture(t), links);
  function flow(stop) {
    if (stop) return;
    run.specFailed("days", false);
  }
  flow(true);
  assert.throws(() => run.finish(), /not passed/);
});

test("look at the files during the check, including temporary choices and nested lists", (t) => {
  const dir = fixture(t);
  const run = recorder("app", dir, links);
  assert.equal(run.specFailed("days", false), false);
  assert.deepEqual(run.finish(), ["days"]);
  writeFileSync(join(dir, "app.yml"), "pages: { schedule: { days: [one] } }\n");
  assert.throws(() => run.specFailed("days", false), /lacks/);
  assert.throws(() => run.finish(), /not passed/);
  assert.ok(contains({ read: [{ Post: { where: {} } }] }, "read[].*.where"));
  assert.ok(!contains({ read: ["Post"] }, "read[].*.where"));
  assert.ok(!contains({ read: { Post: { where: {} } } }, "read[].*.where"));
  assert.ok(contains({ flag: false }, "flag=false"));
});

test("the report needs every linked check from one run and rejects stale or partial results", (t) => {
  const dir = fixture(t);
  const both = [...links, ["other", "flow", "colour", ["app.yml.colour"]]];
  const one = (app, ids, run = "run1") => recordRun(dir, run, new Map([[app, ids]]));
  one("app", ["days"]);
  assert.throws(() => verified(dir, both, ["app", "other"]), /ENOENT/);
  one("other", ["colour"], "run2");
  assert.throws(() => verified(dir, both, ["app", "other"]), /stale/);
  one("other", []);
  assert.throws(() => verified(dir, both, ["app", "other"]), /Incomplete/);
  one("other", ["colour"]);
  const result = verified(dir, both, ["app", "other"]);
  assert.equal(result.paths.size, 2);
  assert.equal(result.run, "run1");
  assert.equal(result.commit, process.env.GITHUB_SHA ?? "local");
  recordRun(dir, "run1", new Map([["other", ["colour"]]]), "another-commit");
  assert.throws(() => verified(dir, both, ["app", "other"]), /stale/);
  one("other", ["colour"]);
  writeFileSync(
    join(dir, "app.json"),
    JSON.stringify({
      run: "run1",
      commit: result.commit,
      version: "old",
      app: "app",
      ids: ["days"],
    }),
  );
  assert.throws(() => verified(dir, both, ["app", "other"]), /stale/);
});

test("every top-level, model, page and action key is paired or explicitly excluded", () => {
  const file = new URL("../packages/core/schema/smithable.schema.json", import.meta.url);
  const keys = [...entries({ spec: JSON.parse(readFileSync(file, "utf8")) })]
    .map((path) => path.slice("spec.".length))
    .filter((path) => /^(?:(?:models|actions|pages)\.\*\.)?[^.=]+$/.test(path));
  assert.deepEqual([...features, ...Object.keys(excluded)].sort(), keys.sort());
  for (const reason of Object.values(excluded)) assert.ok(reason.trim());
});

test("the three combination specs repeat and contain each feature they claim", (t) => {
  assert.deepEqual(forbidden, []);
  assert.equal(new Set(features).size, 43);
  assert.equal(new Set(variants.map(pairSpec)).size, 3);
  for (const app of variants) {
    const dir = fixture(t);
    const text = pairSpec(app);
    assert.equal(pairSpec(app), text);
    writeFileSync(join(dir, "smithable.yml"), text);
    const keys = expectedFeatures(app);
    const run = recorder(
      app,
      dir,
      keys.map((key) => [app, "pairFlow", key, [`smithable.yml.${key}`]]),
    );
    for (const key of keys) assert.equal(run.specFailed(key, false), false);
    assert.deepEqual(run.finish(), keys);
  }
});

test("a pair needs both checks in one app in the same complete run", (t) => {
  const dir = fixture(t);
  const rows = variants.map((app) => [app, expectedFeatures(app)]);
  assert.throws(() => witnesses(rows.slice(1)), /merge.*split/);
  recordRun(dir, "one", rows);
  const result = verified(dir, [], variants);
  assert.equal(result.met.size, (43 * 42) / 2);
  assert.equal(result.met.get("actions.*.merge + actions.*.split"), "pair-merge-split");
  assert.equal(result.checked.size, 21);
  assert.equal(result.checked.has("actions.*.merge + actions.*.split"), false);
  assert.equal(result.checked.get("models.*.capacity + navigation"), variants[0]);
  assert.equal(result.paths.size, 0);
  recordRun(dir, "two", [rows[1]]);
  assert.throws(() => verified(dir, [], variants), /stale/);
  recordRun(dir, "one", [[rows[1][0], rows[1][1].slice(1)]]);
  assert.throws(() => verified(dir, [], variants), /Incomplete/);
});
