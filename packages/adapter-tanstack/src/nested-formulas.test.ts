import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { describe, expect, test, vi } from "vitest";
import { listTree, mayLack } from "./formulas.js";
import { generateApp } from "./generate.js";

vi.mock("#/generated/app", () => ({ app: { timeZone: "UTC" } }));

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
const objectOf = (name: string, from = file) =>
  from(`src/generated/${name}.formulas.ts`)
    .match(/^export (const \w+Formulas = \{[\s\S]*?^\};)/m)?.[1]
    ?.replace(/\(r: Row\): number/g, "(r)")
    .replace(/ as number \| undefined/g, "") ?? "";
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

test.each(READS)("$fn gives a customer the sum of its orders' totals", ({ customer }) => {
  expect(customer).toBe(7500);
});

describe("a customer's page", () => {
  // What getIn makes of the record it fetched, run as it is generated.
  const getIn = file("src/generated/customer.server.ts");
  const made = getIn.match(/shownRefs\(viewer, \[(\{ \.\.\.fetched, .*\})\]\)\[0\];/)?.[1];
  const page = new Function("fetched", "orderFormulas", `return ${made};`)(
    load({ id: 1, name: "Ada" }, loadedBy("customer", "getIn")),
    formulas.Order,
  ) as { orders: Row[] };

  test("lists each order with its total and none of the lines it adds up", () => {
    expect(page.orders).toEqual([
      { id: 1, customerId: 1, number: "A", total: 3500 },
      { id: 2, customerId: 1, number: "B", total: 4000 },
    ]);
  });

  test("works the customer's total out again from what it was sent, as its form does", () => {
    expect(formulas.Customer.total(page)).toBe(7500);
  });
});

test("a list is loaded with what its records' totals read, no more, whatever is between", () => {
  const spec = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Shop, timezone: Europe/Mariehamn }
models:
  Region:
    fields:
      name: string!
      customers: Customer[]
      total: { type: money, formula: SUM(customers.net) }
  Customer:
    trash: true
    fields:
      region: Region!
      name: string!
      orders: Order[]
      notes: Note[]
      net: { type: money, formula: "gross * 0.8" }
      gross: { type: money, formula: SUM(orders.total) }
      noted: { type: int, formula: COUNT(notes) }
  Order:
    fields:
      customer: Customer!
      lines: Line[]
      total: { type: money, formula: SUM(lines.amount) }
      counted: { type: int, formula: COUNT(lines) }
  Line:
    trash: true
    window: true
    fields: { order: Order!, amount: money! }
  Note:
    fields: { customer: Customer!, text: string! }
pages:
  regions: { crud: Region }
  customers: { crud: Customer }
`,
  });
  const app = spec.ir as SpecIR;
  const tree = (name: string) =>
    listTree(app.models.find((m) => m.name === name) as SpecIR["models"][number], app);
  // The notes are only counted on the customer, which the region does not read.
  expect(tree("Region")).toEqual({ customers: { orders: { lines: {} } } });
  expect(tree("Customer")).toEqual({ orders: { lines: {} }, notes: {} });
  const region = generateApp(app, {
    smithableVersion: "0.0.0",
    auth,
    content: emptyContent(),
  }).find((f) => f.path === "src/generated/region.server.ts")?.content;
  // Each list as every reader of it takes it: not what is in the trash, and only what is on show.
  expect(region).toContain(
    "with: { customers: { where: (t, { isNull }) => isNull(t.deletedAt), with: { orders: { with: { lines: { where: (t, { and, gt, isNull, lte, or }) => {",
  );
  expect(region).toMatch(/import \{[^}]*requestNow[^}]*\} from "#\/kit\/trace.server";/);
});

test.each(["", "    trash: true\n"])(
  "a parent's sum and count take in only what is paid (%j)",
  (trash) => {
    const paid = validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1
app: { name: Fund, currency: EUR }
models:
  Campaign:
    fields:
      name: string!
      gifts: Gift[]
      raised: { type: money, formula: SUM(gifts.amount) }
      given: { type: int, formula: COUNT(gifts) }
  Gift:
${trash}    fields: { campaign: Campaign!, amount: money! }
payments:
  gift: { on: Gift, amount: amount, when: created, description: "Gift" }
pages:
  campaigns: { crud: Campaign }
  gifts: { crud: Gift }
`,
    }).ir as SpecIR;
    const app = generateApp(paid, { smithableVersion: "0.0.0", auth, content: emptyContent() });
    const read = (path: string) => app.find((f) => f.path === path)?.content ?? "";
    // Every query that loads them, with its own condition run on the rows.
    const wheres = [
      ...read("src/generated/campaign.server.ts").matchAll(
        /with: \{ gifts: \{ where: (\(t, \{[^}]*\}\) => .*?) \} \}/g,
      ),
    ].map((m) => m[1]);
    expect(wheres.length).toBeGreaterThan(1);
    const { campaign } = new Function(
      "F",
      `${objectOf("campaign", read)}\nreturn { campaign: campaignFormulas };`,
    )(F) as { campaign: Record<"raised" | "given", (row: Row) => number> };
    const at = new Date();
    const gifts = [
      { id: 1, amount: 1000, payHeldAt: null, deletedAt: null },
      { id: 2, amount: 500_000, payHeldAt: at, deletedAt: null },
      ...(trash ? [{ id: 3, amount: 70, payHeldAt: null, deletedAt: at }] : []),
    ];
    const drizzle = {
      and: (...all: boolean[]) => all.every(Boolean),
      isNull: (value: unknown) => value == null,
    };
    for (const where of wheres) {
      const fits = new Function(`return ${where};`)() as (t: Row, with_: typeof drizzle) => boolean;
      const row = { id: 1, gifts: gifts.filter((g) => fits(g, drizzle)) };
      expect([campaign.raised(row), campaign.given(row)]).toEqual([1000, 1]);
    }
  },
);

