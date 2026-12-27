// biome-ignore lint/correctness/noNodejsModules: the test runs on Node and strips the types of generated code
import { stripTypeScriptTypes } from "node:module";
import { type SpecIR, validateSpec } from "@smithable/core";
import { expect, test, vi } from "vitest";
import { formulasModuleSource, formulasTestSource } from "./formulas.js";

vi.mock("#/generated/app", () => ({ app: { timeZone: "UTC" } }));

// The kit's formula.ts, as the generated apps get it (a path the build does not follow).
const path: string = "../templates/src/kit/formula.ts";
const { F } = (await import(path)) as { F: object };

/** The generated code of an app whose one computed field has these examples. */
function generated(type: string, formula: string, examples: [object, unknown][]) {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Sums }
models:
  Sum:
    fields:
      a: decimal
      b: decimal
      total:
        type: ${type}
        formula: ${JSON.stringify(formula)}
        examples:
${examples.map(([input, expected]) => `          - { input: ${JSON.stringify(input)}, expected: ${JSON.stringify(expected)} }`).join("\n")}
pages:
  sums: { crud: Sum }
`,
  }).ir as SpecIR;
  const model = ir.models[0] as SpecIR["models"][number];
  return { module: formulasModuleSource(model, ir), tests: formulasTestSource(model) as string };
}

/** Runs the generated tests on the generated formulas: true for each that passes. */
function run({ module, tests }: ReturnType<typeof generated>): boolean[] {
  const bodies: (() => void)[] = [];
  const code = stripTypeScriptTypes(`${module}\n${tests}`)
    .replace(/^import .*$/gm, "")
    .replace(/^export /gm, "");
  new Function("F", "describe", "test", "expect", code)(
    F,
    (_: string, body: () => void) => body(),
    (_: string, body: () => void) => bodies.push(body),
    expect,
  );
  return bodies.map((body) => {
    try {
      body();
      return true;
    } catch {
      return false;
    }
  });
}

test("a decimal example passes on float noise", () => {
  const app = generated("decimal", "a + b", [[{ a: 0.1, b: 0.2 }, 0.3]]);
  expect(app.tests).toContain(".toBeCloseTo(0.3, 2);");
  expect(run(app)).toEqual([true]);
});

test("a wrong decimal example still fails", () => {
  const app = generated("decimal", "a + b", [
    [{ a: 0.1, b: 0.2 }, 0.4],
    [{ a: 0.1, b: 0.25 }, 0.36],
    [{ a: 1, b: 2 }, 4],
  ]);
  expect(run(app)).toEqual([false, false, false]);
});

test("a decimal is compared to at least 2 digits", () => {
  const third = generated("decimal", "a / b", [[{ a: 1, b: 3 }, 0.3]]);
  const whole = generated("decimal", "a + b", [
    [{ a: 4.6, b: 5 }, 10],
    [{ a: 4.996, b: 5 }, 10],
  ]);
  expect(whole.tests).toContain(".toBeCloseTo(10, 2);");
  expect(run(third)).toEqual([false]);
  expect(run(whole)).toEqual([false, true]);
});

test("a decimal is compared to the digits its example gives", () => {
  const app = generated("decimal", "a / b", [
    [{ a: 1, b: 3 }, 0.33],
    [{ a: 1, b: 3 }, 0.3333],
    [{ a: 1, b: 10000000 }, 1e-7],
    [{ a: 1, b: 3 }, 0.34],
  ]);
  expect(app.tests).toContain(".toBeCloseTo(1e-7, 7);");
  expect(run(app)).toEqual([true, true, true, false]);
});

test.each([
  ["int", "a + b", 3, "toBe(3)"],
  ["money", "a + b", 3, "toBe(300)"],
  ["text", 'a & "-" & b', "1-2", 'toBe("1-2")'],
  ["bool", "a < b", true, "toBe(true)"],
])("an example on %s is compared exactly", (type, formula, expected, matcher) => {
  const app = generated(type, formula, [[{ a: 1, b: 2 }, expected]]);
  expect(app.tests).toContain(`.${matcher};`);
  expect(app.tests).not.toContain("toBeCloseTo");
  expect(run(app)).toEqual([true]);
});

test.each([
  ["a + b", { a: 0.1, b: 0.7 }, 0.8],
  ["MAX(0, a + b - 40)", { a: 32.4, b: 7.6 }, 0],
  ["MAX(0, a - b)", { a: 0.3, b: 0.1 }, 0.2],
])("a decimal %s is given to nine decimals", (formula, input, expected) => {
  const { module } = generated("decimal", formula, [[input, expected]]);
  const code = stripTypeScriptTypes(module)
    .replace(/^import .*$/gm, "")
    .replace(/^export /gm, "");
  const total = new Function("F", `${code}\nreturn sumFormulas.total;`)(F);
  expect(total(input)).toBe(expected);
});
