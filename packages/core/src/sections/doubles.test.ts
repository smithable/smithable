import { describe, expect, test } from "vitest";
import { applyOperation } from "../apply.js";
import { validateSpec } from "../spec.js";

/** What the validator refuses or warns of in a spec, each with the text of the line it points at. */
function said(text: string) {
  const { diagnostics } = validateSpec({ path: "smithable.yml", text });
  return diagnostics
    .filter((d) => d.severity !== "note")
    .map((d) => ({
      line: text.split("\n")[d.line - 1]?.trim(),
      code: d.code,
      message: d.message,
    }));
}

const shop = (lists: { actions?: string; steps?: string }) => `smithable: 0.1
app: { name: Shop }
models:
  Order:
    fields: { ref: string!, done: bool }
  Profile:
    owner: user
    fields: { company: string!, city: string }
actions:
  finish: { on: Order, set: { done: true } }
  reopen: { on: Order, set: { done: false } }
pages:
  orders:
    crud: Order
    actions:
${lists.actions ?? "      - finish\n      - reopen"}
  welcome:
    onboarding:
      model: Profile
      steps:
${lists.steps ?? "        business: [company]\n        place: [city]"}
`;

describe("an item listed twice", () => {
  test("an action on a page is refused at the second", () => {
    const plain = said(shop({}));
    expect(plain.filter((d) => d.code.startsWith("duplicate"))).toEqual([]);
    const text = shop({ actions: "      - finish\n      - reopen\n      - finish # again" });
    expect(said(text).filter((d) => !plain.some((p) => p.message === d.message))).toEqual([
      {
        line: "- finish # again",
        code: "duplicate-action",
        message: '"finish" is listed twice in the actions of page "orders".',
      },
    ]);
  });

  test("a field in an onboarding step is refused at the second; two steps may ask for one", () => {
    const plain = said(shop({}));
    const steps = (written: string) =>
      said(shop({ steps: written })).filter((d) => !plain.some((p) => p.message === d.message));
    expect(
      steps(
        "        business:\n          - company\n          - city\n          - company # again\n        place: [city]",
      ),
    ).toEqual([
      {
        line: "- company # again",
        code: "duplicate-field",
        message:
          '"company" is listed twice in step "business" of the onboarding of page "welcome".',
      },
    ]);
    expect(steps("        business: [company, city]\n        place: [city]")).toEqual([]);
  });
});

const FIELDS = `parts: int
weight: decimal
price: money
rush: bool
due: date
at: datetime
size: { type: small | large, default: none }
code: string`;
const RESULTS: Record<string, string> = {
  count: "{ type: int, formula: parts / 2 }",
  cost: "{ type: money, formula: parts * price }",
  late: '{ type: bool, formula: "parts > 3" }',
  ends: '{ type: date, formula: "DATEADD(due, 1, \\"day\\")" }',
  starts: '{ type: datetime, formula: "DATEADD(due, 1, \\"day\\")" }',
  label: '{ type: string, formula: "code & \\"!\\"" }',
};

const indent = (text: string, by: number) => text.replace(/^/gm, " ".repeat(by));
/** An example on a model's formula field, each value on a line of its own. */
const onField = (input: string, result: string, expected: string) => `smithable: 0.1
app: { name: Works }
models:
  Job:
    fields:
${indent(FIELDS, 6)}
      result:
${indent((RESULTS[result] as string).replace(/^\{ (type: .*?), (formula: .*) \}$/, "$1\n$2"), 8)}
        examples:
          - input: { parts: 1 }
            expected:
          - input:
              ${input}
            expected: ${expected}
pages:
  jobs: { crud: Job }
`;
/** The same on a calculator. */
const onCalculator = (input: string, result: string, expected: string) => `smithable: 0.1
app: { name: Works }
models:
  Job: { fields: { name: string! } }
pages:
  jobs: { crud: Job }
  estimate:
    calculator:
      fields:
${indent(FIELDS, 8)}
        result: ${RESULTS[result]}
      examples:
        - input: { parts: 1 }
          expected: {}
        - input:
            ${input}
          expected:
            result: ${expected}
`;

