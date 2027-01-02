import { expect, test } from "vitest";
import { applyOperation, type ProjectFiles } from "./apply.js";

// What an operation says when it refuses, word for word: for the operations on who gets in, and
// for three that touch records or money. The words are all a person or a model has to go on.
const spec = `smithable: 0.1
app: { name: Shop, currency: EUR }
models:
  Customer:
    fields: { name: string!, email: email }
  Order:
    fields:
      number: string!
      customer: Customer
      status: placed | paid
      total: money
pages:
  customers: { crud: Customer }
  orders: { crud: Order }
  loan:
    calculator:
      fields:
        price: { type: money, default: 100 }
        double: { type: money, formula: "price * 2" }
payments:
  orderPayment:
    on: Order
    amount: total
    when: created
    paid: { set: { status: paid } }
outgoing:
  receipt: { when: orderPayment, to: mail, recipient: customer.email }
`;
const secondMail = "  thanks: { when: orderPayment, to: mail, recipient: customer.email }\n";
const signIn = `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
admins: [owner@shop.ax]
roles: { admin: {} }
`;
const files = { spec, auth: signIn };
const noAuth = { spec };
const open = { spec, auth: "smithableAuth: 0.1\nsignIn: none\n" };
const NO_FILE = "This project has no smithable.auth.yml.";

test.each<[string, ProjectFiles, Record<string, unknown>, string]>([
  ["setAdmins", noAuth, { admins: ["me@shop.ax"] }, NO_FILE],
  [
    "setAdmins",
    open,
    { admins: ["me@shop.ax"] },
    "This app has no sign-in, so it has no administrators.",
  ],
  ["setAdmins", files, { admins: ["me@shop.ax", "Bo"] }, '"bo" is not an email address.'],
  ["setAdmins", files, { admins: [] }, "An app with sign-in needs at least one administrator."],

  ["setSignUp", noAuth, { who: "anyone" }, NO_FILE],
  ["setSignUp", open, { who: "invited" }, "This app has no sign-in, so nobody signs up."],

  ["setNameChange", noAuth, { who: "admins" }, NO_FILE],
  [
    "setNameChange",
    open,
    { who: "admins" },
    "This app has no sign-in, so nobody has a name to change.",
  ],

  ["setDomains", noAuth, { domains: ["shop.ax"] }, NO_FILE],
  [
    "setDomains",
    open,
    { domains: ["shop.ax"] },
    "This app has no sign-in, so it has no email domains.",
  ],
  [
    "setDomains",
    files,
    { domains: ["me@shop.ax"] },
    '"me@shop.ax" is an email address: give its domain, like "shop.ax".',
  ],
  [
    "setDomains",
    files,
    { domains: ["shop.ax", "shop"] },
    '"shop" is not a domain like "acme.com".',
  ],

  ["setDefaultAccess", noAuth, { access: "shared" }, NO_FILE],
  [
    "setDefaultAccess",
    open,
    { access: "shared" },
    "This app has no sign-in, so there is nobody to share with.",
  ],

  ["setPublic", noAuth, { pages: ["orders"] }, NO_FILE],
  ["setPublic", files, {}, "Say what to set: pages, read or create."],

  ["importRecords", files, { model: "Order" }, "Give the CSV file with --from, or its text."],
  [
    "importRecords",
    files,
    { model: "Invoice", text: "number\n1\n" },
    'There is no model named "Invoice".',
  ],
  [
    "importRecords",
    files,
    { model: "loan", text: "price\n1\n" },
    "loan is a calculator: it keeps no records to import.",
  ],

  ["removePayment", files, { name: "deposit" }, 'There is no payment named "deposit".'],
  [
    "removePayment",
    files,
    { name: "orderPayment" },
    '"receipt" under outgoing listens to the payment "orderPayment"; remove it first.',
  ],
  [
    "removePayment",
    { ...files, spec: spec + secondMail },
    { name: "orderPayment" },
    '"receipt" and "thanks" under outgoing listen to the payment "orderPayment"; remove them first.',
  ],

  [
    "renameModel",
    files,
    { from: "loan", to: "Loan" },
    "loan is a calculator page, not a kind of record.",
  ],
  ["renameModel", files, { from: "Invoice", to: "Bill" }, 'There is no model named "Invoice".'],
  [
    "renameModel",
    files,
    { from: "Order", to: "order" },
    'Model name "order" must start with a capital letter and use only letters and digits, like "Customer".',
  ],
  ["renameModel", files, { from: "Order", to: "Order" }, "Order is already called that."],
  [
    "renameModel",
    files,
    { from: "Order", to: "Customer" },
    'There is a kind of record named "Customer" already.',
  ],
])("%s refuses in words (%#)", (operation, project, args, message) => {
  expect(applyOperation(project, operation, args)).toMatchObject({ ok: false, message });
});

test("the same project takes each of these operations when nothing is wrong", () => {
  for (const [operation, args] of [
    ["setAdmins", { admins: ["me@shop.ax"] }],
    ["setSignUp", { who: "anyone" }],
    ["setNameChange", { who: "people" }],
    ["setDomains", { domains: ["shop.ax"] }],
    ["setDefaultAccess", { access: "shared" }],
    ["setPublic", { read: ["Order"] }],
    ["importRecords", { model: "Order", text: "number\n1\n" }],
    ["renameModel", { from: "Order", to: "Purchase" }],
  ] as const)
    expect(applyOperation(files, operation, args), operation).toMatchObject({ ok: true });
  const quiet = { ...files, spec: spec.slice(0, spec.indexOf("outgoing:")) };
  expect(applyOperation(quiet, "removePayment", { name: "orderPayment" }).ok).toBe(true);
});
