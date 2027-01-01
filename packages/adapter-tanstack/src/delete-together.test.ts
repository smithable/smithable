// Deleting a record that others point to (docs/design/delete-together.md): the generated data
// modules count what points to it, refuse with the facts, trash the group together with one
// mark, restore and remove it together, and the trash view shows the group.
import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

const spec = (shipment: string) => `smithable: 0.1
app: { name: Shop }
models:
  Customer:
    trash: true
    fields:
      name: string!
      orders: Order[]
  Order:
    trash: true
    fields:
      number: string!
      customer: Customer!
      lines: OrderLine[]
  OrderLine:
    trash: true
    fields:
      order: Order!
      quantity: int!
  Shipment:
    ${shipment}
    fields:
      line: OrderLine!
      carrier: string
  Note:
    fields:
      text: text!
      customer: Customer
pages:
  customers: { crud: Customer }
  orders: { crud: Order }
  team: { users: manage }
`;
const generate = (shipment: string) => {
  const ir = validateSpec({ path: "smithable.yml", text: spec(shipment) }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\napi: { models: all }\n",
    },
    ir,
  ).auth as AuthIR;
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  return (path: string) => files.find((f) => f.path === path)?.content ?? "";
};

test("a root counts what points to it, directly and one join deep, and names the deeper", () => {
  const customer = generate("trash: true")("src/generated/customer.server.ts");
  expect(customer).toContain("function usedBy(tx: Tx, id: number, title: string)");
  expect(customer).toContain(
    '{ model: "Order", label: orderUi.label, plural: orderUi.pluralLabel, from: "Customer", depth: 1, count: tx.select({ n: count() }).from(schema.orders).where(and(eq(schema.orders.customerId, id), isNull(schema.orders.deletedAt))).get()?.n ?? 0 }',
  );
  expect(customer).toContain(
    "depth: 2, count: tx.select({ n: count() }).from(schema.orderLines).innerJoin(schema.orders, eq(schema.orderLines.orderId, schema.orders.id)).where(and(eq(schema.orders.customerId, id), isNull(schema.orders.deletedAt), isNull(schema.orderLines.deletedAt))).get()?.n ?? 0 }",
  );
  expect(customer).toContain('from: "OrderLine", depth: 3, count: null }');
  expect(customer).toContain(
    '{ model: "Note", label: noteUi.label, plural: noteUi.pluralLabel, count: tx.select({ n: count() }).from(schema.notes).where(and(eq(schema.notes.customerId, id))).get()?.n ?? 0 }',
  );
  expect(customer).toContain(
    'return { id, title, model: "Customer", label: customerUi.label, with: with_, loose, together: true, missing: [] };',
  );
});

