// A timer's action and the mail that tells of it are one step, on a real database (T5601).
import { and, eq, sql } from "drizzle-orm";
import { afterEach, expect, test } from "vitest";
import { db } from "#/db";
import { auditLog, customers, orders, outgoingMail, shares, timerRuns, trips } from "#/db/schema";
import { app } from "#/generated/app";
import { runTimer } from "#/generated/timers.server";
import { caller } from "#/kit/testing";

const HOUR = 60 * 60 * 1000;
/** In the app's own zone, so a timer a day after it fell due last midnight, whatever the hour is now. */
const yesterday = () =>
  new Date(Date.now() - 24 * HOUR).toLocaleDateString("sv-SE", { timeZone: app.timeZone });

/** Mail cannot be queued: as an app that stops there, nothing of its step is written. */
const noMail = () =>
  db.run(
    sql`create trigger no_mail before insert on outgoing_mail begin select raise(abort, 'no mail'); end`,
  );
afterEach(() => db.run(sql`drop trigger if exists no_mail`));

const customer = db.insert(customers).values({ name: "Late AB" }).returning().get();
const lateOrder = (number: string) =>
  db
    .insert(orders)
    .values({ number, customerId: customer.id, status: "open", dueOn: yesterday() })
    .returning()
    .get().id;
const statusOf = (id: number) => db.select().from(orders).where(eq(orders.id, id)).get()?.status;
/** How many mails each administrator was sent of it: the same number for all. */
const mails = (entry: string, record: number) => {
  const all = db
    .select()
    .from(outgoingMail)
    .where(and(eq(outgoingMail.entry, entry), eq(outgoingMail.recordId, record)))
    .all();
  return all.length && all.length / new Set(all.map((mail) => mail.to)).size;
};
const outcome = (timer: string, record: number) =>
  db
    .select()
    .from(timerRuns)
    .where(and(eq(timerRuns.timer, timer), eq(timerRuns.record, record)))
    .get()?.outcome;

test("a timer's action and its mail are both there, once (T5601)", async () => {
  caller("admin");
  const id = lateOrder("L-1");
  await runTimer("lateOrder");
  await runTimer("lateOrder");
  expect([statusOf(id), mails("orderLate", id)]).toEqual(["closed", 1]);
  expect(outcome("lateOrder", id)).toBe("done");
});

test("a hook that fails after the action loses no mail (T5601)", async () => {
  caller("admin");
  const id = lateOrder("FAILS-CHANGED");
  await runTimer("lateOrder");
  await runTimer("lateOrder");
  expect([statusOf(id), mails("orderLate", id)]).toEqual(["closed", 1]);
  expect(outcome("lateOrder", id)).toBe("given up");
  const lines = db
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.action, "timer given up"), eq(auditLog.recordId, id)))
    .all();
  expect(lines).toHaveLength(1);
});

test("where the mail cannot be queued the action is not done either, and both come later (T5601)", async () => {
  caller("admin");
  const id = lateOrder("L-2");
  noMail();
  await runTimer("lateOrder");
  expect([statusOf(id), outcome("lateOrder", id)]).toEqual(["open", "failed"]);
  db.run(sql`drop trigger no_mail`);
  await runTimer("lateOrder");
  expect([statusOf(id), mails("orderLate", id)]).toEqual(["closed", 1]);
});

test("the same for an action that adds a record (T5601)", async () => {
  caller("admin");
  const { id } = db
    .insert(trips)
    .values({ name: "Over", leaves: new Date(Date.now() - 2 * HOUR) })
    .returning()
    .get();
  const added = () => db.select().from(shares).where(eq(shares.tripId, id)).all().length;
  noMail();
  await runTimer("endTrip");
  expect([added(), outcome("endTrip", id)]).toEqual([0, "failed"]);
  db.run(sql`drop trigger no_mail`);
  await runTimer("endTrip");
  expect([added(), mails("tripEnded", id)]).toEqual([1, 1]);
});

test("the same for an action that copies its record (T5601)", async () => {
  caller("admin");
  const { id } = db
    .insert(trips)
    .values({ name: "Every week", long: true, leaves: new Date(Date.now() - 60 * HOUR) })
    .returning()
    .get();
  const copies = () => db.select().from(trips).where(eq(trips.name, "Every week")).all().length - 1;
  noMail();
  await runTimer("repeatTrip");
  expect([copies(), outcome("repeatTrip", id)]).toEqual([0, "failed"]);
  db.run(sql`drop trigger no_mail`);
  await runTimer("repeatTrip");
  expect([copies(), mails("tripRepeated", id)]).toEqual([1, 1]);
});
