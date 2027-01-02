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

test("an address the visitor did not type is not told of: on a related record, or the app's own", () => {
  const read = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Hall }
models:
  Customer: { fields: { name: string!, email: email } }
  Guest: { fields: { contact: email, visit: Visit! } }
  Visit:
    fields:
      title: string!
      email: email
      desk: { type: email, by: app, default: desk@example.test }
      customer: Customer
      guests: "Guest[]"
pages: { visits: { crud: Visit } }
outgoing:
  typed: { when: Visit created, to: mail, recipient: email }
  related: { when: Visit created, to: mail, recipient: customer.email }
  listed: { when: Visit created, to: mail, recipient: guests.contact }
  own: { when: Visit created, to: mail, recipient: desk }
`,
  });
  expect(read.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  if (!read.ir) throw new Error("spec");
  expect(names(read.ir, "public: { create: [Visit] }")).toEqual(["Visit typed"]);
});

test("a record owned by an address is told of as any other: what was typed, never what the app filled in", () => {
  const read = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Hall }
models:
  Wish: { ownedBy: email, fields: { title: string!, email: email! } }
  Call: { ownedBy: desk, fields: { title: string!, desk: { type: email, by: app, default: desk@example.test } } }
pages: { wishes: { crud: Wish }, calls: { crud: Call } }
outgoing:
  thanks: { when: Wish created, to: mail, recipient: owner }
  noted: { when: Call created, to: mail, recipient: owner }
`,
  });
  expect(read.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  if (!read.ir) throw new Error("spec");
  expect(names(read.ir, "public: { create: [Wish, Call] }")).toEqual(["Wish thanks"]);
});
