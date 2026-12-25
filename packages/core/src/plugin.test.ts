import { expect, test } from "vitest";
import { applyOperation, operationsFor } from "./apply.js";
import {
  checkJson,
  PLUGIN_INTERFACE,
  PLUGIN_INTERFACE_OLDEST,
  type PluginApi,
  type SpecPlugin,
} from "./plugin.js";
import { resolvePlugin, versionRefusal } from "./plugin-load.js";
import { validateSpec } from "./spec.js";

/** A newsletter section: who it is from, and its lists; it stands for a Subscriber model. */
const newsletter: SpecPlugin = {
  key: "newsletter",
  description: "A newsletter people sign up to, on one or more lists.",
  schema: {
    type: "object",
    required: ["from"],
    additionalProperties: false,
    properties: {
      from: { type: "string" },
      lists: { type: "array", items: { type: "string" } },
    },
  },
  expand: (value) => {
    const { lists = [] } = value as { lists?: string[] };
    // One list needs no choice; several are a choice of list.
    const list = lists.length > 1 ? { list: lists.join(" | ") } : {};
    return {
      models: { Subscriber: { fields: { email: "email! unique", ...list } } },
      pages: { subscribers: { crud: "Subscriber" } },
    };
  },
};

const spec = (newsletterYaml: string) => `smithable: 0.1
app: { name: Studio }
models:
  Class:
    fields: { name: string! }
pages:
  classes: { crud: Class }
${newsletterYaml}`;

test("an unknown section is an error that suggests teaching Smithable", () => {
  const { diagnostics } = validateSpec({
    path: "smithable.yml",
    text: spec("newsletter:\n  from: hi@example.com\n"),
  });
  expect(diagnostics[0]).toMatchObject({
    code: "unknown-key",
    message: `Smithable doesn't know "newsletter".`,
    line: 8,
  });
  expect(diagnostics[0]?.hint).toContain("smithable teach newsletter");
});

test("a plugin's section is checked against its schema and expands into ordinary spec", () => {
  const { ir, diagnostics } = validateSpec(
    {
      path: "smithable.yml",
      text: spec("newsletter:\n  from: hi@example.com\n  lists: [classes, offers]\n"),
    },
    { plugins: [newsletter] },
  );
  expect(diagnostics.filter((d) => d.severity !== "note")).toEqual([]);
  expect(ir?.models.map((m) => m.name)).toEqual(["Class", "Subscriber"]);
  expect(ir?.models[1]?.fields[1]?.type).toEqual({ kind: "choice", values: ["classes", "offers"] });
  expect(ir?.pages.map((p) => p.id)).toEqual(["classes", "subscribers"]);
  expect(ir?.extensions).toEqual({
    newsletter: { from: "hi@example.com", lists: ["classes", "offers"] },
  });

  const invalid = validateSpec(
    { path: "smithable.yml", text: spec("newsletter:\n  form: hi@example.com\n") },
    { plugins: [newsletter] },
  );
  expect(invalid.diagnostics.map((d) => [d.line, d.message])).toEqual([
    [9, `"newsletter" needs "from".`],
    [9, `Unknown key "form" in "newsletter".`],
  ]);
});

test("an expansion that clashes with the spec points at the plugin's section", () => {
  const { diagnostics } = validateSpec(
    {
      path: "smithable.yml",
      text: spec("  subscribers: { crud: Class }\nnewsletter:\n  from: hi@example.com\n"),
    },
    { plugins: [newsletter] },
  );
  expect(diagnostics.map((d) => d.code)).toContain("plugin-conflict");
});

test("operations work on a spec with a plugin section", () => {
  const text = spec("newsletter:\n  from: hi@example.com\n");
  const result = applyOperation({ spec: text, plugins: [newsletter] }, "addField", {
    model: "Class",
    field: "level",
    type: "string",
  });
  expect(result).toMatchObject({ ok: true });
  expect(
    applyOperation({ spec: text }, "addField", { model: "Class", field: "x", type: "string" }),
  ).toMatchObject({ ok: false });
});