test("the group goes to the trash together, with one mark, and comes back and goes for good together", () => {
  const file = generate("trash: true");
  const customer = file("src/generated/customer.server.ts");
  expect(customer).toContain(
    "async remove(viewer: Viewer | null, id: number, together = false, seen?: number)",
  );
  expect(customer).toContain(
    "if (used && !together) throw new Conflict(`in-use:${JSON.stringify(used)}`);",
  );
  // Level by level: the orders that point to the customer, then the lines of those orders.
  expect(customer).toContain("const tag = `Customer:${id}`;");
  expect(customer).toContain(
    "orderData.trashWith(tx, viewer, eq(schema.orders.customerId, id), tag, when);",
  );
  expect(customer).toContain(
    "orderLineData.trashWith(tx, viewer, inArray(schema.orderLines.orderId, tx.select({ id: schema.orders.id }).from(schema.orders).where(eq(schema.orders.deletedWith, tag))), tag, when);",
  );
  expect(customer).toContain(
    "shipmentData.trashWith(tx, viewer, inArray(schema.shipments.lineId, tx.select({ id: schema.orderLines.id }).from(schema.orderLines).where(eq(schema.orderLines.deletedWith, tag))), tag, when);",
  );
  // Restoring the root restores the group; removing it for good removes the group first, deepest first.
  expect(customer).toContain("orderData.restoreWith(tx, viewer, `Customer:${row.id}`);");
  expect(customer).toContain("shipmentData.restoreWith(tx, viewer, `Customer:${row.id}`);");
  // In one transaction, each record checked for the viewer's delete right (T817).
  const erase = customer.slice(
    customer.indexOf("eraseIn(tx: Tx, viewer: Viewer | null, app: boolean"),
  );
  expect(erase.indexOf("shipmentData.eraseIn(")).toBeLessThan(
    erase.indexOf("orderLineData.eraseIn("),
  );
  expect(erase.indexOf("orderLineData.eraseIn(")).toBeLessThan(erase.indexOf("orderData.eraseIn("));
  expect(erase).toContain(
    "after.push(...orderData.eraseIn(tx, viewer, app, tx.select({ id: schema.orders.id }).from(schema.orders).where(and(isNotNull(schema.orders.deletedAt), inArray(schema.orders.customerId, ids))).all().map((r) => r.id)));",
  );
  expect(erase).toContain(
    "inArray(schema.orderLines.orderId, db.select({ id: schema.orders.id }).from(schema.orders).where(inArray(schema.orders.customerId, ids)))",
  );
  // The trash view: how many went with a root; a member names its root and is not restored alone.
  expect(customer).toContain("withCount: withCount.get(`Customer:${row.id}`) ?? 0");
  const order = file("src/generated/order.server.ts");
  expect(order.match(/customerData\.scoped\(viewer\)/g)).toHaveLength(2);
  expect(order).toContain('import { customerUi } from "./customer";');
  expect(order.match(/else \$\{customerUi\.label\} end/g)).toHaveLength(2);
  expect(order).toContain("rootInTrash(row.deletedWith, viewer)");
  expect(order).toContain(
    "function rootInTrash(tag: string, viewer: Viewer | null = null): string | undefined",
  );
  expect(order).toContain('case "Customer": {');
  expect(order).toContain("if (root) throw new Conflict(`restore-root-first:${root}`);");
  expect(order).toContain(
    "trashWith(tx: Tx, viewer: Viewer | null, fits: SQL, tag: string, when: Date): void",
  );
  expect(order).toContain('throw new Conflict("no-right:Order")');
  expect(order).toContain(
    "deletedWith: tag }).where(and(fits, isNull(schema.orders.deletedAt))).run();",
  );
  expect(order).toContain("restoreWith(tx: Tx, viewer: Viewer | null, tag: string): void");
  expect(order).toContain("withTitle: (row.deletedWith && withTitle.get(row.deletedWith)) ?? null");
  // The column, and the daily emptying in the order the models point to each other.
  const schema = file("src/db/schema.ts");
  expect(schema).toContain("deletedWith: text(),");
  expect(schema).toContain('index("customers_deleted_with").on(t.deletedWith)');
  expect(file("src/generated/trash.server.ts")).toContain(
    '[["Shipment", shipmentData], ["OrderLine", orderLineData], ["Order", orderData], ["Customer", customerData]] as const',
  );
  expect(customer).toContain('import { heldRecords, holders } from "./trash.server";');
  expect(customer).not.toContain("setInterval(purge");
  // The pages pass `together`; the API takes it as a query parameter and the tool as an argument.
  expect(file("src/generated/customer.ts")).toContain(
    ".validator(z.object({ id: z.number().int(), together: z.boolean().optional(), seen: z.number().optional() }))",
  );
  expect(file("src/routes/customers/$id.tsx")).toContain(
    "await deleteCustomer({ data: { id: row.id, together, seen: new Date(row.updatedAt).getTime() } });",
  );
  expect(file("src/routes/customers/index.tsx")).toContain(
    "onDelete={(together) => deleteCustomers({ data: { ids: chosen.map((row) => row.id), together } })}",
  );
  expect(file("src/routes/api/v1/customers/$id.ts")).toContain(
    'await customerData.remove(viewer, row.id, new URL(request.url).searchParams.get("together") === "true");',
  );
  const openapi = file("src/generated/api.server.ts");
  expect(openapi).toContain('"name": "together",');
  expect(openapi).toContain(
    "With together=true they are moved to the trash with it, and restored with it.",
  );
});

