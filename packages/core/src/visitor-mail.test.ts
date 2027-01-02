import { expect, test } from "vitest";
import { validateAuth } from "./auth.js";
import { validateSpec } from "./spec.js";
import { untoldVisitors } from "./visitor-mail.js";

const ir = (more = "") => {
  const read = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Bakery, currency: EUR }
models:
  Order:
    fields:
      name: string!
      email: email
      phone: phone
      customer: User
      status: { type: new | ready, default: new, by: app }
      total: money
pages:
  orders: { crud: Order }
actions:
  ready: { on: Order, when: { status: new }, set: { status: ready } }
outgoing:
  placed: { when: Order created, to: mail, recipient: admin }
  received: { when: Order created, to: mail, recipient: email }
  texted: { when: Order created, to: sms, recipient: phone }
  assigned: { when: Order created, to: mail, recipient: customer }
  moved: { when: Order changed, to: mail, recipient: email }
  packed: { when: ready, to: mail, recipient: email }
  shop: { when: Order created, to: till }
${more}`,
  }).ir;
  if (!read) throw new Error("spec");
  return read;
};
const auth = (text: string, of = ir()) => {
  const read = validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\nroles: { admin: {} }\n${text}`,
    },
    of,
  );
  if (!read.auth) throw new Error(JSON.stringify(read.diagnostics));
  return read.auth;
};
const names = (of: ReturnType<typeof ir>, text: string) =>
  untoldVisitors(of, auth(text, of)).map(({ entry, model }) => `${model.name} ${entry.name}`);

test("a new record's mail or text to what a visitor typed is never sent; the staff's own are", () => {
  expect(names(ir(), "public: { create: [Order] }")).toEqual(["Order received", "Order texted"]);
  // Only people who sign in add one: theirs is sent.
  expect(names(ir(), "")).toEqual([]);
  // No auth file: nobody signs in, so everyone is a visitor.
  expect(untoldVisitors(ir(), undefined)).toHaveLength(2);
});

test("a record held for its payment is told of by the app once it is paid: its mail goes", () => {
  const paid = ir("payments:\n  pay: { on: Order, when: created, amount: total }\n");
  expect(paid.models[0]?.heldByPayment).toBe(true);
  expect(names(paid, "public: { create: [Order] }")).toEqual([]);
});
