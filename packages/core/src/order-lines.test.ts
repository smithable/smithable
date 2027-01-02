import { expect, test } from "vitest";
import { applyOperation } from "./apply.js";
import { type AuthIR, validateAuth } from "./auth.js";
import { defaultColumns } from "./columns.js";
import { validateContent } from "./content.js";
import type { ModelIR, OutgoingIR, SpecIR } from "./ir.js";
import { linesMailed, orderOf } from "./order-lines.js";
import { carriesExplained } from "./sections/outgoing/carries.js";
import { validateSpec } from "./spec.js";
import { validateUx } from "./ux.js";

// What was ordered, in short, in an order's mail and in the list of orders (T7337).
const SPEC = `smithable: 0.1
app: { name: Bakery }
models:
  Product:
    fields: { name: string!, price: money!, sold: "OrderLine[]" }
  Order:
    fields:
      number: { type: int!, sequence: true }
      name: string!
      phone: phone!
      email: email
      wanted: datetime!
      lines: OrderLine[]
      total: { type: money, formula: SUM(lines.amount) }
  OrderLine:
    fields:
      order: Order!
      product: Product!
      quantity: int! = 1
      unitPrice: money!
      amount: { type: money, formula: quantity * unitPrice }
pages:
  menu: { route: /, order: { from: Product, into: Order, ask: [name, phone, email, wanted] } }
  orders: { crud: Order }
  products: { crud: Product }
outgoing:
`;
const placed = (more = "", when = "Order created", to = "mail") =>
  `${SPEC}  placed: { when: ${when}, to: ${to}${to === "kitchen" ? "" : ", recipient: admin"}${more} }\n`;
const read = (text: string) => validateSpec({ path: "smithable.yml", text });
const errors = (text: string) =>
  read(text)
    .diagnostics.filter((d) => d.severity === "error")
    .map((d) => d.message);
const auth = (baker: string) => `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
roles:
  admin: all
  baker: { pages: all, read: [${baker}] }
public: { pages: [menu], create: [Order] }
`;
const mailed = (text: string, rules?: AuthIR) => {
  const ir = read(text).ir as SpecIR;
  return linesMailed(ir.outgoing[0] as OutgoingIR, ir, rules)?.lines;
};

test("the order page says which list holds an order's lines, and its mail has them by rule", () => {
  const ir = read(placed()).ir as SpecIR;
  expect(orderOf(ir, "Order")?.lines).toBe("lines");
  expect(orderOf(ir, "Product")).toBeUndefined();
  expect(mailed(placed())).toBe("lines");
  expect(carriesExplained(ir)[0]).toMatch(/wanted, lines\b/);
  // One that names its fields is as it says, and a deleted order has no lines left to say.
  expect(mailed(placed(", show: [name, total]"))).toBeUndefined();
  expect(mailed(placed(", show: [name, lines, total]"))).toBe("lines");
  expect(mailed(placed(", show: none"))).toBeUndefined();
  expect(mailed(placed("", "Order deleted"))).toBeUndefined();
  expect(mailed(placed("", "Order created", "push"))).toBeUndefined();
  expect(mailed(placed("", "Order created", "kitchen"))).toBeUndefined();
  expect(mailed(placed("", "Product created"))).toBeUndefined();
});

test("a mail may name an order's lines, and no other list, call or deleted order may", () => {
  expect(errors(placed(", show: [name, lines]"))).toEqual([]);
  expect(errors(placed(", show: [name, sold]", "Product created"))).toEqual([
    'The outgoing entry "placed": Product.sold lists other records, so it cannot be shown.',
  ]);
  for (const text of [
    placed(", show: [name, lines]", "Order created", "push"),
    placed(", show: [name, lines]", "Order created", "kitchen"),
    placed(", show: [name, lines]", "Order deleted"),
    // Without the order page nothing says what the lines are.
    placed(", show: [name, lines]").replace(/ {2}menu: .*\n/, ""),
  ])
    expect(errors(text).join()).toMatch(/Order\.lines .*cannot be shown/);
});

test("a role that may not read the lines or what was ordered is not told them", () => {
  const baker = (more = "") => placed(more).replace("recipient: admin", "recipient: baker");
  const rules = (text: string, may: string) =>
    validateAuth({ path: "smithable.auth.yml", text: auth(may) }, read(text).ir as SpecIR);
  const all = "Order, OrderLine, Product";
  expect(mailed(baker(), rules(baker(), all).auth)).toBe("lines");
  expect(mailed(baker(), rules(baker(), "Order, Product").auth)).toBeUndefined();
  expect(mailed(baker(), rules(baker(), "Order, OrderLine").auth)).toBeUndefined();
  const refused = (more: string, may: string) =>
    rules(baker(more), may).diagnostics.filter((d) => d.code === "recipient-cannot-read");
  expect(refused(", show: [name, lines]", all)).toEqual([]);
  expect(refused(", show: [name, lines]", "Order, Product")).toMatchObject([{ severity: "error" }]);
  expect(refused("", "Order, Product")).toEqual([]);
  const said = (may: string) =>
    validateContent(
      {
        path: "smithable.content.yml",
        text: 'smithableContent: 0.1\noutgoing: { placed: { text: "{lines}" } }\n',
      },
      read(baker()).ir as SpecIR,
      undefined,
      rules(baker(), may).auth,
    )
      .diagnostics.filter((d) => d.severity === "error")
      .map((d) => d.message);
  expect(said(all)).toEqual([]);
  expect(said("Order, Product").join()).toContain("may not read OrderLine and Product both");
});

test("the list of orders has the lines after the title, and its columns may name them alone", () => {
  const ir = read(placed()).ir as SpecIR;
  const order = ir.models.find((m) => m.name === "Order") as ModelIR;
  expect(defaultColumns(order, "lines")).toEqual(["name", "lines", "number", "phone", "wanted"]);
  expect(defaultColumns(order)).not.toContain("lines");
  const columns = (names: string, page = "orders") =>
    validateUx(
      {
        path: "smithable.ux.yml",
        text: `smithableUx: 0.1\npages: { ${page}: { table: { columns: [${names}] } } }\n`,
      },
      ir,
    ).diagnostics.filter((d) => d.severity === "error");
  expect(columns("number, lines, total")).toEqual([]);
  expect(columns("name, sold", "products")).toHaveLength(1);
});

test("the operations name the lines as the spec does", () => {
  const files = { spec: placed() };
  const shown = applyOperation(files, "setOutgoingBody", {
    outgoing: "placed",
    show: ["name", "lines"],
  });
  expect(shown.ok && shown.files.spec).toMatch(/show: \[ ?name, lines ?\]/);
  const added = (show: string[], to = "mail", when = "Order created") =>
    applyOperation(files, "addOutgoing", {
      outgoing: "told",
      when,
      to,
      recipient: "admin",
      show,
    }).ok;
  expect(added(["lines"])).toBe(true);
  expect(added(["sold"], "mail", "Product created")).toBe(false);
  expect(added(["lines"], "push")).toBe(false);
});
