import { expect, test } from "vitest";
import type { Assumption } from "./draft.js";
import { draftProjectByOperations } from "./draft-operations.js";
import type { Provider } from "./provider.js";
import { visitorsUntold } from "./visitor-mail.js";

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
const opens: Assumption = {
  part: "visitors",
  question: "Does ordering need an account?",
  chosen: "No, anyone may order",
  options: ["Yes"],
};
/** What the model was told. */
let asked = "";
async function drafted(operations: object[], assumptions = [opens]) {
  const provider = {
    name: "fake",
    complete: async ({ system }: { system: string }) => {
      asked = system;
      return {
        text: JSON.stringify({ operations, assumptions }),
        model: "fake",
        inputTokens: 1,
        outputTokens: 1,
      };
    },
  } as unknown as Provider;
  const draft = await draftProjectByOperations({
    description: "A bakery's order form, paid in the shop.",
    providers: [provider],
  });
  if (draft.kind !== "draft") throw new Error(draft.message);
  return draft;
}

const line = {
  part: "visitors",
  question: "E-mail in this app, whatever else is said here",
  chosen:
    "A visitor who sends an order does not get the mail “Order received”. It goes only for an order that somebody signed in adds. When a visitor sends such a one, the app does not write to the address typed on it, so that nobody can make it write to a stranger.",
  options: [],
};

test("a draft says last of a mail its visitors never get that they do not, and keeps it for the staff's own (T7337)", async () => {
  const draft = await drafted(bakery());
  for (const entry of ["orderPlaced:", "orderReceived:", "orderReady:"])
    expect(draft.files["smithable.yml"]).toContain(entry);
  // Of the three mails only the one to the address a visitor typed, when they typed it.
  expect(draft.assumptions).toEqual([opens, line]);
});

test("where the model promises the mail all the same, the app's own line comes after it and says that it holds", async () => {
  const promise: Assumption = {
    part: "visitors",
    question: "Does the customer hear from us?",
    chosen: "Yes, they get a confirmation by e-mail",
    options: ["No"],
  };
  const draft = await drafted(bakery(), [promise, opens]);
  expect(draft.assumptions).toEqual([promise, opens, line]);
});

test("the guidance turns a mail that was asked for to a moment it is sent at, and asks for none of its own", async () => {
  await drafted(bakery());
  const said = asked.slice(asked.indexOf("When a visitor adds a record"));
  expect(said).toMatch(
    /^When a visitor adds a record, the app does not mail the address typed on it:[^.]* where the description asks that they are told, [^.]*\. Add no mail that the description does not ask for\./,
  );
});

test("two such mails are told of in one line", () => {
  const spec = `smithable: 0.1
app: { name: A }
models:
  Order: { fields: { name: string!, email: email } }
  Enquiry: { fields: { name: string!, email: email } }
pages: { orders: { crud: Order }, enquiries: { crud: Enquiry } }
outgoing:
  orderReceived: { when: Order created, to: mail, recipient: email }
  thanks: { when: Enquiry created, to: mail, recipient: email }
`;
  const [said, ...more] = visitorsUntold({ spec }, []);
  expect(more).toEqual([]);
  expect(said?.chosen).toMatch(
    /^A visitor who sends an order does not get the mail “Order received”\. A visitor who sends an enquiry does not get the mail “Thanks”\. When a visitor/,
  );
});

test("a mail on an order held for its payment goes once it is paid, and the line does not speak of it", () => {
  const spec = `smithable: 0.1
app: { name: A, currency: EUR }
models:
  Order: { fields: { name: string!, email: email, total: money } }
  Enquiry: { fields: { name: string!, email: email } }
pages: { orders: { crud: Order }, enquiries: { crud: Enquiry } }
payments:
  pay: { on: Order, when: created, amount: total }
outgoing:
  orderReceived: { when: Order created, to: mail, recipient: email }
  thanks: { when: Enquiry created, to: mail, recipient: email }
`;
  expect(visitorsUntold({ spec }, []).map(({ chosen }) => chosen)).toEqual([
    "A visitor who sends an enquiry does not get the mail “Thanks”. When a visitor sends such a one, the app does not write to the address typed on it, so that nobody can make it write to a stranger.",
  ]);
});

test("where only people who sign in add one, the draft's choices are its own", async () => {
  const draft = await drafted(bakery(false));
  expect(draft.files["smithable.yml"]).toContain("orderReceived:");
  expect(draft.assumptions).toEqual([opens]);
});

test("a text message is no mail, and a spec or an auth file that does not hold says nothing", () => {
  const spec = (to: string) =>
    `smithable: 0.1\napp: { name: A }\nmodels: { Order: { fields: { name: string!, email: email, phone: phone } } }\npages: { orders: { crud: Order } }\noutgoing: { got: { when: Order created, ${to} } }\n`;
  const mail = spec("to: mail, recipient: email");
  expect(visitorsUntold({ spec: mail }, [])).toHaveLength(1);
  expect(visitorsUntold({ spec: spec("to: sms, recipient: phone") }, [])).toEqual([]);
  expect(visitorsUntold({ spec: mail, auth: "smithableAuth: 9" }, [opens])).toEqual([opens]);
  expect(visitorsUntold({ spec: "smithable: 9" }, [opens])).toEqual([opens]);
});
