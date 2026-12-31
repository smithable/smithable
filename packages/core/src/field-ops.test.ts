// A field's default, its bounds and its numbering in turn, each through its own operation (T727).
import { expect, test } from "vitest";
import { applyOperation, findOperation, parseOperationArgs } from "./apply.js";
import { validateSpec } from "./spec.js";

const spec = `smithable: 0.1
app: { name: Shop }
models:
  Order:
    fields:
      number: int!
      minutes: int
      status: draft | sent | paid
      rush: bool
      note: string
pages:
  orders: { crud: Order }
`;
const apply = (op: string, args: Record<string, unknown>, from = spec) => {
  const result = applyOperation({ spec: from }, op, args);
  if (!result.ok) throw new Error(result.message);
  return result.files.spec;
};
const refused = (op: string, args: Record<string, unknown>) => {
  const result = applyOperation({ spec }, op, args);
  return result.ok ? undefined : result.message;
};

test("number format changes and clears independently of a field's type and default", () => {
  const text = spec.replace("number: int!", "number: int! unique = 2026");
  const target = { model: "Order", field: "number" };
  const plain = apply("setNumberFormat", { ...target, format: "plain" }, text);
  const number = (text: string) =>
    validateSpec({ path: "smithable.yml", text }).ir?.models[0]?.fields[0];
  expect(number(plain)).toMatchObject({
    type: { kind: "scalar", name: "int" },
    required: true,
    unique: true,
    default: 2026,
    numberFormat: "plain",
  });
  const op = findOperation("setNumberFormat");
  if (!op) throw new Error("Missing setNumberFormat");
  const args = parseOperationArgs(op, ["Order", "number", "--decimals", "0"]);
  const fixed = apply("setNumberFormat", args, plain);
  expect(number(fixed)?.numberFormat).toBe(0);
  expect(apply("setNumberFormat", { ...target, format: "default" }, fixed)).toBe(text);
  expect(refused("setNumberFormat", { ...target, field: "note", format: "plain" })).toMatch(
    /int or decimal/,
  );
  expect(refused("setNumberFormat", { ...target, format: "plain", decimals: 2 })).toMatch(
    /Say either/,
  );
});

test.each(["unknown", "-1", "1.5", "21", '"2"'])("rejects numberFormat: %s", (numberFormat) => {
  const text = spec.replace(
    "number: int!",
    `number: { type: int!, numberFormat: ${numberFormat} }`,
  );
  expect(validateSpec({ path: "smithable.yml", text }).diagnostics).toEqual(
    expect.arrayContaining([expect.objectContaining({ code: "invalid-number-format" })]),
  );
});

test("a draft can set the format when it adds a numeric field in a model", () => {
  const text = apply("addModel", {
    model: "Survey",
    fields: { rate: { type: "decimal", numberFormat: "percent" } },
  });
  expect(text).toContain("numberFormat: percent");
});

test("setFieldDefault writes the default as the spec does, and takes it away", () => {
  expect(apply("setFieldDefault", { model: "Order", field: "minutes", value: "60" })).toContain(
    "minutes: int = 60",
  );
  expect(apply("setFieldDefault", { model: "Order", field: "rush", value: "true" })).toContain(
    "rush: bool = true",
  );
  // A choice's default is its own key (the shorthand's "=" is refused on a choice).
  expect(apply("setFieldDefault", { model: "Order", field: "status", value: "sent" })).toMatch(
    /status: \{ type: draft \| sent \| paid, default: sent \}|status:\n\s+type: draft \| sent \| paid\n\s+default: sent/,
  );
  // A choice with no default at all.
  expect(apply("setFieldDefault", { model: "Order", field: "status", value: "none" })).toMatch(
    /default: none/,
  );
  const withDefault = apply("setFieldDefault", { model: "Order", field: "minutes", value: "60" });
  expect(
    apply("setFieldDefault", { model: "Order", field: "minutes", remove: true }, withDefault),
  ).toContain("      minutes: int\n");
  expect(refused("setFieldDefault", { model: "Order", field: "minutes" })).toMatch(
    /Say the default/,
  );
});

test("setFieldRange sets a number's bounds or a text's length, and none takes both away", () => {
  const ranged = apply("setFieldRange", { model: "Order", field: "minutes", min: 15, max: 240 });
  expect(ranged).toMatch(
    /minutes: \{ type: int, min: 15, max: 240 \}|minutes:\n\s+type: int\n\s+min: 15\n\s+max: 240/,
  );
  expect(
    apply("setFieldRange", { model: "Order", field: "minutes", none: true }, ranged),
  ).toContain("      minutes: int\n");
  expect(apply("setFieldRange", { model: "Order", field: "note", max: 80 })).toMatch(/max: 80/);
  expect(refused("setFieldRange", { model: "Order", field: "minutes", min: 10, max: 5 })).toMatch(
    /is above the largest/,
  );
  expect(refused("setFieldRange", { model: "Order", field: "minutes" })).toMatch(/Say min, max/);
});