test("the schema check covers patterns, minimum items and repeated items", () => {
  expect(
    checkJson(
      {
        type: "array",
        minItems: 1,
        uniqueItems: true,
        items: { type: "string", pattern: "^[a-z]+$" },
      },
      ["news", "news", "Offers"],
      "lists",
    ),
  ).toEqual([`"lists" has the same item twice.`, `"lists[2]" must match ^[a-z]+$.`]);
  expect(checkJson({ type: "array", minItems: 1 }, [], "lists")).toEqual([
    `"lists" needs at least 1 item.`,
  ]);
});

test("the schema check covers number bounds, most items and fewest entries (T1605)", () => {
  expect(checkJson({ type: "integer", minimum: 1, maximum: 365 }, 0, "days")).toEqual([
    `"days" must be at least 1.`,
  ]);
  expect(checkJson({ type: "integer", minimum: 1, maximum: 365 }, 400, "days")).toEqual([
    `"days" must be at most 365.`,
  ]);
  expect(checkJson({ type: "integer", minimum: 1, maximum: 365 }, 365, "days")).toEqual([]);
  expect(checkJson({ type: "array", maxItems: 2 }, [1, 2, 3], "items")).toEqual([
    `"items" takes at most 2 items.`,
  ]);
  expect(checkJson({ type: "object", minProperties: 1 }, {}, "fields")).toEqual([
    `"fields" needs at least 1 entry.`,
  ]);
});

const subscribeSpec = `smithable: 0.1
app: { name: Studio }
models:
  Customer:
    fields: { name: string! }
pages:
  home:
    landing:
      hero:
      footer:
  customers: { crud: Customer }
navigation: [home, customers]
newsletter:
  from: hi@example.com
`;

/** A plugin that also patches what the spec has, has an operation and a summary. */
const newsletterV2: SpecPlugin = {
  ...newsletter,
  patch: () => [
    { add: "field", model: "Customer", field: "subscribed", type: "bool" },
    { add: "section", page: "home", section: "subscribe", value: { records: "Customer" } },
    { add: "menu", page: "subscribers", position: 1 },
  ],
  operations: [
    {
      name: "addList",
      summary: "Add a newsletter list.",
      schema: {
        type: "object",
        required: ["list"],
        additionalProperties: false,
        properties: { list: { type: "string" } },
      },
      positional: ["list"],
      describe: ({ list }) => `Add the ${list} list`,
      destructive: () => false,
      apply({ spec }, { list }) {
        const lists = (
          spec.has(["newsletter", "lists"]) ? spec.get(["newsletter", "lists"]) : []
        ) as string[];
        if (spec.has(["newsletter", "lists"])) spec.set(["newsletter", "lists"], [...lists, list]);
        else spec.add(["newsletter"], "lists", [list]);
        return [];
      },
    },
    {
      name: "addField",
      summary: "clashes with a built-in",
      schema: { type: "object" },
      positional: [],
      describe: () => "",
      destructive: () => false,
      apply: () => [],
    },
  ],
  summarize: (value) => [`The newsletter is sent from ${(value as { from: string }).from}.`],
};

test("a plugin patches what the spec has: a field, a landing section, a menu entry", () => {
  const { ir, diagnostics } = validateSpec(
    { path: "smithable.yml", text: subscribeSpec },
    { plugins: [newsletterV2] },
  );
  expect(diagnostics).toEqual([]);
  expect(ir?.models[0]?.fields.map((f) => f.name)).toEqual(["name", "subscribed"]);
  const home = ir?.pages.find((p) => p.id === "home");
  expect(home?.pattern.kind === "landing" && home.pattern.sections.map((s) => s.name)).toEqual([
    "hero",
    "footer",
    "subscribe",
  ]);
  expect(ir?.navigation[0]?.pages).toEqual(["home", "subscribers", "customers"]);

  // A patch that clashes or misses its target is an error at the plugin's section.
  const clashing: SpecPlugin = {
    ...newsletter,
    patch: () => [
      { add: "field", model: "Customer", field: "name", type: "string" },
      { add: "section", page: "customers", section: "hero" },
    ],
  };
  const { diagnostics: problems } = validateSpec(
    { path: "smithable.yml", text: subscribeSpec },
    { plugins: [clashing] },
  );
  expect(problems.map((d) => d.message)).toEqual([
    "The newsletter plugin adds Customer.name, which smithable.yml already has.",
    "The newsletter plugin adds a section to the customers page, which is not a landing page in smithable.yml.",
  ]);
  expect(problems.every((d) => d.line === 13)).toBe(true);
});

