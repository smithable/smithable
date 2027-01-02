import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
  validateUx,
} from "@smithable/core";
import { expect, test } from "vitest";
import kiosk from "../../core/src/order.test.ts?raw";
import { generateApp } from "./generate.js";

const spec = /const KIOSK = `([\s\S]*?)`;/.exec(kiosk)?.[1] ?? "";
const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
const auth = validateAuth(
  {
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\nroles: { staff: { pages: all } }\ndefaultRole: staff\npublic: { pages: [menu], read: [Dish], create: [Order] }\n",
  },
  ir,
).auth as AuthIR;
const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
const file = (path: string) => files.find((f) => f.path === path)?.content ?? "";

test("the order page reads the menu as visitors may and sends ids and quantities, never a price", () => {
  const route = file("src/routes/index.tsx");
  expect(route).toContain("const rows = await dishData.list(viewer);");
  expect(route).toContain("const sent = orderSchema.pick(");
  expect(route).toMatch(/quantity: z\.number\(\)\.int\(\)\.min\(LEAST\)\.max\(MOST\)/);
  expect(route).toContain("const LEAST = 1;\nconst MOST = 99;");
  expect(route).toContain(".min(1).max(50)");
  expect(route).toContain('throw new BadInput("order-closed")');
  expect(route).toContain("orderData.create(viewer, data.values as OrderValues, data.lines)");
  expect(files.some((f) => f.path === "src/kit/OrderPage.tsx")).toBe(true);
  // Visitors order here, about themselves.
  // Whoever signs in may be taking someone else's order.
  expect(route).toContain("const { viewer } = Route.useRouteContext();");
  expect(route).toContain("\n      ownDetails={!viewer}\n");
  expect(files.some((f) => f.path === "src/kit/refusal.ts")).toBe(true);
});