describe("an example's value is of its field's kind", () => {
  test.each([
    ["parts: ten", 'a whole number, not "ten"'],
    ["parts: 2.5", "a whole number, not 2.5"],
    ['parts: "10"', 'a whole number, not "10"'],
    ["weight: true", "a number, not true"],
    ["price: 12 euro", 'a number, not "12 euro"'],
    ["rush: maybe", 'true or false, not "maybe"'],
    ["due: tomorrow", 'a date like 2026-09-01, not "tomorrow"'],
    ["due: 2026-02-30", 'a date like 2026-09-01, not "2026-02-30"'],
    ["at: noon", 'a date and time like 2026-09-01T09:30, not "noon"'],
    ["size: huge", 'one of small, large, not "huge"'],
    ["code: 12", "a text, in quotes, not 12"],
  ])("the input %s is refused at its line", (line, must) => {
    const name = line.split(":")[0];
    expect(said(onField(line, "count", "1"))).toEqual([
      {
        line,
        code: "invalid-example",
        message: `"${name}" in an example of field "Job.result" must be ${must}.`,
      },
    ]);
    expect(said(onCalculator(line, "count", "1"))).toEqual([
      {
        line,
        code: "invalid-example",
        message: `"${name}" in an example of page "estimate" must be ${must}.`,
      },
    ]);
  });

  test.each([
    ["count", "five", 'a number, not "five"'],
    ["cost", '"12"', 'a number, not "12"'],
    ["late", "1", "true or false, not 1"],
    ["ends", "2026-09-01T09:30", 'a date like 2026-09-01, not "2026-09-01T09:30"'],
    ["starts", "later", 'a date and time like 2026-09-01T09:30, not "later"'],
    ["label", "5", "a text, in quotes, not 5"],
  ])("the result %s: %s is refused at its line", (result, expected, must) => {
    expect(said(onField("parts: 1", result, expected))).toEqual([
      {
        line: `expected: ${expected}`,
        code: "invalid-example",
        message: `"expected" in an example of field "Job.result" must be ${must}.`,
      },
    ]);
    expect(said(onCalculator("parts: 1", result, expected))).toEqual([
      {
        line: `result: ${expected}`,
        code: "invalid-example",
        message: `"result" in an example of page "estimate" must be ${must}.`,
      },
    ]);
  });

  test.each([
    ["parts: 10", "count", "2.5"], // an int's formula is not rounded
    ["weight: 3", "cost", "12.50"],
    ["rush: false", "late", "true"],
    ["due: 2026-09-01", "ends", '""'], // a blank date's formula gives ""
    ["at: 2026-09-01T09:30Z", "starts", "2026-09-02"], // a date fits a date and time
    ["at: 2026-09-01T09:30:00.000Z", "starts", "2026-09-02T09:30"],
    ["at: 2026-09-01", "late", "false"],
    ["size: large", "label", '"!"'],
    ['size: ""', "label", '"!"'],
    ['code: "12"', "label", '"12!"'],
  ])("%s giving %s %s is accepted", (input, result, expected) => {
    expect(said(onField(input, result, expected))).toEqual([]);
    expect(said(onCalculator(input, result, expected))).toEqual([]);
  });

  test("addFormulaExample is refused with the same words", () => {
    const result = applyOperation(
      { spec: onCalculator("parts: 1", "count", "1") },
      "addFormulaExample",
      { of: "calculator:estimate", input: { parts: "ten" }, expected: { result: 5 } },
    );
    expect(result).toMatchObject({
      ok: false,
      diagnostics: [
        {
          code: "invalid-example",
          message: '"parts" in an example of page "estimate" must be a whole number, not "ten".',
        },
      ],
    });
  });
});
