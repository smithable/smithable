import { expect, test } from "vitest";
import { applyOperation, applyOperations } from "./apply.js";
import type { PluginEffect, PluginFollowed, SpecPlugin } from "./plugin.js";
import { resolvePlugin } from "./plugin-load.js";
import { validateSpec } from "./spec.js";

/** The design's example: the section names a model of the spec and one of its fields. */
const spec = `smithable: 0.1
app: { name: Shop }
models:
  Customer:
    fields: { name: string!, tier: gold | silver, visits: int }
  Visit:
    fields: { customer: Customer!, note: string }
actions:
  greet: { on: Customer, set: { name: Someone } }
queries:
  regulars: { custom: true, returns: "Customer[]" }
pages:
  home:
    landing:
      hero:
      features:
  customers: { crud: Customer, search: [name], filters: [tier] }
navigation: [home, customers]
# Points for those who come back.
loyalty:
  model: Customer # who earns points
  level: tier     # the field that says how fast
`;

type Loyalty = { model: string; level?: string };

/** Keeps `model` and `level` in step, and refuses to lose the field. */
const inStep = (value: unknown, effect: PluginEffect): PluginFollowed => {
  const v = value as Loyalty;
  if (effect.kind === "rename-model" && effect.from === v.model)
    return { value: { ...v, model: effect.to } };
  if (effect.kind === "rename-field" && effect.model === v.model && effect.from === v.level)
    return { value: { ...v, level: effect.to } };
  if (effect.kind === "remove-field" && effect.model === v.model && effect.field === v.level)
    return {
      refusal: `Loyalty reads ${v.model}.${v.level} to say how fast points are earned; choose another field for it first.`,
    };
  return undefined;
};

const loyalty = (adds: Partial<SpecPlugin> = {}): SpecPlugin =>
  resolvePlugin({
    for: 2,
    key: "loyalty",
    description: "Points for customers.",
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["model"],
      properties: { model: { type: "string" }, level: { type: "string" } },
    },
    expand: (value: unknown) => ({
      models: {
        Point: { fields: { customer: `${(value as Loyalty).model}!`, amount: "int!" } },
      },
    }),
    follow: inStep,
    ...adds,
  });

const change = (
  plugins: SpecPlugin | SpecPlugin[],
  op: string,
  args: Record<string, unknown>,
  text = spec,
) => applyOperation({ spec: text, plugins: [plugins].flat() }, op, args);

/** The new spec, of a change that must go through. */
const written = (result: ReturnType<typeof change>): string => {
  if (!result.ok) throw new Error(`${result.message} ${JSON.stringify(result.diagnostics)}`);
  return result.files.spec;
};

const toMember = { from: "Customer", to: "Member" };
const toLevel = { model: "Customer", from: "tier", to: "level" };

/** A plugin that answers nothing, and the effects it was told. */
const listener = () => {
  const told: PluginEffect[] = [];
  const follow = (_: unknown, effect: PluginEffect) => {
    told.push(effect);
    return undefined;
  };
  return { told, plugin: loyalty({ expand: () => ({}), follow }) };
};

test("a model renamed: the section follows in its place, its comments kept", () => {
  const plugin = loyalty();
  const text = written(change(plugin, "renameModel", toMember));
  expect(text).toBe(spec.replaceAll("Customer", "Member"));
  expect(text).toContain("  model: Member # who earns points\n");
  const { ir } = validateSpec({ path: "smithable.yml", text }, { plugins: [plugin] });
  const point = ir?.models.find((m) => m.name === "Point");
  expect(point?.fields.find((f) => f.name === "customer")?.type).toMatchObject({ model: "Member" });
});

test("a field renamed: the section follows in its place, its comments kept", () => {
  const text = written(change(loyalty(), "renameField", toLevel));
  expect(text).toContain("  level: level     # the field that says how fast\n");
  expect(text.slice(text.indexOf("# Points"))).toBe(
    spec.slice(spec.indexOf("# Points")).replace("level: tier", "level: level"),
  );
});