test("a plugin's operations join the project's, prefixed when a name is taken", () => {
  const names = operationsFor([newsletterV2]).map((o) => o.name);
  expect(names).toContain("addList");
  expect(names).toContain("newsletter:addField");
  expect(names.filter((n) => n === "addField")).toHaveLength(1);
  const result = applyOperation({ spec: subscribeSpec, plugins: [newsletterV2] }, "addList", {
    list: "offers",
  });
  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.description).toBe("Add the offers list");
    expect(result.files.spec).toContain("lists: [offers]");
  }
  expect(applyOperation({ spec: subscribeSpec }, "addList", { list: "offers" }).ok).toBe(false);
});

test("a plugin module is the plugin, or a function of the plugin API returning it", () => {
  expect(resolvePlugin(newsletter).key).toBe("newsletter");
  const made = resolvePlugin((api: PluginApi) => ({
    ...newsletter,
    description: `uses ${api.kebab("didYouMean")}`,
  }));
  expect(made.description).toBe("uses did-you-mean");
  expect(() => resolvePlugin({ description: "no key" }, "x.mjs")).toThrow(
    "x.mjs must export default",
  );
  expect(() => resolvePlugin({ ...newsletter, operations: [{ name: "a" }] } as never)).toThrow(
    "needs a name, a schema and apply()",
  );
});

test("a plugin made for a version from the oldest to the current one is loaded", () => {
  for (let v = PLUGIN_INTERFACE_OLDEST; v <= PLUGIN_INTERFACE; v++)
    expect(resolvePlugin({ ...newsletter, for: v }).for).toBe(v);
  for (const version of [2, 3, 4]) expect(versionRefusal(version, "It", 4, 2)).toBeUndefined();
});

test("a plugin made for a newer version is refused, whatever else it has", () => {
  const next = PLUGIN_INTERFACE + 1;
  const refusal = `The newsletter plugin is made for version ${next} of the plugin interface; this Smithable has version ${PLUGIN_INTERFACE}. Update Smithable.`;
  expect(() => resolvePlugin({ ...newsletter, for: next }, "x.mjs")).toThrow(refusal);
  expect(() => resolvePlugin(() => ({ ...newsletter, for: next }), "x.mjs")).toThrow(refusal);
  // Its shape and its schema's keywords may be the newer version's: the version is what is wrong.
  expect(() => resolvePlugin({ key: "newsletter", for: next }, "x.mjs")).toThrow(refusal);
  expect(() => resolvePlugin({ for: next }, "x.mjs", "newsletter")).toThrow(refusal);
  expect(() =>
    resolvePlugin({ ...newsletter, for: next, schema: { minLength: 1 } }, "x.mjs"),
  ).toThrow(refusal);
});

test("a plugin made for a version before the oldest is refused, with where to read on", () => {
  const refusal = versionRefusal(1, "The loyalty plugin", 3, 2);
  expect(refusal).toContain(
    "The loyalty plugin is made for version 1 of the plugin interface; this Smithable runs version 2 and later.",
  );
  expect(refusal).toContain(
    "under Breaking in Smithable's changelog, in the entry for version 2 of the plugin interface",
  );
});

test("a plugin without a version is read as made for version 1", () => {
  expect(newsletter.for).toBeUndefined();
  expect(resolvePlugin(newsletter).key).toBe("newsletter");
  expect(versionRefusal(undefined, "It", 3, 1)).toBeUndefined();
  expect(versionRefusal(undefined, "It", 3, 2)).toBe(versionRefusal(1, "It", 3, 2));
});

test("a version that is not a whole number from 1 up is refused", () => {
  for (const version of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "1", null, true])
    expect(() => resolvePlugin({ ...newsletter, for: version }, "x.mjs")).toThrow(
      "The newsletter plugin has a `for` that is not a version of the plugin interface. It must be a whole number from 1 up",
    );
});

test("a plugin's function that throws is refused with the version this Smithable has", () => {
  const factory = (api: PluginApi) => (api as unknown as { gone(): SpecPlugin }).gone();
  expect(() => resolvePlugin(factory, "x.mjs")).toThrow(
    /^x\.mjs: the plugin's function failed: .*gone is not a function.*version 2 of the plugin interface/,
  );
});

