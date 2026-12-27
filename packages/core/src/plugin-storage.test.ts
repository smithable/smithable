import { expect, test } from "vitest";
import type { Effect } from "./operation.js";
import type { Patch } from "./plugin.js";
import { type PluggedSpec, pluginStorageChanges } from "./plugin-storage.js";
import { validateSpec } from "./spec.js";

type Models = Record<string, { fields: Record<string, unknown> }>;
interface Adds {
  models?: Models;
  patches?: Extract<Patch, { add: "field" }>[];
}

/** The spec with these models of its own (YAML), read with one plugin that adds `adds`. */
function read(own: string, { models = {}, patches = [] }: Adds): PluggedSpec {
  const text = `smithable: 0.1
app: { name: Shop }
models:
${own}pages:
  home: { landing: { hero: } }
loyalty: {}
`;
  const plugin = {
    key: "loyalty",
    description: "Points for customers.",
    schema: { type: "object" as const },
    expand: () => ({ models }),
    patch: () => patches,
  };
  const { ir, diagnostics } = validateSpec({ path: "smithable.yml", text }, { plugins: [plugin] });
  if (!ir) throw new Error(JSON.stringify(diagnostics));
  const added = new Set([
    ...Object.keys(models).map((name) => `models.${name}`),
    ...patches.map((p) => `models.${p.model}.${p.field}`),
  ]);
  return { ir, added };
}

const customer = "  Customer: { fields: { name: string!, tier: gold | silver } }\n";
const member = customer.replace("Customer", "Member");
const renamed: Effect[] = [{ kind: "rename-model", from: "Customer", to: "Member" }];
const levelled: Effect[] = [
  { kind: "rename-field", model: "Customer", from: "tier", to: "level", storage: "value" },
];

const points = (target: string, name = "Point", more: Record<string, unknown> = {}): Adds => ({
  models: { [name]: { fields: { customer: `${target}!`, amount: "int!", ...more } } },
});
const patched = (model: string, field: string, type = "int"): Adds => ({
  patches: [{ add: "field", model, field, type }],
});

test("a renamed target passes when the plugin's model has a name of its own", () => {
  const before = read(customer, points("Customer"));
  expect(pluginStorageChanges(before, read(member, points("Member")), renamed)).toEqual([]);
  // Without the rename the reference holds another model's records.
  expect(pluginStorageChanges(before, read(member, points("Member")), [])).toEqual([
    { change: "changed", model: "Point", field: "customer" },
  ]);
});

test("a model named after the section's value is reported, once and without its fields", () => {
  expect(
    pluginStorageChanges(
      read(customer, points("Customer", "CustomerPoint")),
      read(member, points("Member", "MemberPoint")),
      renamed,
    ),
  ).toEqual([
    { change: "gone", model: "CustomerPoint" },
    { change: "new", model: "MemberPoint" },
  ]);
});

test("a field patched into a renamed model passes, and one named after the value is reported", () => {
  const before = read(customer, patched("Customer", "points"));
  expect(pluginStorageChanges(before, read(member, patched("Member", "points")), renamed)).toEqual(
    [],
  );
  const level = customer.replace("tier", "level");
  expect(
    pluginStorageChanges(
      read(customer, patched("Customer", "tierPoints")),
      read(level, patched("Customer", "levelPoints")),
      levelled,
    ),
  ).toEqual([
    { change: "gone", model: "Customer", field: "tierPoints" },
    { change: "new", model: "Customer", field: "levelPoints" },
  ]);
});

test("a dropped field is reported by its name from before, in a model and patched in", () => {
  expect(
    pluginStorageChanges(
      read(customer, points("Customer", "Point", { note: "string" })),
      read(customer, points("Customer")),
      [],
    ),
  ).toEqual([{ change: "gone", model: "Point", field: "note" }]);
  expect(
    pluginStorageChanges(read(customer, patched("Customer", "points")), read(member, {}), renamed),
  ).toEqual([{ change: "gone", model: "Customer", field: "points" }]);
});

test("a field that holds something else is reported", () => {
  const of = (type: string) => read(customer, points("Customer", "Point", { extra: type }));
  const changes = (from: string, to: string) => pluginStorageChanges(of(from), of(to), []);
  const changed = [{ change: "changed", model: "Point", field: "extra" }];
  expect(changes("int", "string")).toEqual(changed);
  expect(changes("tier | name", "level | name")).toEqual(changed);
  expect(changes("int", "int!")).toEqual(changed);
  expect(changes("string", "string unique")).toEqual(changed);
  expect(changes("Customer", "Point")).toEqual(changed);
  expect(changes("tier | name", "name | tier")).toEqual([]);
});

test("what is not stored, and what the spec writes itself, is not compared", () => {
  const computed = { twice: { type: "int", formula: "amount * 2" } };
  expect(
    pluginStorageChanges(
      read(customer, points("Customer", "Point", computed)),
      read(customer.replace("name: string!, ", ""), points("Customer")),
      [],
    ),
  ).toEqual([]);
});

test("several renames in one operation are counted one after the other", () => {
  const effects: Effect[] = [...renamed, { kind: "rename-model", from: "Member", to: "Guest" }];
  expect(
    pluginStorageChanges(
      read(customer, { ...points("Customer"), ...patched("Customer", "points") }),
      read(customer.replace("Customer", "Guest"), {
        ...points("Guest"),
        ...patched("Guest", "points"),
      }),
      effects,
    ),
  ).toEqual([]);
});
