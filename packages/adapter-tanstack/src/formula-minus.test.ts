import { type SpecIR, validateSpec } from "@smithable/core";
import { expect, test, vi } from "vitest";
import { formulaCompiler } from "./formulas.js";

vi.mock("#/generated/app", () => ({ app: { timeZone: "UTC" } }));

// The kit's formula.ts, as the generated apps get it (a path the build does not follow).
const path: string = "../templates/src/kit/formula.ts";
const { F } = (await import(path)) as { F: object };

const ir = validateSpec({
  path: "smithable.yml",
  text: `smithable: 0.1
app: { name: Orders }
models:
  Order:
    fields:
      amount: int
      lines: Line[]
      once: { type: int, formula: "-amount" }
      twice: { type: int, formula: "- -amount" }
      thrice: { type: int, formula: "- - -amount" }
      number: { type: int, formula: "- -2" }
      counted: { type: int, formula: "- -COUNT(lines)" }
  Line:
    fields:
      name: string
      order: Order!
pages:
  orders: { crud: Order }
`,
}).ir as SpecIR;

/** A field's formula as compiled, and its value on a record. */
function compiled(name: string, row: object) {
  const model = ir.models.find((m) => m.name === "Order") as SpecIR["models"][number];
  const formula = model.fields.find((f) => f.name === name)?.formula;
  const code = formulaCompiler(model, ir, model).compile(formula as never, model, "r");
  return { code, value: new Function("F", "r", `return ${code};`)(F, row) as unknown };
}

test("one minus is written as before", () => {
  expect(compiled("once", { amount: 3 })).toEqual({ code: "-F.n(r.amount)", value: -3 });
});

test.each([
  ["twice", 3],
  ["thrice", -3],
  ["number", 2],
])("minus signs in a row run and give the value: %s", (name, value) => {
  expect(compiled(name, { amount: 3 }).value).toBe(value);
});

test("two minus signs before a count give the count and leave the list as it was", () => {
  const row = { lines: [{}, {}] };
  expect(compiled("counted", row).value).toBe(2);
  expect(row.lines).toHaveLength(2);
});