test("a plugin's key is its folder's name, and not a section's or a companion file's", () => {
  expect(resolvePlugin(newsletter, "x.mjs", "newsletter").key).toBe("newsletter");
  expect(() => resolvePlugin(newsletter, "x.mjs", "news")).toThrow(
    'x.mjs: the plugin\'s key is "newsletter" but its folder is "news".',
  );
  for (const key of ["smithable", "models", "content", "auth"])
    expect(() => resolvePlugin({ ...newsletter, key }, "x.mjs", key)).toThrow(
      `x.mjs: "${key}" is built into Smithable.`,
    );
});

test("a schema keyword that is not checked is refused by name, however deep", () => {
  const withSchema = (schema: Record<string, unknown>) => () =>
    resolvePlugin({ ...newsletter, schema }, "x.mjs");
  expect(withSchema({ oneOf: [{ type: "string" }] })).toThrow(
    'x.mjs: the schema uses "oneOf", which Smithable does not check.',
  );
  expect(
    withSchema({ properties: { lists: { items: { type: "string", minLength: 1 } } } }),
  ).toThrow('the schema, at "lists", uses "minLength"');
  expect(withSchema({ additionalProperties: { const: 1 } })).toThrow('uses "const"');
  // A property may have any name, and annotations ask nothing of a value.
  expect(
    withSchema({
      title: "t",
      description: "d",
      properties: { oneOf: { type: "string", default: "a", examples: ["a"], "x-docs": "y" } },
    }),
  ).not.toThrow();
  const operation = {
    name: "addThing",
    apply: () => [],
    schema: { type: "object", properties: { thing: { type: "string", format: "email" } } },
  };
  expect(() => resolvePlugin({ ...newsletter, operations: [operation] } as never, "x.mjs")).toThrow(
    'the schema of operation addThing, at "thing", uses "format"',
  );
});

/** Points for customers: the section names a model of the spec, and one of its fields. */
const loyaltySpec = `smithable: 0.1
app: { name: Shop }
models:
  Customer:
    fields: { name: string!, tier: gold | silver, visits: int }
  Visit:
    fields: { customer: Customer!, note: string }
pages:
  home:
    landing:
      hero:
  customers: { crud: Customer, search: [name], filters: [tier] }
navigation: [home, customers]
loyalty:
  model: Customer # who earns points
  level: tier
`;
const LOYALTY_LINE = 14;

const loyalty = (adds: Pick<SpecPlugin, "expand" | "patch">, key = "loyalty"): SpecPlugin => ({
  key,
  description: "Points for customers.",
  schema: { type: "object" },
  ...adds,
});

const change = (
  plugin: SpecPlugin,
  op: string,
  args: Record<string, unknown>,
  spec = loyaltySpec,
) => applyOperation({ spec, plugins: [plugin] }, op, args);

/** Refused where the plugin's section is, since the spec it stands for no longer holds together. */
const refusedAtSection = (result: ReturnType<typeof change>, op: string, line = LOYALTY_LINE) => {
  expect(result).toMatchObject({
    ok: false,
    message: `${op} would make smithable.yml invalid.`,
  });
  if (result.ok) return [];
  expect(result.diagnostics.length).toBeGreaterThan(0);
  const errors = result.diagnostics.filter((d) => d.severity === "error");
  expect(errors.map((d) => d.line)).toEqual(errors.map(() => line));
  return errors.map((d) => d.code);
};

const points = loyalty({
  expand: () => ({
    models: { Point: { fields: { customer: "Customer!", amount: "int!" } } },
    pages: { points: { crud: "Point" } },
  }),
});

const promote = loyalty({
  expand: () => ({
    actions: { promote: { on: "Customer", when: { tier: "silver" }, set: { tier: "gold" } } },
  }),
});

test("a rename of what a plugin's expansion names is refused at the plugin's section", () => {
  const rename = { from: "Customer", to: "Member" };
  refusedAtSection(change(points, "renameModel", rename), "renameModel");
  const patched = loyalty({
    patch: () => [{ add: "field", model: "Customer", field: "points", type: "int" }],
  });
  refusedAtSection(change(patched, "renameModel", rename), "renameModel");
});

