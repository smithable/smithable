import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

// A sum over a list's computed field that itself sums a list: a customer's orders, their lines.
// These tests have no database: the generated formulas are run on a record holding what the
// generated query's own `with` loads, no more, as Drizzle gives it.
const ir = validateSpec({
  path: "smithable.yml",
  text: `smithable: 0.1
app: { name: Shop }
models:
  Customer:
    fields:
      name: string!
      orders: Order[]
      total: { type: money, formula: SUM(orders.total) }
  Order:
    fields:
      customer: Customer!
      number: string!
      lines: Line[]
      total: { type: money, formula: SUM(lines.amount) }
  Line:
    fields: { order: Order!, amount: money! }
pages:
  customers: { crud: Customer }
  orders: { crud: Order }
`,
}).ir as SpecIR;
const auth = validateAuth(
  {
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\n",
  },
  ir,
).auth as AuthIR;
const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
const file = (path: string) => files.find((f) => f.path === path)?.content ?? "";

type Row = Record<string, unknown>;
type With = Record<string, true | { with?: With }>;

const kit: string = "../templates/src/kit/formula.ts";
const { F } = (await import(kit)) as { F: unknown };
/** A model's generated formulas object, without its types. */
const objectOf = (name: string) =>
  file(`src/generated/${name}.formulas.ts`)
    .match(/^export (const \w+Formulas = \{[\s\S]*?^\};)/m)?.[1]
    ?.replace(/\(r: Row\): number/g, "(r)") ?? "";
const formulas = new Function(
  "F",
  `${objectOf("order")}\n${objectOf("customer")}
return { Order: orderFormulas, Customer: customerFormulas };`,
)(F) as Record<"Order" | "Customer", { total(row: Row): number }>;

/** The `with` of a generated data function; whoever reads may read every record here. */
function loadedBy(model: string, fn: string): With {
  const code = file(`src/generated/${model}.server.ts`);
  const body = code.slice(code.search(new RegExp(`^ {2}(async )?${fn}\\(`, "m")));
  const found = body.match(/^ {6}with: (\{.*\}),$/m)?.[1];
  if (!found) throw new Error(`${fn} of ${model} loads no lists`);
  const everyone = { readable: () => undefined };
  return new Function("orderData", "lineData", "viewer", `return ${found};`)(
    everyone,
    everyone,
    null,
  ) as With;
}

// Money in cents, as stored.
const lines = [
  { id: 1, orderId: 1, amount: 1000 },
  { id: 2, orderId: 1, amount: 2500 },
  { id: 3, orderId: 2, amount: 4000 },
];
const orders = [
  { id: 1, customerId: 1, number: "A" },
  { id: 2, customerId: 1, number: "B" },
];
const related: Record<string, (id: unknown) => Row[]> = {
  orders: (id) => orders.filter((o) => o.customerId === id),
  lines: (id) => lines.filter((l) => l.orderId === id),
};
/** The record with the lists `asked` names, and theirs only where it names them too. */
const load = (row: Row, asked: With): Row => {
  const loaded = { ...row };
  for (const [name, how] of Object.entries(asked)) {
    const nested = (how !== true && how.with) || {};
    // What is not a list is a reference (an order's customer), which no total here reads.
    const rows = related[name]?.(row.id);
    if (rows) loaded[name] = rows.map((r) => load(r, nested));
  }
  return loaded;
};

// Worked out here and not in the tests, so that only the sum itself can be what fails below.
const READS = ["listIn", "page", "getIn"].map((fn) => ({
  fn,
  order: formulas.Order.total(load(orders[0] as Row, loadedBy("order", fn))),
  customer: formulas.Customer.total(load({ id: 1, name: "Ada" }, loadedBy("customer", fn))),
}));

test.each(READS)("$fn gives an order the sum of its lines", ({ order }) => {
  expect(order).toBe(3500);
});

// Known to fail: the customer's queries load the orders without their lines, so each order's
// total is 0 and so is the customer's, with no error. Once this is mended the test says so:
// take `.fails` away then.
test.fails.each(READS)("$fn gives a customer the sum of its orders' totals", ({ customer }) => {
  expect(customer).toBe(7500);
});