test("a member without a trash keeps the delete refused, with the facts and the models to turn it on for", () => {
  const file = generate("description: Sent by a carrier.");
  const customer = file("src/generated/customer.server.ts");
  expect(customer).toContain(
    'return { id, title, model: "Customer", label: customerUi.label, with: with_, loose, together: false, missing: [shipmentUi.label] };',
  );
  expect(customer).toContain("if (used) throw new Conflict(`in-use:${JSON.stringify(used)}`);");
  expect(customer).not.toContain("trashWith(");
  expect(customer).not.toContain("restoreWith(");
  // Removing trashed customers for good still takes the trashed orders and lines that point to them.
  expect(customer).toContain("orderLineData.eraseIn(tx, viewer, app,");
  // Without a trash of its own, the root is the missing one.
  const line = file("src/generated/order-line.server.ts");
  expect(line).toContain("together: false, missing: [shipmentUi.label]");
  expect(line).toContain(
    "removeNow(viewer: Viewer | null, id: number, _together = false, seen?: number)",
  );
  expect(file("src/generated/shipment.server.ts")).toContain("_together = false");
});

test("a model nothing points to has no facts, and the server function still takes together", () => {
  const file = generate("trash: true");
  const note = file("src/generated/note.server.ts");
  expect(note).not.toContain("usedBy");
  expect(note).toContain(
    "removeNow(viewer: Viewer | null, id: number, _together = false, seen?: number)",
  );
});

// An invoice needs its customer once it is sent, and its order; a bill goes with the customer.
const needing = (trash: string) => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Shop }
models:
  Customer:
    ${trash}
    fields:
      name: string!
  Order:
    ${trash}
    fields:
      number: string!
      customer: Customer!
  Bill:
    ${trash}
    fields:
      customer: Customer!
      stage: { type: open | done, default: open }
      order: { type: Order, required: { stage: done } }
  Invoice:
    fields:
      number: string!
      status: { type: draft | sent, default: draft }
      customer: { type: Customer, required: { status: sent } }
      large: { type: bool, formula: SUM(lines.amount) > 100 }
      order: { type: Order, required: { large: true } }
      lines: Line[]
  Line:
    fields:
      invoice: Invoice!
      amount: int!
pages:
  customers: { crud: Customer }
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
  return (path: string) => files.find((f) => f.path === path)?.content ?? "";
};

test("a reference a record requires as it is now refuses the delete, looked at again after it", () => {
  const file = needing("description: No trash.");
  const customer = file("src/generated/customer.server.ts");
  const remove = customer.slice(customer.indexOf("removeNow("));
  const before = 'const needs = whatNeeds(tx, [["Customer", [id]]]);';
  expect(remove).toContain(before);
  expect(remove.indexOf(before)).toBeLessThan(remove.indexOf("tx.delete("));
  expect(remove.indexOf("tx.delete(")).toBeLessThan(remove.indexOf("keepFilled(tx, needs);"));
  // Chosen together, all of them at once: one that needs another goes with it.
  expect(remove).toContain('whatNeeds(tx, [["Customer", rows.map((row) => row.id)]]);');
  const needed = file("src/generated/needed.server.ts");
  expect(needed).toContain('.filter((r) => fits({ status: "sent" }, r))');
  // A computed field the condition names is worked out, from the lists it is of.
  expect(needed).toContain("with: { lines: true } })");
  expect(needed).toContain("fits({ large: true }, { ...r, large: invoiceFormulas.large(r) })");
  expect(needed).toContain('import { invoiceFormulas } from "./invoice.formulas";');
});

