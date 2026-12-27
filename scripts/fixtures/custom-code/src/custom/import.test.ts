// An import on a real database, with a hook that fails and one that never answers.
import { desc, eq, inArray, sql } from "drizzle-orm";
import { expect, test } from "vitest";
import { db } from "#/db";
import { auditLog, customers, orders, user } from "#/db/schema";
import { importOrdersRows, undoOrdersImport } from "#/generated/order.import.server";
import { orderData } from "#/generated/order.server";
import { importItems } from "#/kit/import.server";

const viewer = { id: "importer", name: "Imp Orter", email: "importer@example.com", role: "admin" };
db.insert(user)
  .values({ ...viewer, emailVerified: true })
  .run();
const customer = db.insert(customers).values({ name: "Import AB" }).returning().get();

const file = (...numbers: string[]) => [
  ["Number", "Customer"],
  ...numbers.map((n) => [n, "Import AB"]),
];
const stored = (...numbers: string[]) =>
  db.select().from(orders).where(inArray(orders.number, numbers)).orderBy(orders.id).all();
type Details = { file: string; records: number; reached?: string; ids: unknown[] };
/** The newest import's line. */
const line = () => {
  const row = db
    .select()
    .from(auditLog)
    .where(eq(auditLog.action, "imported"))
    .orderBy(desc(auditLog.id))
    .get();
  if (!row) throw new Error("no import's line");
  return { ...row, details: row.details as unknown as Details };
};

test("a row whose hook fails is added: counted, named, and taken back with the others (T5592)", async () => {
  const numbers = ["I-1", "FAILS-I2", "I-3"];
  const answer = await importOrdersRows(viewer, "three.csv", file(...numbers), false);
  expect(answer).toMatchObject({ count: 3, refusals: [], unfollowed: [3] });
  const ids = stored(...numbers).map((o) => o.id);
  expect(ids).toHaveLength(3);
  // Ids that follow each other are kept as the first and the last; nothing says it is not done.
  expect(line()).toMatchObject({
    id: answer.undo,
    details: { file: "three.csv", records: 3, ids: [[ids[0], ids[2]]] },
  });
  expect(line().details.reached).toBeUndefined();
  expect(await undoOrdersImport(viewer, answer.undo as number)).toMatchObject({ undone: 3 });
  expect(stored(...numbers)).toEqual([]);
});

test("the API's list gives such an item its id with a warning (T5592)", async () => {
  const items = ["J-1", "FAILS-J2", "J-3"];
  const create = (number: unknown) =>
    orderData.createNow(viewer, { number: String(number), customerId: customer.id } as never);
  const { results, undo } = await importItems(viewer, "Order", items, (number) => {
    // Someone else's, made in the middle of it.
    if (number === "J-3") create("NOT-J");
    return create(number);
  });
  const ids = stored(...items).map((o) => o.id);
  expect(results).toEqual([
    { id: ids[0] },
    { id: ids[1], warning: "It was added, but what the app does after a new record failed." },
    { id: ids[2] },
  ]);
  const [first, second, third] = ids;
  expect(line()).toMatchObject({
    id: undo,
    details: { file: "API", records: 3, ids: [[first, second], third] },
  });
  expect(await undoOrdersImport(viewer, undo as number)).toMatchObject({ undone: 3 });
  expect(stored(...items, "NOT-J").map((o) => o.number)).toEqual(["NOT-J"]);
});

test("an import that stops on the way is on its line as far as it came, and is taken back (T5592)", async () => {
  const numbers = ["K-1", "K-2", "HANGS-K3", "K-4", "K-5"];
  const rows = file(...numbers);
  const preview = () => importOrdersRows(viewer, "stops.csv", rows, true);
  expect((await preview()).stopped).toBeUndefined();
  void importOrdersRows(viewer, "stops.csv", rows, false);
  await expect.poll(() => stored(...numbers).length).toBe(3);
  const ids = stored(...numbers).map((o) => o.id);
  const { id, at: _, ...left } = line();
  expect(left.details).toEqual({
    file: "stops.csv",
    records: 3,
    reached: "3/5",
    ids: [[ids[0], ids[2]]],
  });

  // While it goes on, the preview says so and it cannot be taken back.
  expect((await preview()).stopped).toEqual({ row: 3, of: 5, count: 3, going: true });
  await expect(undoOrdersImport(viewer, id)).rejects.toThrow("still going on");

  // What an app started again finds: the same line, of an import that is not going on in it.
  db.delete(auditLog).where(eq(auditLog.id, id)).run();
  db.insert(auditLog).values(left).run();
  expect((await preview()).stopped).toEqual({
    row: 3,
    of: 5,
    count: 3,
    going: false,
    undo: line().id,
  });
  // Only its importer, and only the file of that name.
  const other = { ...viewer, id: "another" };
  expect((await importOrdersRows(other, "stops.csv", rows, true)).stopped).toBeUndefined();
  expect((await importOrdersRows(viewer, "else.csv", rows, true)).stopped).toBeUndefined();

  expect(await undoOrdersImport(viewer, line().id)).toMatchObject({ undone: 3 });
  expect(stored(...numbers)).toEqual([]);
  expect((await preview()).stopped).toBeUndefined();
});

test("a line from before this, with nothing on it of how far it came, is an import that ended (T5592)", async () => {
  const made = orderData.createNow(viewer, { number: "OLD-1", customerId: customer.id } as never);
  db.insert(auditLog)
    .values({
      who: viewer.id,
      action: "imported",
      model: "Order",
      details: { file: "old.csv", records: 1, ids: [made.row.id] },
    })
    .run();
  expect((await importOrdersRows(viewer, "old.csv", file("OLD-2"), true)).stopped).toBeUndefined();
  expect(await undoOrdersImport(viewer, line().id)).toMatchObject({ undone: 1 });
});

test("a refused row leaves no record and nothing on the line (T5592)", async () => {
  const before = db.select({ n: sql<number>`count(*)` }).from(auditLog).get()?.n;
  const answer = await importOrdersRows(
    viewer,
    "none.csv",
    [
      ["Number", "Customer"],
      ["L-1", "No one"],
    ],
    false,
  );
  expect(answer).toMatchObject({ count: 0, refusals: [{ line: 2 }] });
  expect(answer.undo).toBeUndefined();
  expect(db.select({ n: sql<number>`count(*)` }).from(auditLog).get()?.n).toBe(before);
});