test("setFieldRules numbers a whole-number field in turn, and stops", () => {
  const numbered = apply("setFieldRules", { model: "Order", field: "number", sequence: true });
  expect(numbered).toMatch(/sequence: true/);
  expect(
    apply("setFieldRules", { model: "Order", field: "number", sequence: false }, numbered),
  ).toContain("      number: int!\n");
});

test("a choice with a default keeps it as its own key when its bounds change", () => {
  const withDefault = apply("setFieldDefault", { model: "Order", field: "status", value: "sent" });
  const after = apply(
    "setFieldRange",
    { model: "Order", field: "status", none: true },
    withDefault,
  );
  expect(after).not.toContain("= sent");
  expect(after).toMatch(/default: sent/);
});

test("a choice's default stays its own key when its rules or its meaning change", () => {
  const withDefault = apply("setFieldDefault", { model: "Order", field: "status", value: "sent" });
  const unlocked = apply(
    "setFieldRules",
    { model: "Order", field: "status", by: "app" },
    withDefault,
  );
  const back = apply("setFieldRules", { model: "Order", field: "status", by: "" }, unlocked);
  expect(back).not.toContain("= sent");
  expect(back).toMatch(/default: sent/);
  const meant = apply(
    "setMeaning",
    { concept: "Order.status", description: "Where it is" },
    withDefault,
  );
  const unmeant = apply("setMeaning", { concept: "Order.status", description: "" }, meant);
  expect(unmeant).not.toContain("= sent");
  expect(unmeant).toMatch(/default: sent/);
});

test("what the spec cannot hold is refused in readable words", () => {
  const said = (op: string, args: Record<string, unknown>) => {
    const result = applyOperation({ spec }, op, args);
    expect(result.ok, `${op} ${JSON.stringify(args)}`).toBe(false);
    if (result.ok) return;
    // Words for a person that name the field, from the operation or the check after it.
    const words = [result.message, ...(result.diagnostics ?? []).map((d) => d.message)].join(" ");
    expect(words).toContain(`Order.${args.field}`);
    expect(words).not.toMatch(/Error:|\bat \w+ \(|\/models\//);
  };
  // Numbering on a field that is not a required whole number.
  said("setFieldRules", { model: "Order", field: "note", sequence: true });
  // A default a field cannot hold.
  said("setFieldDefault", { model: "Order", field: "status", value: "lost" });
  said("setFieldDefault", { model: "Order", field: "minutes", value: "soon" });
  // Bounds on a choice or a yes/no.
  said("setFieldRange", { model: "Order", field: "status", min: 1 });
  said("setFieldRange", { model: "Order", field: "rush", max: 1 });
  // A text's length is a whole number from 0.
  said("setFieldRange", { model: "Order", field: "note", max: 2.5 });
  said("setFieldRange", { model: "Order", field: "note", min: -1 });
});

test("setFieldRules closes a list by a condition and opens it again, never from the start", () => {
  const listed = spec
    .replace("      note: string\n", "      note: string\n      lines: Line[]\n")
    .replace("pages:\n", "  Line:\n    fields: { text: string!, order: Order! }\npages:\n");
  const lines = { model: "Order", field: "lines" };
  const closed = apply("setFieldRules", { ...lines, locked: { status: "sent | paid" } }, listed);
  expect(closed).toMatch(/lines:\s*\{? ?\n?\s*type: "?Line\[\]"?/);
  expect(closed).toMatch(/locked:/);
  expect(apply("setFieldRules", { ...lines, locked: {} }, closed)).toContain(
    '      lines: "Line[]"\n',
  );
  const result = applyOperation({ spec: listed }, "setFieldRules", { ...lines, once: true });
  expect(result.ok ? undefined : result.message).toBe(
    "Order.lines is a list: closed from the start, nothing could be added to it. Say the condition it is closed in (--locked status=sent).",
  );
  // A renamed value is followed, as in a field's lock.
  const renamed = apply(
    "changeField",
    { model: "Order", field: "status", type: "draft | posted | paid", renames: ["sent=posted"] },
    closed,
  );
  expect(renamed).toContain("posted");
  expect(renamed).not.toContain("sent");
});
