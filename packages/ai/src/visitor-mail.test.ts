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
async function drafted(operations: object[]) {
  const provider = {
    name: "fake",
    complete: async () => ({
      text: JSON.stringify({ operations, assumptions: [opens] }),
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

test("a draft says first of a mail its visitors never get that they do not, and keeps it for the staff's own (T7337)", async () => {
  const draft = await drafted(bakery());
  for (const entry of ["orderPlaced:", "orderReceived:", "orderReady:"])
    expect(draft.files["smithable.yml"]).toContain(entry);
  // Of the three mails only the one to the address a visitor typed, when they typed it.
  expect(draft.assumptions).toEqual([
    {
      part: "visitors",
      question: "Does a visitor who sends an order get the mail “Order received”?",
      chosen:
        "No. When a visitor sends one, the app does not write to the address typed on it, so that nobody can make it write to a stranger. The mail goes only for an order that somebody signed in adds.",
      options: [],
    },
    opens,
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
