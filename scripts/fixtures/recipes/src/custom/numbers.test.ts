// Numbers counting up, one row for each person: a record a timer, an action, a copy, a combine or a
// split makes takes the next, and a timer's run says how many of its records failed.
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { beforeAll, expect, test } from "vitest";
import { db } from "#/db";
import { bills, dishes, tables, user } from "#/db/schema";
import { runAgain } from "#/generated/actions/again.server";
import { runCharge } from "#/generated/actions/charge.server";
import { runJoinBills } from "#/generated/actions/join-bills.server";
import { runSplitBill } from "#/generated/actions/split-bill.server";
import { runTimer } from "#/generated/timers.server";
import type { Viewer } from "#/kit/access";

const waiter = {
  id: "waiter",
  name: "Waiter",
  email: "waiter@example.test",
  role: "admin",
} as Viewer;
const numbersOf = (owner: string) =>
  db
    .select()
    .from(bills)
    .where(eq(bills.ownerId, owner))
    .orderBy(asc(bills.id))
    .all()
    .map((b) => b.number);
let mine: number[] = [];
/** The numbers of the bills a timer made for this file's tables: nobody's own. */
const byTimer = () =>
  db
    .select()
    .from(bills)
    .where(and(isNull(bills.ownerId), inArray(bills.tableId, mine)))
    .all()
    .map((b) => b.number);

beforeAll(() => {
  db.insert(user)
    .values({ ...waiter, emailVerified: true } as never)
    .onConflictDoNothing()
    .run();
  mine = db
    .insert(tables)
    .values(["One", "Two", "Three"].map((name) => ({ name, ownerId: waiter.id })))
    .returning()
    .all()
    .map((t) => t.id);
});

test("a timer makes a record with a number for each, and none failed", async () => {
  expect(await runTimer("monthly", new Date("2030-01-01T06:00:00Z"))).toBe(0);
  expect(new Set(byTimer()).size).toBe(3);
  // The same time again makes nothing, and is no failure.
  expect(await runTimer("monthly", new Date("2030-01-01T06:00:00Z"))).toBe(0);
  expect(byTimer()).toHaveLength(3);
});

test("a run says how many of its records failed", async () => {
  const refused = sql.raw(String(mine[1]));
  db.run(
    sql`create trigger refused before insert on bills when new.table_id = ${refused} begin select raise(abort, 'refused'); end`,
  );
  try {
    expect(await runTimer("monthly", new Date("2030-02-01T06:00:00Z"))).toBe(1);
  } finally {
    db.run(sql`drop trigger refused`);
  }
  expect(byTimer()).toHaveLength(5);
});

test("an action, a copy, a combine and a split count on in the person's own row", async () => {
  await runCharge(waiter, mine[0] as number);
  expect(numbersOf("waiter")).toEqual([1]);
  const bill = db.select().from(bills).where(eq(bills.ownerId, "waiter")).get();
  const id = bill?.id as number;
  const [soup] = db
    .insert(dishes)
    .values([
      { number: 1, billId: id, name: "Soup", ownerId: waiter.id },
      { number: 2, billId: id, name: "Fish", ownerId: waiter.id },
    ])
    .returning()
    .all();
  const copy = await runAgain(waiter, id);
  expect(numbersOf("waiter")).toEqual([1, 2]);
  const copied = db.select().from(dishes).where(eq(dishes.billId, copy)).all();
  expect(copied.map((d) => d.number)).toEqual([3, 4]);
  await runJoinBills(waiter, [id, copy]);
  expect(numbersOf("waiter")).toEqual([1, 2, 3]);
  await runSplitBill(waiter, id, [soup?.id as number]);
  expect(numbersOf("waiter")).toEqual([1, 2, 3, 4]);
});