test("a field removed that the section needs is refused with the plugin's words", () => {
  expect(change(loyalty(), "removeField", { model: "Customer", field: "tier" })).toEqual({
    ok: false,
    message:
      "Loyalty reads Customer.tier to say how fast points are earned; choose another field for it first.",
    diagnostics: [],
  });
  // Another field is no concern of the section's.
  const text = written(change(loyalty(), "removeField", { model: "Customer", field: "visits" }));
  expect(text).toContain(spec.slice(spec.indexOf("# Points")));
});

test("a plugin that names its model after another is refused: the old table would go", () => {
  const named = loyalty({
    expand: (value) => {
      const { model } = value as Loyalty;
      return { models: { [`${model}Point`]: { fields: { customer: `${model}!` } } } };
    },
  });
  expect(change(named, "renameModel", toMember)).toEqual({
    ok: false,
    message:
      "renameModel would change what the loyalty plugin stores: CustomerPoint would be gone, MemberPoint would be new. In the plugin, give what it stores a name and a type that do not depend on the section's value.",
    diagnostics: [],
  });
  // The field's name is in no name of the plugin's, so it follows.
  expect(written(change(named, "renameField", toLevel))).toContain("level: level ");
});

test("a field patched in by a name made from the value is refused, one with its own name passes", () => {
  const patched = (field: (value: Loyalty) => string) =>
    loyalty({
      expand: () => ({}),
      patch: (value) => {
        const v = value as Loyalty;
        return [{ add: "field", model: v.model, field: field(v), type: "int" }];
      },
    });
  const fixed = patched(() => "points");
  expect(written(change(fixed, "renameModel", toMember))).toContain("model: Member #");
  expect(written(change(fixed, "renameField", toLevel))).toContain("level: level ");
  const result = change(
    patched((v) => `${v.level}Points`),
    "renameField",
    toLevel,
  );
  expect(result).toMatchObject({
    ok: false,
    message: expect.stringContaining(
      "Customer.tierPoints would be gone, Customer.levelPoints would be new",
    ),
  });
});

test("a follow that throws, or answers with something else, refuses the operation", () => {
  const failing = loyalty({
    follow: () => {
      throw new Error("no such level");
    },
  });
  expect(change(failing, "renameModel", toMember)).toEqual({
    ok: false,
    message: "The loyalty plugin failed: Error: no such level",
    diagnostics: [],
  });
  const loop: Record<string, unknown> = {};
  loop.loop = loop;
  for (const answer of [{}, { note: "done" }, Promise.resolve(), { value: loop }, "Member", 1]) {
    const result = change(loyalty({ follow: () => answer as never }), "renameModel", toMember);
    expect(result).toMatchObject({
      ok: false,
      message: expect.stringMatching(/^The loyalty plugin failed: /),
    });
  }
});

test("a new value is held to the plugin's own schema", () => {
  const wrong = loyalty({ follow: () => ({ value: { model: "Member", colour: "red" } }) });
  const result = change(wrong, "renameModel", toMember);
  expect(result).toMatchObject({
    ok: false,
    message: "renameModel would make smithable.yml invalid.",
  });
  if (!result.ok) expect(result.diagnostics[0]?.message).toContain('Unknown key "colour"');
});

test("a key a follow sets to undefined is left out, and its note is in the confirmation", () => {
  const letsGo = loyalty({
    follow: (value, effect) =>
      effect.kind === "remove-field"
        ? {
            value: { ...(value as Loyalty), level: undefined },
            note: "everyone earns points equally fast",
          }
        : undefined,
  });
  const result = change(letsGo, "removeField", { model: "Customer", field: "tier" });
  expect(written(result).endsWith("loyalty:\n  model: Customer # who earns points\n")).toBe(true);
  expect(result).toMatchObject({
    description: expect.stringMatching(/; everyone earns points equally fast$/),
  });
});