test("a built-in section neither edits nor refuses for an action a plugin added", () => {
  const field = { model: "Customer", from: "tier", to: "level" };
  refusedAtSection(change(promote, "renameField", field), "renameField");
  refusedAtSection(
    change(promote, "removeField", { model: "Customer", field: "tier" }),
    "removeField",
  );
  // The same action written by hand is followed, beside one of the plugin's.
  const own = `${loyaltySpec}actions:
  demote: { on: Customer, when: { tier: gold }, set: { tier: silver } }
`;
  const other = loyalty({
    expand: () => ({ actions: { rename: { on: "Customer", set: { name: "Someone" } } } }),
  });
  const result = change(other, "renameField", field, own);
  expect(result).toMatchObject({ ok: true });
  if (result.ok)
    expect(result.files.spec).toContain(
      "demote: { on: Customer, when: { level: gold }, set: { level: silver } }",
    );
});

test("a built-in section neither edits nor refuses for a page or a landing section a plugin added", () => {
  const field = { model: "Customer", from: "tier", to: "level" };
  const tiles = loyalty({
    expand: () => ({
      pages: { numbers: { dashboard: { gold: { count: "Customer", where: { tier: "gold" } } } } },
    }),
  });
  refusedAtSection(change(tiles, "renameField", field), "renameField");
  const section = loyalty({
    patch: () => [
      {
        add: "section",
        page: "home",
        section: "best",
        value: { records: "Customer", where: { tier: "gold" } },
      },
    ],
  });
  refusedAtSection(change(section, "renameField", field), "renameField");
  refusedAtSection(
    change(section, "removeField", { model: "Customer", field: "tier" }),
    "removeField",
  );
});

test("a built-in section neither edits nor refuses for the rules of a field a plugin added", () => {
  const patched = loyalty({
    patch: () => [
      {
        add: "field",
        model: "Customer",
        field: "reason",
        type: { type: "string", required: { tier: "gold" } },
      },
    ],
  });
  const field = { model: "Customer", from: "tier", to: "level" };
  refusedAtSection(change(patched, "renameField", field), "renameField");
  refusedAtSection(
    change(patched, "removeField", { model: "Customer", field: "tier" }),
    "removeField",
  );
});

test("what is written may name a field a plugin added, and still follows a rename", () => {
  const spec = loyaltySpec
    .replace(
      "note: string }\n",
      "note: string }\n    capacity: { per: slot, max: slot.places, where: { kind: table } }\n",
    )
    .replace("note: string", "note: string, kind: table | bar");
  const slots = loyalty({
    expand: () => ({ models: { Slot: { fields: { name: "string!", places: "int!" } } } }),
    patch: () => [{ add: "field", model: "Visit", field: "slot", type: "Slot!" }],
  });
  const result = change(slots, "renameField", { model: "Visit", from: "kind", to: "seat" }, spec);
  expect(result).toMatchObject({ ok: true });
  if (result.ok)
    expect(result.files.spec).toContain(
      "capacity: { per: slot, max: slot.places, where: { seat: table } }",
    );
});

test("a plugin whose key is a model's name keeps its key when the model is renamed", () => {
  const spec = loyaltySpec.replace("loyalty:", "Customer:");
  const same = loyalty({ expand: points.expand as never }, "Customer");
  const codes = refusedAtSection(
    change(same, "renameModel", { from: "Customer", to: "Member" }, spec),
    "renameModel",
  );
  // Its key renamed to Member would be a section nobody handles.
  expect(codes).not.toContain("unknown-key");
  expect(codes).not.toEqual([]);
});

test("a rename no plugin's part names goes through, the plugin's section untouched", () => {
  const result = change(points, "renameModel", { from: "Visit", to: "Stay" });
  expect(result).toMatchObject({ ok: true });
  if (result.ok) expect(result.files.spec).toBe(loyaltySpec.replace("  Visit:", "  Stay:"));
});

test("the validation says what the plugins added", () => {
  const read = (plugins: SpecPlugin[], text = subscribeSpec) =>
    [...validateSpec({ path: "smithable.yml", text }, { plugins }).added].sort();
  expect(read([newsletterV2])).toEqual([
    "models.Customer.subscribed",
    "models.Subscriber",
    "pages.home.subscribe",
    "pages.subscribers",
  ]);
  expect(read([newsletter], spec(""))).toEqual([]);
});