test("the order and its lines are one write: each chosen record read as the viewer may, its price copied", () => {
  const data = file("src/generated/order.server.ts");
  expect(data).toContain("lines?: { id: number; quantity: number }[]");
  expect(data).toContain(
    "const item = tx.select().from(schema.dishes).where(and(eq(schema.dishes.id, chosen.id), dishData.readable(viewer))).get();",
  );
  expect(data).toContain(
    "if (item.available === false) throw new Conflict(`sold-out:${item.name}`);",
  );
  expect(data).toMatch(
    /orderLineData\.checkCreate\(tx, viewer, \{ orderId: made\.id, dishId: item\.id, quantity: chosen\.quantity, unitPrice: item\.price \} as never, \["orderId", "dishId"\]\);\n\s+const added = tx\.insert\(schema\.orderLines\)\.values\(\{ \.\.\.checked/,
  );
  expect(data).toContain(
    'number: nextInSequence(tx, "Order.number", tx.select({ n: max(schema.orders.number) })',
  );
});

/** The order page's route for the kiosk with its spec, and its ux file, changed. */
const routeOf = (text: string, ux?: string) => {
  const changed = validateSpec({ path: "smithable.yml", text }).ir as SpecIR;
  const made = generateApp(changed, {
    smithableVersion: "0.0.0",
    auth,
    content: emptyContent(),
    ...(ux ? { ux: validateUx({ path: "smithable.ux.yml", text: ux }, changed).ux } : {}),
  });
  return made.find((f) => f.path === "src/routes/index.tsx")?.content ?? "";
};

test("a wanted time is held to the lead and the hours on the server, and the form is told the earliest", () => {
  const route = file("src/routes/index.tsx");
  expect(route).toContain("const LEAD = 20;");
  expect(route).toContain(
    'wantedRefusal("wanted", wanted, HOURS, now, app.timeZone, LEAD);\n      if (refused) throw new BadInput(refused);',
  );
  expect(route).toContain("earliest: earliestWanted(HOURS, now, app.timeZone, LEAD)");
  // Before anything is written.
  expect(route.indexOf('wantedRefusal("wanted"')).toBeLessThan(route.indexOf("orderData.create("));
  // Without hours or a lead a time asked for is any time.
  const free = routeOf(spec.replace(/ {6}(hours|lead): .*\n/g, ""));
  expect(free).not.toContain("wantedRefusal");
  expect(free).toContain("const HOURS: Hours | undefined = undefined;");
});

test("the order page is given the hours and where the shop is", () => {
  const route = file("src/routes/index.tsx");
  expect(route).toContain("hours={HOURS}");
  expect(route).not.toContain("shop={{");
  const business = { name: "Kiosken", address: "Torget 1\n22100 Mariehamn" };
  const made = generateApp(ir, {
    smithableVersion: "0.0.0",
    auth,
    content: { ...emptyContent(), business },
  }).find((f) => f.path === "src/routes/index.tsx")?.content;
  expect(made).toContain('shop={{ name: "Kiosken", address: "Torget 1\\n22100 Mariehamn" }}');
});

test("the customer is told the lines as they were stored", () => {
  const route = file("src/routes/index.tsx");
  expect(route).toContain(
    ".select({ name: schema.dishes.name, quantity: schema.orderLines.quantity, price: schema.orderLines.unitPrice })",
  );
  expect(route).toContain(".where(eq(schema.orderLines.orderId, placed.id))");
  // Read after the order is placed or found again: what a sent order is remembered by is its id
  // and number alone (once.server.ts).
  expect(route).toContain("return { number: made.number, id: made.id };\n    });");
  expect(route).toContain("return { ...placed, lines };");
});

test("a line's own bounds hold on the page and the server; a line with no quantity is one", () => {
  const bounded = routeOf(
    spec.replace("quantity: int! = 1", "quantity: { type: int!, default: 2, min: 2, max: 12 }"),
  );
  expect(bounded).toContain("const LEAST = 2;\nconst MOST = 12;");
  expect(bounded).toContain("least={LEAST}");
  const one = routeOf(spec.replace("      lead: 20\n", "$&      quantity: none\n"));
  expect(one).toContain("const LEAST = 1;\nconst MOST = 1;");
});

test("the choices come in the order of the model's own list, under the choice field named", () => {
  expect(file("src/routes/index.tsx")).toContain("await dishData.list(viewer);");
  const text = `${spec.trimEnd()}\n  dishes: { crud: Dish }\n`;
  const sorted = routeOf(text, "smithableUx: 0.1\npages:\n  dishes: { table: { sort: -price } }\n");
  expect(sorted).toContain(
    "dishData.list(viewer, undefined, undefined, sql`${schema.dishes.price} is null, ${schema.dishes.price} desc`)",
  );
  expect(file("src/routes/index.tsx")).toContain("section: r.section ?? null");
  expect(routeOf(spec.replace("      lead: 20\n", "$&      group: none\n"))).not.toContain(
    "section: r.section",
  );
});

test("the order insert rechecks private decisions on its transaction, including without a requested time", () => {
  const withOpening = spec
    .replace(
      "models:",
      `models:
  Schedule:
    fields:
      decision: { type: closed | open, default: none }
      start: datetime!
      end: datetime
      message: text`,
    )
    .replace("      into: Order", "      into: Order\n      opening: Schedule");
  const route = routeOf(withOpening);
  expect(route).toContain("state: records.decision, from: records.start");
  expect(route).toContain("until: records.end, note: records.message");
  expect(route).toContain("...takingOrders(db).menu(true)");
  expect(route).toContain(
    'orderData.create(viewer, data.values as OrderValues, data.lines, (tx) => {\n        const refused = takingOrders(tx).refusal("wanted", data.values.wanted)',
  );
  expect(route.match(/check\(pageAccess\["menu"\], viewer\)/g)).toHaveLength(2);
  expect(routeOf(withOpening.replace("lead: 20", "wanted: none"))).toContain(
    "takingOrders(tx).refusal()",
  );
  expect(file("src/routes/index.tsx")).not.toContain("takingOrders");
});
