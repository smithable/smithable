import { type AuthIR, type SpecIR, validateAuth, validateSpec, validateUx } from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./index.js";

const { inShort } = (await import("../templates/src/kit/in-short.ts" as string)) as {
  inShort: <T>(all: T[], said: (one: T) => string) => string;
};

test("a list in short says the first three and how many follow (T7337)", () => {
  const said = (...all: string[]) => inShort(all, (one) => `1 × ${one}`);
  expect(said()).toBe("");
  expect(said("Rye")).toBe("1 × Rye");
  expect(said("Rye", "Bun", "Cake")).toBe("1 × Rye, 1 × Bun, 1 × Cake");
  expect(said("Rye", "Bun", "Cake", "Tea")).toBe("1 × Rye, 1 × Bun, 1 × Cake and 1 more");
});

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
outgoing:
  placed: { when: Order created, to: mail, recipient: admin }
`;
const files = (text = SPEC, ux?: string) => {
  const ir = validateSpec({ path: "smithable.yml", text }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\nroles: { admin: all }\npublic: { pages: [menu], create: [Order] }\n".replace(
        ir.pages.some((p) => p.id === "menu") ? "" : /public.*\n/,
        "",
      ),
    },
    ir,
  ).auth as AuthIR;
  const look = ux ? validateUx({ path: "smithable.ux.yml", text: ux }, ir).ux : undefined;
  const all = generateApp(ir, { smithableVersion: "0.0.0", auth, ...(look ? { ux: look } : {}) });
  return (path: string) => String(all.find((f) => f.path === path)?.content ?? "");
};
const LIST = "src/routes/orders/index.tsx";
const MAIL = "src/generated/outgoing.server.ts";

test("an order's mail lists its lines last, and its list shows them after the title", () => {
  const app = files();
  expect(app(MAIL)).toContain('show: ["number","name","phone","email","wanted","lines"]');
  expect(app(MAIL)).toContain("`${r.quantity} × ");
  expect(app(LIST)).toContain('columns={["name", "linesInShort", "number", "phone", "wanted"]}');
  expect(app("src/generated/order.server.ts")).toContain("orderData.withLines(viewer, rows)");
  expect(app("src/kit/in-short.ts")).toContain("inShort");
});

test("a mail and a list that name their own fields keep to them, and read no lines", () => {
  const app = files(
    SPEC.replace("recipient: admin }", "recipient: admin, show: [name] }"),
    "smithableUx: 0.1\npages: { orders: { table: { columns: [number, name] } } }\n",
  );
  expect(app(MAIL)).not.toContain("inShort");
  expect(app(LIST)).not.toContain("linesInShort");
  expect(app("src/generated/order.server.ts")).not.toContain("withLines");
  // An app that takes no orders has no such file.
  expect(files(SPEC.replace(/ {2}menu: .*\n/, ""))("src/kit/in-short.ts")).toBe("");
});

test("a number that counts up is written plain, in the mail and on the page, unless it says how", () => {
  const plain = /"?numberFormat"?: "plain"/;
  expect(files()(MAIL)).toMatch(plain);
  expect(files()("src/generated/order.ts")).toMatch(plain);
  const own = files(SPEC.replace("sequence: true", "sequence: true, numberFormat: 0"));
  expect(own("src/generated/order.ts")).not.toMatch(plain);
});
