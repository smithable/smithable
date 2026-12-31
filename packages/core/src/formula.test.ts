import { describe, expect, test } from "vitest";
import { checkFormula, FormulaError, formatFormula, parseFormula } from "./formula.js";
import type { ModelIR, SpecIR } from "./ir.js";
import { validateSpec } from "./spec.js";

describe("a formula that comes back to itself", () => {
  const cycles = (fields: { [model: string]: string[] }) =>
    validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1
app: { name: Shop }
models:
${Object.entries(fields)
  .map(([model, lines]) => `  ${model}:\n    fields:\n${lines.map((l) => `      ${l}\n`).join("")}`)
  .join("")}`,
    }).diagnostics.filter((d) => d.severity === "error");
  const customer = (formula: string) => [
    "name: string!",
    "discount: money",
    "orders: Order[]",
    `total: { type: money, formula: ${formula} }`,
  ];
  const order = (formula: string) => [
    "customer: Customer!",
    "customers: Customer[]",
    "amount: money",
    `total: { type: money, formula: ${formula} }`,
  ];

  test("through the lists of two models is refused on both, with the way round", () => {
    const found = cycles({
      Customer: [...customer("SUM(orders.total) - discount"), "order: Order"],
      Order: order("SUM(customers.total) + amount"),
    });
    expect(found.map((d) => [d.code, d.hint])).toEqual([
      ["formula-cycle", "Customer.total reads Order.total, which reads Customer.total."],
      ["formula-cycle", "Order.total reads Customer.total, which reads Order.total."],
    ]);
  });

  test("through a computed field between, and through a model's list of its own records", () => {
    const between = cycles({
      Customer: [
        ...customer("SUM(orders.total)"),
        'half: { type: money, formula: "total / 2" }',
        "order: Order",
      ],
      Order: order("SUM(customers.half)"),
    });
    expect(between.map((d) => d.code)).toEqual(Array(3).fill("formula-cycle"));
    const own = cycles({
      Folder: [
        "parent: Folder",
        "folders: Folder[]",
        "files: int",
        "all: { type: int, formula: files + SUM(folders.all) }",
      ],
    });
    expect(own.map((d) => [d.code, d.hint])).toEqual([
      ["formula-cycle", "Folder.all reads Folder.all."],
    ]);
  });

  test("a total of totals, and a count of what counts back, are no loop", () => {
    expect(
      cycles({
        Customer: customer("SUM(orders.total)"),
        Order: [
          "customer: Customer!",
          "lines: Line[]",
          "total: { type: money, formula: SUM(lines.amount) }",
        ],
        Line: ["order: Order!", "amount: money!"],
      }),
    ).toEqual([]);
    expect(
      cycles({
        Folder: [
          "parent: Folder",
          "folders: Folder[]",
          "inside: { type: int, formula: COUNT(folders) }",
        ],
      }),
    ).toEqual([]);
  });
});

describe("parseFormula", () => {
  test("precedence: comparison < + - & < * /", () => {
    expect(parseFormula("1 + 2 * 3 > 6")).toEqual({
      kind: "binary",
      op: ">",
      left: {
        kind: "binary",
        op: "+",
        left: { kind: "number", value: 1 },
        right: {
          kind: "binary",
          op: "*",
          left: { kind: "number", value: 2 },
          right: { kind: "number", value: 3 },
        },
      },
      right: { kind: "number", value: 6 },
    });
  });

  test("functions, fields, text and aggregates", () => {
    expect(parseFormula("IF(total > 100, 0, 5)")).toMatchObject({ kind: "call", name: "IF" });
    expect(parseFormula('name & " (" & city & ")"')).toMatchObject({ kind: "binary", op: "&" });
    expect(parseFormula("SUM(lines.amount)")).toEqual({
      kind: "aggregate",
      name: "SUM",
      list: "lines",
      field: "amount",
    });
    expect(parseFormula('COUNTIF(bookings.status, "confirmed")')).toMatchObject({
      kind: "aggregate",
      name: "COUNTIF",
    });
    expect(parseFormula("MAX(a, b)")).toMatchObject({ kind: "call", name: "MAX" });
    expect(parseFormula("MAX(lines.amount)")).toMatchObject({ kind: "aggregate", name: "MAX" });
    expect(parseFormula("round(-x, 2)")).toMatchObject({ kind: "call", name: "ROUND" });
  });

  test.each([
    ["IF(a > 1, 2", 'Expected a closing ")" at the end.'],
    ['"open', "A text value is missing its closing quote."],
    ["a !== b", '"!" cannot be used in a formula.'],
    ["SUMM(lines.amount)", "Unknown function SUMM."],
    ["SUM(total)", "SUM needs a list and a field, like SUM(lines.amount)."],
    ["1 +", "The formula ends too early."],
  ])("%s → %s", (text, message) => {
    expect(() => parseFormula(text)).toThrow(message);
  });

  const hintOf = (text: string) => {
    try {
      parseFormula(text);
    } catch (error) {
      if (error instanceof FormulaError) return error.hint;
    }
    throw new Error("expected an error");
  };

  test.each([
    '"say ""hi"""',
    '"say \\"hi\\""',
    '"say "hi""',
    'IF(a = 1, "say ""hi""", "")',
    'CONCAT("6"" pipe", b)',
    '"6\\" pipe"',
    '"6\\" pipe" & "x"',
    '"6\\""',
    '"say \\"hi\\""',
  ])("%s says a text cannot hold a double quote", (text) => {
    expect(hintOf(text)).toContain("cannot hold a double quote");
  });

  test.each([
    'a = "x")',
    '"a" "b',
    '"open',
    '"a" (1)',
    "1 2",
    "1 \\ 2",
    '"C:\\" & "open',
    'CONCAT("C:\\", "open',
  ])("%s says nothing of double quotes", (text) => {
    expect(hintOf(text) ?? "").not.toContain("double quote");
  });
});

describe("checkFormula", () => {
  const spec = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: X }
models:
  Invoice:
    fields:
      issuedOn: date!
      total: money!
      status: draft | sent | paid
      paid: bool
      lines: InvoiceLine[]
  InvoiceLine:
    fields:
      invoice: Invoice!
      amount: money!
      kind: product | service
`,
  }).ir as SpecIR;
  const invoice = spec.models[0] as ModelIR;
  const check = (text: string) => checkFormula(parseFormula(text), invoice, spec.models);
  const failure = (text: string) => {
    try {
      check(text);
    } catch (error) {
      if (error instanceof FormulaError) return [error.message, error.hint];
    }
    throw new Error("expected an error");
  };

  test.each([
    ["IF(total > 100, 0, 5)", "number"],
    ['status = "paid"', "bool"],
    ["isBlank(status)", "bool"],
    ["ISBLANK(total)", "bool"],
    ["ISBLANK(issuedOn)", "bool"],
    ['DATEADD(issuedOn, 30, "day")', "date"],
    ["DAYS(TODAY(), issuedOn)", "number"],
    ["DAYS(NOW(), issuedOn)", "number"],
    ["DAYS(issuedOn, NOW())", "number"],
    ["NOW()", "datetime"],
    ['COUNTIF(lines.kind, "service")', "number"],
    ["SUM(lines.amount) - total", "number"],
    ['"Invoice " & total', "text"],
  ])("%s is a %s", (text, type) => {
    expect(check(text)).toBe(type);
  });

  test.each([
    ["totl * 2", ['Invoice has no field named "totl".', 'Did you mean "total"?']],
    ['status = "payed"', ['"payed" is not a choice of status.', 'Did you mean "paid"?']],
    ["total + paid", ["+ needs a number, not a bool.", undefined]],
    ["DAYS(total, NOW())", ["DAYS needs a date, not a number.", undefined]],
    ["IF(total, 1, 2)", ["The condition of IF needs a bool, not a number.", undefined]],
    ["ISBLANK()", ["ISBLANK takes 1 value.", undefined]],
    ["ISBLANK(total, issuedOn)", ["ISBLANK takes 1 value.", undefined]],
    [
      "lines.amount",
      [
        '"lines.amount" refers to related records. Use it inside SUM, COUNT, COUNTIF, AVG, MIN, MAX, LAST or FIRST.',
        undefined,
      ],
    ],
    ["SUM(line.amount)", ['Invoice has no list named "line".', 'Did you mean "lines"?']],
    ['COUNTIF(lines.kind, "goods")', ['"goods" is not a choice of InvoiceLine.kind.', undefined]],
    [
      'DATEADD(issuedOn, 1, "week")',
      ['The unit of DATEADD must be "day", "month" or "year".', undefined],
    ],
  ])("%s fails", (text, expected) => {
    expect(failure(text)).toEqual(expected);
  });
});