test("in a trash it holds the record, what goes along with it, and both for good", () => {
  const file = needing("trash: true");
  const customer = file("src/generated/customer.server.ts");
  const at = (code: string) => {
    expect(customer).toContain(code);
    return customer.indexOf(code);
  };
  // What cannot go along itself refuses at once; what may, once all of it is in the trash.
  expect(at('keepNeeded(tx, "Customer", [id]);')).toBeLessThan(at("const used = usedBy("));
  expect(at("billData.trashWith(")).toBeLessThan(at('keepNeeded(tx, "Order", tx.select('));
  // For good, only what is still there and has been emptied refuses it.
  expect(at('const needs = whatNeeds(tx, [["Customer", tx.select(')).toBeLessThan(
    at("after = customerData.eraseIn(tx, viewer, app, ids);"),
  );
  at("keepFilled(tx, needs);");
  // Several at once: the held stay, and what went to the trash with them.
  at("const deleted = customerData.eraseFree(viewer, rows.map((row) => row.id));");
  at("return customerData.eraseFree(null, old, true);");
  // All the held at once, not one a try: a trash with many of them is still emptied in a moment.
  at("![...customerData.goesWith(id)].some((record) => held.has(record))");
  expect(file("src/generated/order.server.ts")).toContain(
    ".filter((row) => !(row.deletedWith && rootInTrash(row.deletedWith)))",
  );
});

test("the trash names what needs a record instead of a day it will not go on", () => {
  const file = needing("trash: true");
  const customer = file("src/generated/customer.server.ts");
  expect(customer).toContain(
    'whatHolds(tx, [shown ? ["Customer", shown] : ["Customer", tx.select({ id: schema.customers.id }).from(schema.customers).where(isNotNull(schema.customers.deletedAt))], ["Order", tx.select(',
  );
  expect(customer).toContain("trashHeldBy: heldBy.get(row.id) ?? null");
  expect(customer).toContain("heldBy: customerData.heldBy([id]).get(id) ?? null,");
  expect(file("src/generated/customer.ts")).toContain("until: gone.until, heldBy: gone.heldBy }");
  // An order that went with its customer goes when that does, whatever needs the order.
  const order = file("src/generated/order.server.ts");
  expect(order).toContain(
    "trashHeldBy: row.deletedWith && withTitle.has(row.deletedWith) ? null : heldBy.get(row.id) ?? null",
  );
  expect(file("src/generated/order.ts")).toContain(
    "until: gone.until, heldBy: gone.heldBy, withTitle: gone.withTitle }",
  );
  // A bill is required by nothing, but goes with a customer that may be held.
  expect(file("src/generated/bill.ts")).toContain(
    "until: gone.until, heldBy: gone.heldBy, withTitle: gone.withTitle }",
  );
});

test("without such a reference nothing of it is written", () => {
  const file = generate("trash: true");
  expect(file("src/generated/needed.server.ts")).toBe("");
  const customer = file("src/generated/customer.server.ts");
  expect(customer).not.toMatch(/keepNeeded|whatNeeds|whatHolds|StillNeeded/);
  // What the database itself holds is left out and named all the same (T6045).
  expect(customer).toContain(
    'return eraseFree("Customer", free.length || app ? free : ids.slice(0, 1), (lot) => {',
  );
  expect(customer).toContain("return customerData.eraseFree(null, old, true);");
  expect(customer).toContain('return heldRecords(["Customer","Order"');
  // Known before anything is tried: a trash full of them costs no refused erase.
  expect(customer).toContain(
    "const free = freeOf(ids, customerData.holding(), customerData.goesWith);",
  );
  expect(customer).toContain("trashHeldBy: heldBy.get(row.id) ?? null");
  expect(file("src/generated/trash.server.ts")).toContain(
    'Customer: { table: "customers", ...customerUi },',
  );
});

// Only optional references: a title may name its shelf, and the title it follows; a lending its copy.
const loosely = (trash: string) => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Books }
models:
  Shelf:
    ${trash}
    fields:
      name: string!
  Title:
    trash: true
    fields:
      name: string!
      shelf: Shelf
      firstOf: Shelf
      follows: Title
  Copy:
    trash: true
    fields:
      code: string!
      title: Title!
  Lending:
    fields:
      who: string!
      copy: Copy
pages:
  shelves: { crud: Shelf }
  titles: { crud: Title }
  copies: { crud: Copy }
  lendings: { crud: Lending }
  team: { users: manage }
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
  return (path: string) => files.find((f) => f.path === path)?.content ?? "";
};
const part = (code: string, from: string) => {
  const at = code.indexOf(from);
  expect(at, from).toBeGreaterThan(-1);
  return code.slice(at, code.indexOf("\n  },\n", at));
};