test("a total carried without a value leaves the total over it without one, never 0 from the missing list", () => {
  const trips = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Trips }
models:
  Tour:
    fields:
      name: string!
      trips: Trip[]
      total: { type: decimal, formula: SUM(trips.total) }
      usual: { type: decimal, formula: AVG(trips.total) }
  Trip:
    fields:
      tour: Tour!
      shares: Share[]
      total: { type: decimal, formula: SUM(shares.each) }
  Share:
    fields:
      trip: Trip!
      price: decimal
      people: decimal
      each: { type: decimal, formula: price / people }
pages:
  tours: { crud: Tour }
`,
  }).ir as SpecIR;
  const made = generateApp(trips, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  const plain = (name: string) =>
    objectOf(name, (path) => made.find((f) => f.path === path)?.content ?? "")
      .replace(/\(r\) \| null/g, "(r)")
      .replace(/ as number \| null/g, "");
  const tour = new Function(
    "F",
    `${["share", "trip", "tour"].map(plain).join("\n")}\nreturn tourFormulas;`,
  )(F) as { total(row: Row): number | null; usual(row: Row): number | null };
  const by = (people: number) => ({ shares: [{ price: 10, people }] });
  expect(tour.total({ trips: [by(4), by(5)] })).toBe(4.5);
  expect(tour.total({ trips: [by(4), by(0)] })).toBeNull();
  // As a page has them: each trip's total worked out before, its shares not there.
  expect(tour.total({ trips: [{ total: 2.5 }, { total: 2 }] })).toBe(4.5);
  expect(tour.total({ trips: [{ total: 2.5 }, { total: null }] })).toBeNull();
  // An average does not skip it either: only a number left empty is skipped (T6976).
  expect(tour.usual({ trips: [by(4), by(5)] })).toBe(2.25);
  expect(tour.usual({ trips: [by(4), by(0)] })).toBeNull();
  expect(tour.usual({ trips: [{ total: 2.5 }, { total: null }] })).toBeNull();
});

test("AVG, MIN and MAX skip an empty number, count a real 0, and give the dashboard's figure (T6976)", async () => {
  const shops = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Shops }
models:
  Shop:
    fields:
      name: string!
      visits: Visit[]
      usual: { type: decimal, formula: AVG(visits.score) }
      worst: { type: decimal, formula: MIN(visits.score) }
      best: { type: decimal, formula: MAX(visits.score) }
      all: { type: decimal, formula: SUM(visits.score) }
      guarded: { type: decimal, formula: "IF(COUNT(visits) = 0, 0, AVG(visits.score))" }
  Visit:
    fields:
      shop: Shop!
      score: decimal
pages:
  shops: { crud: Shop }
`,
  }).ir as SpecIR;
  const made = generateApp(shops, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  const code = objectOf("shop", (path) => made.find((f) => f.path === path)?.content ?? "").replace(
    /\(r\) \| null/g,
    "(r)",
  );
  const shop = new Function("F", `${code}\nreturn shopFormulas;`)(F) as Record<
    string,
    (row: Row) => number | null
  >;
  const kit: string = "../templates/src/kit/aggregate.ts";
  const { average } = (await import(kit)) as {
    average: (rows: Row[], value: (row: Row) => unknown) => number | null;
  };
  for (const [scores, usual, worst, best] of [
    [[4, null, 5], 4.5, 4, 5],
    [[4, 0, 5], 3, 0, 5],
    [[4, "", undefined, 5], 4.5, 4, 5],
    [[-3, null], -3, -3, -3],
    [[4, Number.POSITIVE_INFINITY], 4, 4, 4],
    [[null, null], null, null, null],
    [[], null, null, null],
  ] as const) {
    const visits = scores.map((score) => ({ score }));
    const row = { visits };
    expect([shop.usual?.(row), shop.worst?.(row), shop.best?.(row)]).toEqual([usual, worst, best]);
    // An empty text is no stored number: the dashboard reads the column, which holds none.
    const read = visits.map((v) => ({ score: v.score === "" ? null : v.score }));
    expect(average(read, (v) => v.score)).toBe(usual);
  }
  // A sum of nothing is still 0, and a guard still chooses.
  expect(shop.all?.({ visits: [{ score: null }] })).toBe(0);
  expect(shop.guarded?.({ visits: [] })).toBe(0);
});

test("a long chain of formulas that each name the one before twice is walked once (T7004)", () => {
  const chain = Array.from(
    { length: 40 },
    (_, i) => `      f${i + 1}: { type: decimal, formula: "IF(flag, f${i}, f${i})" }`,
  ).join("\n");
  const model = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Chain }
models:
  Item:
    fields:
      name: string!
      flag: bool
      price: decimal!
      f0: { type: decimal, formula: price * 2 }
${chain}
pages:
  items: { crud: Item }
`,
  });
  const spec = model.ir as SpecIR;
  const item = spec.models.find((m) => m.name === "Item") as SpecIR["models"][number];
  const last = item.fields.find((f) => f.name === "f40")?.formula;
  // Each formula named looks its field up once: counted in place of timed. The chain always has a
  // value, or the first of the two names would answer for both.
  let looked = 0;
  const counted = Object.defineProperty({ ...item }, "fields", {
    get: () => {
      looked++;
      return item.fields;
    },
  });
  expect(last && mayLack(last, counted, spec)).toBe(false);
  expect(looked).toBeLessThan(200);
});
