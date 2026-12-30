// An edit of the whole spec, or of one part of it, gives the effects its own operations give.
import { expect, test } from "vitest";
import { applyOperation, type ProjectFiles } from "./apply.js";

const spec = `smithable: 0.1
app: { name: Shared }
models:
  Customer:
    trash: true
    fields:
      name: string!
      notes: text
      level: low | mid | high
pages:
  customers:
    crud: Customer
    filters: [level]
    defaultFilter: { level: high }
`;
const files: ProjectFiles = {
  spec,
  content:
    "smithableContent: 0.1\nmodels:\n  Customer:\n    fields:\n      level:\n        values: { low: Low, high: Very high }\n",
  ux: "smithableUx: 0.1\ntones:\n  Customer.level: { low: success, high: warning }\n",
};
const edit = (text: string, given = files) => applyOperation(given, "editSpec", { text });
/** The spec without the filter that names the value "high". */
const unfiltered = spec.replace("    defaultFilter: { level: high }\n", "");

test("an edit gives a changed field's effect, and asks only when its type changes", () => {
  const given = { ...files, spec: unfiltered };
  for (const [field, was, type, destructive] of [
    ["notes", "text", "int", true],
    ["notes", "text", "low | mid", true],
    ["level", "low | mid | high", "low | mid", false],
    ["level", "low | mid | high", "low | mid | high | top", false],
  ] as const) {
    const own = applyOperation(given, "changeField", { model: "Customer", field, type });
    const path = ["models", "Customer", "fields", field];
    const part = applyOperation(given, "editSpec", { path, value: type });
    const whole = edit(unfiltered.replace(`${field}: ${was}`, `${field}: ${type}`), given);
    if (!own.ok) throw new Error(own.message);
    expect(own.destructive).toBe(destructive);
    const { effects, files: after } = own;
    for (const edited of [part, whole])
      expect(edited).toMatchObject({ ok: true, destructive, effects, files: after });
  }
});

test("a trash turned off by an edit asks, as setTrash does; turned on it does not", () => {
  const effects = [{ kind: "remove-trash", model: "Customer" }];
  const off = spec.replace("    trash: true\n", "");
  const asks = { ok: true, destructive: true, effects };
  expect(applyOperation(files, "setTrash", { model: "Customer", trash: false })).toMatchObject(
    asks,
  );
  expect(edit(off)).toMatchObject(asks);
  const path = ["models", "Customer", "trash"];
  expect(applyOperation(files, "editSpec", { path, value: null })).toMatchObject(asks);
  expect(edit(spec, { ...files, spec: off })).toMatchObject({ destructive: false, effects: [] });
});

test.each(["trash", "window"])("%s turned on where the file says false is said once", (key) => {
  const off = spec.replace("    trash: true\n", `    ${key}: false\n`);
  const name = key === "trash" ? "setTrash" : "setWindow";
  const on = applyOperation({ ...files, spec: off }, name, { model: "Customer", [key]: true });
  expect(on).toMatchObject({ ok: true });
  expect(on.ok && on.files.spec).toBe(off.replace(`${key}: false`, `${key}: true`));
});

test("texts and tones follow a value an edit takes away; what the same edit mended stays", () => {
  const narrowed = spec.replace("low | mid | high", "low | mid");
  // The page's filter still names it: the spec's own check says so.
  expect(edit(narrowed)).toMatchObject({ ok: false });
  for (const mended of [
    narrowed.replace("level: high }", "level: mid }"),
    narrowed.replace("    defaultFilter: { level: high }\n", ""),
  ]) {
    const done = edit(mended);
    if (!done.ok) throw new Error(done.message);
    expect(done.files.spec).toBe(mended);
    expect(done.files.content).not.toContain("Very high");
    expect(done.files.content).toContain("low: Low");
    expect(done.files.ux).not.toContain("high");
  }
});

test("a project with a plugin's section gets the effects too", () => {
  const greeting = {
    key: "greeting",
    description: "A greeting.",
    schema: { type: "string" },
    expand: () => ({}),
  };
  const given = {
    ...files,
    spec: `${unfiltered}greeting: Hello\n`,
    plugins: [greeting],
  };
  expect(edit(given.spec.replace("notes: text", "notes: int"), given)).toMatchObject({
    ok: true,
    destructive: true,
    effects: [{ kind: "change-field", model: "Customer", field: "notes" }],
  });
});

test("a field goes with the action, the rule and the page part that named it, in one edit", () => {
  const using = unfiltered
    .replace("notes: text", "notes: { type: text, required: { level: high } }")
    .replace(
      "pages:",
      "actions:\n  raise: { on: Customer, when: { level: low }, set: { level: high } }\npages:",
    );
  const label = "  Customer:\n    label: Client\n";
  const content = files.content?.replace("  Customer:\n", label) as string;
  const given = { ...files, spec: using, content };
  const without = spec
    .replace("      level: low | mid | high\n", "")
    .replace("    filters: [level]\n    defaultFilter: { level: high }\n", "");
  const done = edit(without, given);
  if (!done.ok) throw new Error(done.message);
  expect(done.files.spec).toBe(without);
  expect(done).toMatchObject({
    destructive: true,
    effects: [{ kind: "remove-field", model: "Customer", field: "level" }],
  });
  // Its texts and tones go with it; the operation of its own still says what is in the way.
  expect(done.files.content).not.toContain("level");
  expect(done.files.ux).not.toContain("level");
  expect(applyOperation(given, "removeField", { model: "Customer", field: "level" })).toMatchObject(
    {
      ok: false,
    },
  );
  // Left behind, the action is named by the spec's own check.
  expect(edit(using.replace("      level: low | mid | high\n", ""), given)).toMatchObject({
    ok: false,
  });
});
