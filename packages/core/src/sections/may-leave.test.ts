import { expect, test } from "vitest";
import { SCALAR_TYPES } from "../ir.js";
import { validateSpec } from "../spec.js";

// What a mail may carry and what a document may print is one rule (outgoing/body.ts).
const FIELDS: Record<string, string> = {
  ...Object.fromEntries(SCALAR_TYPES.map((type) => [`${type}Field`, type])),
  state: "open | done",
  customer: "Customer",
  lines: "Line[]",
  cardNumber: "string",
  password: "string",
  ssn: "int",
  diagnosis: "text",
};
/** Every kind of expression a formula has, reading `plain` or `bad`. */
const FORMULAS: Record<string, (field: string, list: string) => string> = {
  field: (f) => f,
  unary: (f) => `-${f}`,
  binaryLeft: (f) => `${f} + 1`,
  binaryRight: (f) => `1 + ${f}`,
  call: (f) => `ROUND(${f}, 0)`,
  callLater: (f) => `IF(amount > 1, 0, ${f})`,
  sum: (_, l) => `SUM(lines.${l})`,
  countIf: (_, l) => `COUNTIF(lines.${l}, 1)`,
};
const worked = Object.entries(FORMULAS).flatMap(([name, formula]) => [
  [`${name}Good`, formula("amount", "amount")],
  [`${name}Bad`, formula("ssn", "ssn")],
  [`${name}Through`, `${name}Bad + 1`],
]) as [string, string][];

const spec = (page: string, outgoing: string) => `smithable: 0.1
app:
  name: Shop
models:
  Customer:
    fields:
      name: string!
      orders: Order[]
  Line:
    fields:
      amount: int
      ssn: int
      order: Order!
  Order:
    fields:
      title: string!
      amount: int
${Object.entries(FIELDS)
  .map(([name, type]) => `      ${name}: ${type}\n`)
  .join("")}${worked
  .map(([name, formula]) => `      ${name}: { type: int, formula: "${formula}" }\n`)
  .join("")}pages:
  orders:
    route: /orders
    crud: Order
${page}outgoing:
  made:
    when: Order created
    to: mail
    recipient: admin
${outgoing}`;

const errors = (page: string, outgoing: string) =>
  validateSpec({ path: "smithable.yml", text: spec(page, outgoing) })
    .diagnostics.filter((d) => d.severity === "error")
    .map((d) => d.message);

/** Why each of the two refuses the field: the words between its name and what it cannot do. */
const why = (messages: string[], field: string) =>
  messages.map((m) => m.slice(m.indexOf(`Order.${field} `)).replace(/, so it cannot be .*$/, ""));
const inMail = (field: string) => why(errors("", `    show: [${field}]\n`), field);
const onDocument = (field: string) =>
  why(errors(`    document: { show: [${field}] }\n`, ""), field);

test("the spec these are asked of is right", () => {
  expect(errors("", "")).toEqual([]);
});

test.each([...Object.keys(FIELDS), ...worked.map(([name]) => name)])(
  "a mail and a document answer alike for %s",
  (field) => {
    expect(onDocument(field)).toEqual(inMail(field));
  },
);

test("each kind of field that stays has its own reason", () => {
  const reason = (field: string) => inMail(field).join().replace(`Order.${field} `, "");
  for (const type of ["picture", "pictures", "file", "files", "sound"])
    expect(reason(`${type}Field`)).toBe("holds files or pictures");
  expect(reason("lines")).toBe("lists other records");
  expect(reason("cardNumber")).toBe("looks like a payment card's number, security code or expiry");
  expect(reason("password")).toBe("looks like a password or a key");
  expect(reason("ssn")).toBe("looks like a national identity or passport number");
  expect(reason("diagnosis")).toBe(
    "looks like health or other specially protected data about a person",
  );
  expect(reason("title") + reason("state") + reason("customer")).toBe("");
});

test("a worked-out field is refused by what it reads, whatever the formula, and only then", () => {
  for (const name of Object.keys(FORMULAS)) {
    expect(inMail(`${name}Good`), name).toEqual([]);
    expect(inMail(`${name}Bad`).join(), name).toContain(
      "ssn, which looks like a national identity or passport number",
    );
    expect(inMail(`${name}Through`).join(), name).toContain(`ssn, which looks like`);
  }
});