test("a model with optional references to it only counts them, and refuses nothing", () => {
  const file = loosely("description: No trash.");
  const shelf = file("src/generated/shelf.server.ts");
  expect(shelf).not.toContain("function usedBy(");
  expect(shelf).not.toContain("in-use:${JSON");
  const cleared = part(shelf, "  cleared(viewer: Viewer | null, chosen: number[]): Cleared[] {");
  // The chosen ones the viewer may read and delete.
  expect(cleared).toContain("inArray(schema.shelfs.id, chosen), shelfData.readable(viewer)");
  expect(cleared).toContain("allows(shelfAccess.delete, viewer, row.ownerId)");
  // A title that names it twice is one; gone for good, it is emptied in the trash too.
  expect(cleared).toContain(
    '{ model: "Shelf", label: shelfUi.label, loose: [\n        { model: "Title", label: titleUi.label, plural: titleUi.pluralLabel, count: db.select({ n: count() }).from(schema.titles).where(or(inArray(schema.titles.shelfId, ids), inArray(schema.titles.firstOfId, ids))).get()?.n ?? 0 },',
  );
  expect(file("src/generated/shelf.ts")).toContain("shelfData.cleared(await currentViewer(), ids)");
});

test("into a trash the live ones are counted, without those chosen themselves", () => {
  const file = loosely("trash: true");
  expect(part(file("src/generated/shelf.server.ts"), "  cleared(")).toContain(
    "and(or(inArray(schema.titles.shelfId, ids), inArray(schema.titles.firstOfId, ids)), isNull(schema.titles.deletedAt))",
  );
  const title = part(file("src/generated/title.server.ts"), "  cleared(");
  expect(title).toContain(
    "and(inArray(schema.titles.followsId, ids), notInArray(schema.titles.id, ids), isNull(schema.titles.deletedAt))",
  );
  // One that others need says all of it in the dialog that offers to take them along.
  expect(title).toContain(
    'if (one !== undefined && ids.length === 1 && db.transaction((tx) => usedBy(tx, one, ""))) return [];',
  );
});

test("emptying the trash counts all that is emptied, by what goes along too", () => {
  const file = loosely("trash: true");
  const shelf = part(file("src/generated/shelf.server.ts"), "  clearedForGood(");
  expect(shelf).toContain(
    "const ids = freeOf(rows.map((row) => row.id), shelfData.holding(), shelfData.goesWith);",
  );
  expect(shelf).toContain(
    ".where(or(inArray(schema.titles.shelfId, ids), inArray(schema.titles.firstOfId, ids)))",
  );
  // A title takes its trashed copies with it, and those the lendings they are named in.
  const title = part(file("src/generated/title.server.ts"), "  clearedForGood(");
  expect(title).toContain(
    "and(inArray(schema.titles.followsId, ids), notInArray(schema.titles.id, ids))",
  );
  expect(title).toContain(
    '{ model: "Copy", label: copyUi.label, loose: [\n        { model: "Lending", label: lendingUi.label, plural: lendingUi.pluralLabel, count: db.select({ n: count() }).from(schema.lendings).where(inArray(schema.lendings.copyId, db.select({ id: schema.copies.id }).from(schema.copies).where(and(isNotNull(schema.copies.deletedAt), inArray(schema.copies.titleId, ids))))).get()?.n ?? 0 },',
  );
});

test("each page that deletes asks for the count, and one that empties nothing does not", () => {
  const file = loosely("trash: true");
  expect(file("src/routes/shelves/$id.tsx")).toContain(
    "clears={() => clearedWithShelfs({ data: [row.id] })}",
  );
  expect(file("src/routes/shelves/index.tsx")).toContain(
    "clears={() => clearedWithShelfs({ data: chosen.map((row) => row.id) })}",
  );
  const trash = "clears={(ids) => clearedWithTrashedShelfs({ data: ids })}";
  expect(file("src/routes/shelves/trash.tsx")).toContain(trash);
  expect(file("src/routes/team/trash.tsx")).toContain(trash);
  for (const path of ["src/generated/lending.server.ts", "src/routes/lendings/$id.tsx"]) {
    expect(file(path)).not.toBe("");
    expect(file(path)).not.toMatch(/clear(s=|ed|ing)/);
  }
});