describe("formatFormula", () => {
  test.each([
    'IF(AND(shippingMethod = "standard", total > 100), 0, IF(shippingMethod = "express", 15, 5))',
    "quantity * unitPrice",
    "(a + b) * c",
    "a - (b - c)",
    "a - b - c",
    "-(a + b)",
    'COUNTIF(bookings.status, "confirmed")',
    "SUM(lines.amount) + COUNT(lines)",
    'DATEADD(issuedOn, 30, "day")',
    "TRUE",
  ])("%s reads back the same", (source) => {
    expect(formatFormula(parseFormula(source))).toBe(source);
  });
});

describe("refusals that name the way that works", () => {
  const spec = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: X }
models:
  Product:
    fields:
      title: string!
      price: money!
  OrderLine:
    fields:
      product: Product!
      quantity: decimal!
`,
  }).ir as SpecIR;
  const line = spec.models[1] as ModelIR;
  const hint = (text: string) => {
    try {
      checkFormula(parseFormula(text), line, spec.models);
    } catch (error) {
      if (error instanceof FormulaError) return `${error.message} ${error.hint}`;
    }
    throw new Error("expected an error");
  };

  test("a path through one reference keeps the value here", () => {
    expect(hint("quantity * product.price")).toBe(
      '"product.price" is a field of a related record, which a formula cannot read. ' +
        "A formula reads this record's own fields: keep the value in a field of OrderLine, filled when the record is made, and use that.",
    );
  });

  test("SUMIF is a computed field and SUM", () => {
    expect(hint('SUMIF(lines.status, "open", lines.amount)')).toContain(
      `open: { type: money, formula: 'IF(status = "open", amount, 0)' }, and use SUM(lines.open)`,
    );
  });
});
