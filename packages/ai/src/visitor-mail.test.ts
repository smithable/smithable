import { expect, test } from "vitest";
import { draftProjectByOperations } from "./draft-operations.js";
import type { Provider } from "./provider.js";
import { promisesVisitorMail } from "./visitor-mail.js";

test.each([
  // As a first draft of a bakery said it (T7330, B16).
  "The owner (admin), and the customer gets a confirmation with the pickup time if they give an email",
  "Customers receive an email with their order",
  "Yes, a confirmation email to the customer",
  "The staff get a mail for each order, and the visitor is sent a confirmation",
  "We email the customer a copy",
  "Whoever orders gets a mail",
  "Kunden får en bekräftelse via e-post",
  "Ett mejl till kunden",
])("a promise of mail to a visitor: %s", (text) => {
  expect(promisesVisitorMail(text)).toBe(true);
});

test.each([
  "The administrators get a mail for each new order",
  "When a customer orders, the administrators get a mail",
  "When a customer orders, you get an email",
  "A mail to the owner for each customer order",
  "The customer gets no mail",
  "No confirmation by mail to the customer",
  "The customer does not get an email",
  // Sent by the staff's own step: this one goes.
  "The customer gets an email when the order is ready",
  "A mail to the customer when you decline the order",
  "Customers leave their email and phone",
  "Anyone may order without an account",
  "Kunden får ett mejl när beställningen är klar",
  "Customers get a confirmation on screen",
  "Kunden får en bekräftelse på sidan",
])("no such promise: %s", (text) => {
  expect(promisesVisitorMail(text)).toBe(false);
});

const bakery = (open = true) => [
  { op: "setApp", args: { name: "Kringlan" } },
  {
    op: "addModel",
    args: {
      model: "Order",
      fields: { name: "string!", email: "email", status: { type: "new | ready", by: "app" } },
    },
  },
  { op: "addPage", args: { page: "orders", model: "Order" } },
  { op: "addLandingPage", args: { page: "home" } },
  ...(open
    ? [{ op: "addSection", args: { page: "home", section: "contact", form: "Order" } }]
    : []),
  { op: "setPublic", args: { pages: ["home"], ...(open ? { create: ["Order"] } : {}) } },
  {
    op: "addAction",
    args: { action: "ready", on: "Order", when: { status: "new" }, set: { status: "ready" } },
  },
  {
    op: "addOutgoing",
    args: { outgoing: "orderPlaced", when: "Order created", recipient: "admin" },
  },
  {
    op: "addOutgoing",
    args: { outgoing: "orderReceived", when: "Order created", recipient: "email" },
  },
  { op: "addOutgoing", args: { outgoing: "orderReady", when: "ready", recipient: "email" } },
];
const who = {
  part: "app",
  question: "Who is told of a new order?",
  chosen: "The owner (admin), and the customer gets a confirmation if they give an email",
  options: ["Only the owner"],
};
const opens = {
  part: "visitors",
  question: "Does ordering need an account?",
  chosen: "No, anyone may order",
  options: ["Yes", "Yes, and the customer gets a mail"],
};
async function drafted(operations: object[], assumptions: object[]) {
  const provider = {
    name: "fake",
    complete: async () => ({
      text: JSON.stringify({ operations, assumptions }),
      model: "fake",
      inputTokens: 1,
      outputTokens: 1,
    }),
  } as unknown as Provider;
  const draft = await draftProjectByOperations({
    description: "A bakery's order form, paid in the shop.",
    providers: [provider],
  });
  if (draft.kind !== "draft") throw new Error(draft.message);
  return draft;
}

test("a draft promises no mail its visitors would never get, and keeps the one the staff's orders send (T7337)", async () => {
  const draft = await drafted(bakery(), [who, opens]);
  const spec = draft.files["smithable.yml"] ?? "";
  for (const entry of ["orderPlaced:", "orderReceived:", "orderReady:"])
    expect(spec).toContain(entry);
  // What is so stands in the promise's place, and no other answer offers it.
  expect(draft.assumptions?.map((a) => a.question)).toEqual([
    opens.question,
    "Does a visitor get a mail about what they send in?",
  ]);
  expect(draft.assumptions?.[0]?.options).toEqual(["Yes"]);
  expect(draft.assumptions?.[1]?.chosen).toMatch(
    /^No\..* only for what somebody signed in adds\.$/,
  );
});

test("where only people who sign in add one, the choice stays", async () => {
  const draft = await drafted(bakery(false), [who]);
  expect(draft.files["smithable.yml"]).toContain("orderReceived:");
  expect(draft.assumptions).toEqual([who]);
});

test("beside a form open to visitors, a promise about what people add signed in stays", async () => {
  const mixed = [
    ...bakery(false),
    { op: "addModel", args: { model: "Enquiry", fields: { name: "string!", email: "email!" } } },
    { op: "addPage", args: { page: "enquiries", model: "Enquiry" } },
    { op: "addSection", args: { page: "home", section: "contact", form: "Enquiry" } },
    { op: "setPublic", args: { pages: ["home"], create: ["Enquiry"] } },
  ];
  const order = { ...who, chosen: "Customers receive an email with their order", options: [] };
  const screen = { ...opens, chosen: "Customers get a confirmation on screen", options: [] };
  const enquiry = { ...who, chosen: "The customer gets a confirmation of their enquiry by email" };
  expect((await drafted(mixed, [order, screen])).assumptions).toEqual([order, screen]);
  // The one about the enquiry is never kept: it goes, and what is so is said.
  const draft = await drafted(mixed, [order, enquiry]);
  expect(draft.assumptions?.map((a) => a.chosen)).toEqual([
    order.chosen,
    expect.stringMatching(/^No\..*came in\.$/),
  ]);
});
