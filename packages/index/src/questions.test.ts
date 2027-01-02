import { type AuthIR, type SpecIR, validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { answerQuestion, looksLikeQuestion } from "./questions.js";

const ir = validateSpec({
  path: "smithable.yml",
  text: `smithable: 0.1
app: { name: CRM }
models:
  Customer:
    description: A company we sell to.
    fields:
      name: string!
      email: email!
      creditLimit: money
      orders: Order[]
  Order:
    fields:
      number: string!
      customer: Customer!
      total: money
      status: draft | shipped
      vat: { type: money, formula: total * 0.24 }
      salesperson: User
pages:
  customers: { crud: Customer }
  orders: { crud: Order }
  home: { route: /, landing: { hero: {}, footer: {} } }
  stats: { dashboard: { open: { count: Order, where: { status: draft } } } }
`,
}).ir as SpecIR;
const auth = validateAuth(
  {
    path: "smithable.auth.yml",
    text: `smithableAuth: 0.1
signIn: { providers: [google], allowedDomains: [acme.com] }
defaultAccess: shared
roles: { admin: all, sales: { pages: all, create: all } }
defaultRole: sales
public: { pages: [home], read: [{ Order: { where: { status: shipped } } }] }
`,
  },
  ir,
).auth as AuthIR;
const ask = (q: string) => answerQuestion(ir, q, auth)?.text;

test("a question is told from a change by its wording", () => {
  expect(looksLikeQuestion("who can delete orders?")).toBe(true);
  expect(looksLikeQuestion("Is the schedule public")).toBe(true);
  expect(looksLikeQuestion("customers should have a phone number")).toBe(false);
  expect(looksLikeQuestion("customers phone number")).toBe(false);
});

test("one that gives something before it asks is not only a question (T7333)", () => {
  const both =
    "Our phone number is 040 123 45 67 and we are on Storgatan 5. Can people also see which bread is gluten free?";
  expect(looksLikeQuestion(both)).toBe(false);
  expect(looksLikeQuestion("Phone: 040 123. Does it show?")).toBe(false);
  expect(looksLikeQuestion("Hi Smith! Can visitors see orders, e.g. Anna's?")).toBe(true);
  expect(looksLikeQuestion("Who can delete orders? And who can add them?")).toBe(true);
  expect(looksLikeQuestion("Good morning Smith! Who can delete orders?")).toBe(true);
  expect(looksLikeQuestion("Can visitors see approx. prices, e.g. a range?")).toBe(true);
  for (const both of [
    "Remove prices. Can visitors still order?",
    "Our phone is 040 123, can people see it?",
    "Our phone is 040 123. can people see it?",
    "Can we show a phone number? (040 123 45)",
  ])
    expect(looksLikeQuestion(both), both).toBe(false);
  for (const long of [`our ${"0".repeat(200_000)}`, `hi${" ".repeat(200_000)}a b c d`]) {
    const from = performance.now();
    looksLikeQuestion(long);
    expect(performance.now() - from).toBeLessThan(1_000);
  }
});

test("who can do what, from the access rules", () => {
  expect(ask("who can delete customers?")).toBe(
    "The record's owner and admins can delete customers.",
  );
  expect(ask("Who may change orders?")).toBe("The record's owner and admins can change orders.");
  expect(ask("who can see customers")).toBe("Sales users and admins can see customers.");
  expect(ask("who can open the customers page?")).toBe(
    "Sales users and admins can open the customers page.",
  );
  expect(ask("who can see orders?")).toBe(
    "Anyone can see orders where status is shipped, without signing in; the rest, sales users and admins.",
  );
  expect(ask("who can open the home page?")).toBe(
    "Anyone can open the home page, without signing in.",
  );
  // The app's own verb for adding a record of its model (the stranger walk: "who can book a class?").
  expect(ask("who can order a product?")).toBe(
    "Sales users and admins can order a product (adding an order).",
  );
  expect(answerQuestion(ir, "who can delete invoices?", auth)).toBeUndefined();
});

test("whether something is public", () => {
  expect(ask("is the home page public?")).toBe("Yes: the home page opens without signing in.");
  expect(ask("are customers public?")).toBe(
    "No: customers need sign-in; sales users and admins can see them.",
  );
  expect(ask("can visitors see orders?")).toBe(
    "Yes: anyone can see orders where status is shipped without signing in.",
  );
});

test("what a model, a page or a field is", () => {
  expect(ask("what is a customer?")).toBe(
    "A company we sell to. Customers have a name (required), an email (required) and a credit limit (an amount).",
  );
  expect(ask("what is the orders page?")).toBe(
    "The orders page (/orders) lists orders, with a form to add, change and delete them.",
  );
  expect(ask("what is the order's vat?")).toBe(
    "The VAT of an order is an amount, calculated as the total times 0.24.",
  );
});

test("where a model or a field is used, and what a deletion does", () => {
  expect(ask("where are customers used?")).toBe(
    "Customers are shown on the customers page, and used by orders, which refer to a customer.",
  );
  expect(ask("where is the total used?")).toBe(
    "The total is used in the order form and list and in the VAT formula.",
  );
  expect(ask("what happens when I delete a customer?")).toBe(
    "When a customer is deleted, it cannot be deleted while orders still refer to it.",
  );
  expect(ask("what happens if an order is removed?")).toBe(
    "An order can be deleted; nothing else refers to it.",
  );
});

test("who can see what belongs to a record: whoever reads the record", () => {
  const spec = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: House }
models:
  Fault: { fields: { title: string!, resident: User }, ownedBy: resident }
  Remark: { fields: { body: text!, fault: Fault! }, ownedBy: fault }
`,
  }).ir as SpecIR;
  const rules = validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
roles: { admin: all, board: { read: [Fault] }, resident: { create: all } }
defaultRole: resident
`,
    },
    spec,
  ).auth as AuthIR;
  const answer = (q: string) => answerQuestion(spec, q, rules)?.text;
  expect(answer("who can see remarks?")).toMatch(/board/i);
  expect(answer("who can delete remarks?")).not.toMatch(/board/i);
  expect(answer("are remarks public?")).toMatch(/board/i);
});
