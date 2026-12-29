import { stripTypeScriptTypes } from "node:module";
import { generateApp } from "@smithable/adapter-tanstack";
import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";

// What an action makes or puts back passes what the ordinary way passes: a record that is paid for
// when it is made (docs/design/payments.md §4.7), and a file that waits for review
// (docs/design/file-review.md). The generated functions themselves are run, on stand-ins.
const spec = validateSpec({
  path: "smithable.yml",
  text: `smithable: 0.1
app: { name: Shop, currency: EUR }
models:
  Customer:
    fields: { name: string!, logo: picture }
    trash: true
    review: [logo]
  Order:
    fields: { name: string!, total: money!, customer: Customer, lines: "Line[]" }
  Line:
    fields: { order: Order!, item: string! }
actions:
  again: { on: Order, copy: {} }
  orderFor: { on: Customer, add: { Order: { name: name, total: 10 } } }
  joinOrders: { merge: Order, into: new }
  splitOrder: { split: Order, move: lines }
  joinCustomers: { merge: Customer }
pages:
  customers: { crud: Customer, actions: [orderFor, joinCustomers] }
  orders: { crud: Order, actions: [again, joinOrders, splitOrder] }
  moderation: { review: all }
payments:
  orderPayment: { on: Order, amount: total, when: created }
`,
});
const ir = spec.ir as SpecIR;
const auth = validateAuth(
  {
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nroles:\n  admin: all\n  member: { pages: all, create: all, write: [Customer, Line], delete: [Customer], actions: all }\n",
  },
  ir,
).auth as AuthIR;
const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
const file = (end: string) => files.find((f) => f.path.endsWith(end))?.content ?? "";
const run = <T>(code: string, given: Record<string, unknown>) =>
  new Function(...Object.keys(given), `return ${stripTypeScriptTypes(code)}`)(
    ...Object.values(given),
  ) as T;

test("the spec is a valid one", () => {
  expect(spec.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
});

class AccessDenied extends Error {
  constructor(_signedIn: boolean, why?: string) {
    super(why);
  }
}

test("a record paid for when it is made is made unpaid only by the app and those who change everyone's", () => {
  const data = file("/order.server.ts");
  const member = /\n {2}(checkCreate\([\s\S]*?\n {2}\}),/.exec(data)?.[1] as string;
  const { checkCreate } = run<{
    checkCreate(tx: unknown, viewer: unknown, given: object, holds?: boolean): object;
  }>(`({ ${member} })`, {
    AccessDenied,
    w: { paidWhenMade: (label: string) => `${label} is paid for` },
    orderAccess: { write: { roles: ["admin"] } },
    checkReferences: () => {},
    // Its required values are value-given-runtime.test.ts's.
    valueGiven: () => {},
    REQUIRED: {},
  });
  const made = { name: "One", total: 10 };
  for (const viewer of [{ role: "member" }, null])
    expect(() => checkCreate({}, viewer, made)).toThrow("Order is paid for");
  for (const viewer of [{ role: "admin" }, { role: "app", system: true }])
    expect(checkCreate({}, viewer, made)).toEqual(made);
  // The ordinary create has held it, or asked for the payment.
  expect(checkCreate({}, { role: "member" }, made, true)).toEqual(made);
  expect(data).toContain("values = orderData.checkCreate(tx, viewer, values, true);");
});

test("a copy, an added record, a combine and a split are all checked as made without a payment", () => {
  for (const name of ["again", "order-for", "join-orders", "split-order"]) {
    const code = files
      .filter((f) => f.path.includes("/generated/") && f.path.includes(`/${name}`))
      .map((f) => f.content)
      .join("\n");
    expect(code, name).toContain("orderData.checkCreate(tx, viewer, ");
    expect(code, name).not.toMatch(/orderData\.checkCreate\(.*, true\)/);
  }
});

test("a file that a merge replaced waits for review again once the merge is undone", () => {
  const code = /\nfunction unmerge\([\s\S]*?\n\}\n/.exec(
    file("/customer.server.ts"),
  )?.[0] as string;
  const queued: unknown[][] = [];
  const chain = (row: unknown): unknown =>
    new Proxy(() => {}, {
      get: (_t, key) => (key === "get" ? () => row : () => chain(row)),
    });
  const kept = { id: 1, name: "A", logo: { file: "second.png" } };
  const back = { ...kept, logo: { file: "first.png" } };
  const rows = [
    {
      details: {
        into: 1,
        moved: [],
        cleared: [],
        trashed: [],
        before: { logo: back.logo },
        after: { logo: kept.logo },
        trashedAt: 5,
      },
    },
    kept,
  ];
  const any = new Proxy({}, { get: (): unknown => any });
  const unmerge = run<(...a: unknown[]) => number>(`(${code})`, {
    schema: any,
    customers: any,
    ...Object.fromEntries(["and", "eq", "desc", "isNull"].map((k) => [k, () => undefined])),
    allows: () => true,
    customerAccess: { write: {} },
    revived: (_like: unknown, value: unknown) => value,
    // What a paid record keeps is the generated app's own test's.
    paidMoves: () => [],
    paidAmount: () => [],
    queueReviews: (...a: unknown[]) => queued.push(a.slice(1)),
  });
  const viewer = { id: "bob", role: "member" };
  const tx = { select: () => chain(rows.shift()), update: () => chain(back) };
  expect(unmerge(tx, viewer, 2, new Date(5), [], [])).toBe(0);
  expect(queued).toEqual([[viewer, 1, kept, back]]);
});

test("the app's own access tests expect the same: who has to pay is refused, admins are not", () => {
  const tests = file("/access.test.ts");
  const of = (action: string, role: string) => {
    const block = tests.slice(tests.indexOf(`describe("the ${action} action"`));
    return block.slice(block.indexOf(`test("${role}"`)).split("\n  });")[0];
  };
  for (const action of ["again", "orderFor"]) {
    expect(of(action, "admin")).toContain("toEqual({ others: true, own: true })");
    expect(of(action, "member")).toContain("toEqual({ others: false, own: false })");
  }
  expect(of("joinOrders", "admin")).toContain(".toBe(true)");
  expect(of("joinOrders", "member")).toContain(".toBe(false)");
  // A merge into one of the picked makes nothing: as before.
  expect(of("joinCustomers", "member")).toContain(".toBe(true)");
});