test("the value is a copy: what a follow does to it without answering changes nothing", () => {
  const careless = loyalty({
    expand: () => ({}),
    follow: (value) => {
      (value as Loyalty).model = "Nobody";
      return undefined;
    },
  });
  const text = written(change(careless, "renameModel", { from: "Visit", to: "Stay" }));
  expect(text).toBe(spec.replace("  Visit:", "  Stay:"));
});

test("each kind of effect reaches a plugin, with only what the interface says", () => {
  const cases: [string, Record<string, unknown>, PluginEffect][] = [
    ["renameModel", toMember, { kind: "rename-model", ...toMember }],
    ["renameField", toLevel, { kind: "rename-field", ...toLevel }],
    [
      "removeField",
      { model: "Customer", field: "tier" },
      { kind: "remove-field", model: "Customer", field: "tier" },
    ],
    [
      "renamePage",
      { from: "customers", to: "people" },
      { kind: "rename-page", from: "customers", to: "people" },
    ],
    ["removePage", { page: "customers" }, { kind: "remove-page", page: "customers" }],
    [
      "removeSection",
      { page: "home", section: "features" },
      { kind: "remove-section", page: "home", section: "features" },
    ],
    [
      "renameAction",
      { from: "greet", to: "hail" },
      { kind: "rename-action", from: "greet", to: "hail" },
    ],
    ["removeAction", { action: "greet" }, { kind: "remove-action", action: "greet" }],
    [
      "renameQuery",
      { from: "regulars", to: "often" },
      { kind: "rename-query", from: "regulars", to: "often" },
    ],
    ["removeQuery", { query: "regulars" }, { kind: "remove-query", query: "regulars" }],
  ];
  for (const [op, args, effect] of cases) {
    const { told, plugin } = listener();
    written(change(plugin, op, args));
    expect(told, op).toEqual([effect]);
  }
});

test("a plugin whose section is not in the spec is not asked", () => {
  const { told, plugin } = listener();
  written(change(plugin, "renameModel", toMember, spec.slice(0, spec.indexOf("# Points"))));
  expect(told).toEqual([]);
});

test("in a batch each step sees the section as the one before left it", () => {
  const result = applyOperations({ spec, plugins: [loyalty()] }, [
    { op: "renameModel", args: toMember },
    { op: "renameField", args: { ...toLevel, model: "Member" } },
  ]);
  expect(written(result)).toContain(
    "loyalty:\n  model: Member # who earns points\n  level: level     # the field that says how fast\n",
  );
});

test("every plugin follows, each in its own section", () => {
  const bonus = loyalty({ key: "bonus", expand: () => ({}) });
  const text = written(
    change([loyalty(), bonus], "renameModel", toMember, `${spec}bonus: { model: Customer }\n`),
  );
  expect(text).toContain("  model: Member # who earns points\n");
  expect(text).toContain("bonus: { model: Member }\n");
});

test("an edited spec's removed field is told with the section as the edit left it", () => {
  const removed = spec.replace(", tier: gold | silver", "").replace(", filters: [tier]", "");
  expect(change(loyalty(), "editSpec", { text: removed })).toMatchObject({
    ok: false,
    message: expect.stringContaining("Loyalty reads Customer.tier"),
  });
  const mended = removed.replace("level: tier ", "level: visits ");
  expect(written(change(loyalty(), "editSpec", { text: mended }))).toBe(mended);
});

test("a plugin made for version 1 behaves as before", () => {
  const old = loyalty({ for: 1, follow: undefined });
  expect(change(old, "renameModel", toMember)).toMatchObject({
    ok: false,
    message: "renameModel would make smithable.yml invalid.",
  });
  expect(written(change(old, "renameField", toLevel))).toContain("  level: tier ");
});

test("a follow on a plugin made for version 1, or for none, is refused when it is loaded", () => {
  for (const version of [1, undefined])
    expect(() => loyalty({ for: version })).toThrow("The loyalty plugin: `follow` needs `for: 2`.");
});
