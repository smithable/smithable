import assert from "node:assert/strict";
import test from "node:test";
import { checkInventory, entries, evidence } from "./spec-coverage.mjs";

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

test("a named flow needs both a call for its example and the actual failure check", () => {
  const flow =
    'async function exampleFlow() { if (await count() !== 7) throw new Error("wrong days"); }';
  const call = 'if (example === "booking") await exampleFlow();';
  const links = [["booking", "exampleFlow", "wrong days", ["app.yml.days"]]];
  assert.match(evidence(flow + call, links).get("app.yml.days")[2], /await count\(\) !== 7/);
  for (const source of [
    flow,
    flow + call.replace("booking", "other"),
    flow.replace("wrong days", "unused") + call,
    call,
  ])
    assert.throws(() => evidence(source, links), /Missing/);
});

test("template anchors keep the values in a failure and match the whole expression", () => {
  const source =
    'async function flow() { if (status !== 403) throw new Error(`got ${status}`); } if (example === "app") await flow();';
  const link = (message) => evidence(source, [["app", "flow", message, ["key"]]]);
  assert.match(link("got ${status}").get("key")[2], /status !== 403/);
  assert.throws(() => link("got ${other}"), /Missing/);
});
