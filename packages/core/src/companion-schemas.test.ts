import { Ajv } from "ajv";
import { expect, test } from "vitest";
import { parse } from "yaml";
import { COMPANION_SCHEMAS } from "./companion-schemas.js";
import { SECTION_LOOKS } from "./section-looks.js";

const examples = Object.entries(
  import.meta.glob("../../../examples/*/smithable.*.yml", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
) as [string, string][];

// A full validator, as an editor has: checkJson (plugin.ts) reads neither oneOf nor anyOf.
const ajv = new Ajv({ allErrors: true, strict: false });
const validators = Object.fromEntries(
  Object.entries(COMPANION_SCHEMAS).map(([file, schema]) => [file, ajv.compile(schema as object)]),
);
/** What a full validator says is wrong with a companion file, by place. */
function problems(file: string, data: unknown): string[] {
  const validate = validators[file];
  if (!validate) throw new Error(`No schema for ${file}`);
  validate(data);
  return (validate.errors ?? []).map((e) => `${e.instancePath}: ${e.message}`);
}

test("every example's companion files fit their schemas", () => {
  expect(examples.length).toBeGreaterThan(10);
  const refused = examples.flatMap(([path, text]) =>
    problems(path.slice(path.lastIndexOf("/") + 1), parse(text)).map((p) => `${path} ${p}`),
  );
  expect(refused).toEqual([]);
});

/** One section's look, on a landing page of the ux file. */
const lookProblems = (look: unknown) =>
  problems("smithable.ux.yml", {
    smithableUx: 0.1,
    pages: { home: { sections: { part: look } } },
  });
/** The values a look option takes; for one that takes a name, names of its form. */
const valuesOf = (values: NonNullable<(typeof SECTION_LOOKS)[string]>[string]): unknown[] => {
  if (values === "text" || values === "page") return ["aName"];
  if (values === "unit") return ["min", false];
  if (values === "models") return [["Customer", "Order"]];
  if (values === "sort") return ["price", "-price"];
  if (values === "fields") return ["startsAt", ["startsAt", "endsAt"], ["price", "place", "rooms"]];
  return [...values];
};

test("the ux schema takes every value of every section look, alone and beside its kind's others", () => {
  const refused: string[] = [];
  for (const [kind, options] of Object.entries(SECTION_LOOKS)) {
    const all = Object.entries(options ?? {}).map(([o, values]) => [o, valuesOf(values)] as const);
    const others = Object.fromEntries(all.map(([option, values]) => [option, values[0]]));
    for (const [option, values] of all)
      for (const value of values)
        for (const look of [{ [option]: value }, { ...others, [option]: value }])
          if (lookProblems(look).length) refused.push(`${kind}: ${JSON.stringify(look)}`);
  }
  expect(refused).toEqual([]);
});

test("the ux schema refuses a look no section kind has", () => {
  for (const look of [
    { band: "loud" },
    { colums: 3 },
    { columns: 7 },
    // Each is some kind's, but no kind has both.
    { overlay: "dark", columns: 3 },
    { line: ["startsAt"] },
    { line: ["price", "place", "rooms", "state"] },
    { layout: "ledger", figure: true },
    "muted",
  ])
    expect(lookProblems(look), JSON.stringify(look)).not.toEqual([]);
});

test("the auth schema takes none for a role's actions, as the parser does, and for no other grant", () => {
  const grants = ["pages", "read", "create", "write", "delete", "actions", "review"];
  const takes = (grant: string, value: unknown) =>
    problems("smithable.auth.yml", { smithableAuth: 0.1, roles: { member: { [grant]: value } } })
      .length === 0;
  expect(grants.filter((grant) => takes(grant, "none"))).toEqual(["actions"]);
  for (const grant of grants) {
    expect(takes(grant, "all"), grant).toBe(true);
    expect(takes(grant, ["aName"]), grant).toBe(true);
    expect(takes(grant, "some"), grant).toBe(false);
  }
});

test("the schemas say what each key is for", () => {
  const silent: string[] = [];
  const branches = (node: Record<string, unknown>) =>
    (node.oneOf ?? node.anyOf ?? []) as Record<string, unknown>[];
  const walk = (node: Record<string, unknown> | undefined, path: string) => {
    if (!node || typeof node !== "object") return;
    for (const [key, child] of Object.entries(
      (node.properties ?? {}) as Record<string, Record<string, unknown>>,
    )) {
      if (
        !child.description &&
        !branches(child).some((b) => b.description) &&
        !/^(src|alt|title|text|name|price|period|button|quote|role|question|answer|image|caption|label|link|help|delete)$/.test(
          key,
        )
      )
        silent.push(`${path}${key}`);
      walk(child, `${path}${key}.`);
    }
    walk(node.additionalProperties as Record<string, unknown>, `${path}*.`);
    walk(node.items as Record<string, unknown>, `${path}-.`);
    for (const branch of branches(node)) walk(branch, path);
  };
  for (const [file, schema] of Object.entries(COMPANION_SCHEMAS))
    walk(schema as Record<string, unknown>, `${file}:`);
  expect(silent).toEqual([]);
});
