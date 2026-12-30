// A formula that divides by nothing has no value: on a real database, nothing stands for it but an
// empty, and what cannot do without it refuses whole, in words (T6906).
import { and, eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { db } from "#/db";
import { auditLog, outgoingMail, shares } from "#/db/schema";
import { runFixShare } from "#/generated/actions/fix-share.server";
import { runSettleShare } from "#/generated/actions/settle-share.server";
import { runTellShare } from "#/generated/actions/tell-share.server";
import { app } from "#/generated/app";
import { PAYMENT_ENTRIES } from "#/generated/payments.server";
import { shareData } from "#/generated/share.server";
import { tripData } from "#/generated/trip.server";
import { formatValue, paymentNote } from "#/kit/format";
import { caller } from "#/kit/testing";
import { w } from "#/kit/words";
import { Route } from "#/routes/incoming/shareReceived";

const admin = caller("admin");
/** Whoever makes a change is not mailed of it: the other administrator is. */
const other = { ...admin, id: "other-admin", email: "other@example.test" };
const add = (price: number | null = 5_000, people: number | null = 0, more = {}) =>
  shareData.create(admin, { name: "Cab", day: null, price, people, ...more });
const stored = (id: number) => db.select().from(shares).where(eq(shares.id, id)).get();
const mails = (entry: string, id: number) =>
  db
    .select()
    .from(outgoingMail)
    .where(and(eq(outgoingMail.entry, entry), eq(outgoingMail.recordId, id)))
    .all();
/** A trip's shares added up by the database, as a dashboard's tile has them. */
const kept = (trip: number) =>
  shareData.tally(admin, { value: shares.kept }, eq(shares.tripId, trip));
/** What the record's history says was not sent, and for want of which field. */
const unsent = (id: number) =>
  db
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.model, "Share"), eq(auditLog.recordId, id)))
    .all()
    .filter((line) => line.action === "message without a value")
    .map((line) => line.details);

test("a worked-out field and a default without a value are empty, and the list still opens", async () => {
  for (const [price, people] of [
    [5_000, 0],
    [0, 0],
    [5_000, null],
    [null, null],
  ] as const) {
    const { id } = await add(price, people, { day: "2026-12-30" });
    expect(stored(id)).toMatchObject({ kept: null, whole: null, over: null });
    expect(await shareData.get(admin, id)).toMatchObject({ each: null, dear: null, later: null });
    expect((await shareData.list(admin)).find((s) => s.id === id)).toMatchObject({ later: null });
  }
  const { id } = await add(5_000, 4, { day: "2026-12-30" });
  expect(stored(id)).toMatchObject({ kept: 1_250, whole: 13, over: true });
  expect(await shareData.get(admin, id)).toMatchObject({ each: 1_250, dear: true });
});

test("a sum with a line that has no value has none either", async () => {
  const trip = await tripData.create(admin, { name: "North" });
  await add(5_000, 4, { tripId: trip.id });
  expect(await tripData.get(admin, trip.id)).toMatchObject({ total: 1_250 });
  await add(5_000, 0, { tripId: trip.id });
  expect(await tripData.get(admin, trip.id)).toMatchObject({ total: null });
  // Of stored values, an empty one counts as nothing, as everywhere.
  expect(await kept(trip.id)).toMatchObject([{ total: 1_250, count: 1, records: 2 }]);
});

test("a stored number that is none reads as empty, and is out of every sum", async () => {
  const trip = await tripData.create(admin, { name: "Old" });
  await add(5_000, 4, { tripId: trip.id });
  const { id } = await add(5_000, 0, { tripId: trip.id });
  // As a version before this one stored it.
  db.update(shares).set({ kept: Number.POSITIVE_INFINITY }).where(eq(shares.id, id)).run();
  expect(await kept(trip.id)).toMatchObject([{ total: 1_250, count: 1, records: 2 }]);
  expect(
    formatValue({ name: "kept", label: "Kept", kind: "money", required: false }, Infinity, app),
  ).toBe("—");
});

test("an action leaves an optional field empty, and refuses for a required one", async () => {
  const { id } = await add();
  await runFixShare(admin, id);
  expect(stored(id)).toMatchObject({ fixed: null, over: null });
  await expect(runSettleShare(admin, id)).rejects.toThrow(w.requiredValue("Settled"));
  expect(stored(id)).toMatchObject({ settled: 0 });
  await shareData.update(admin, id, { people: 4 });
  await runSettleShare(admin, id);
  expect(stored(id)).toMatchObject({ settled: 1_250 });
});

test("a message goes by an answer, never by one that is missing, and the history says so", async () => {
  const { id } = await add();
  expect(mails("shareCheap", id)).toHaveLength(0);
  expect(unsent(id)).toEqual([{ outgoing: "shareCheap", field: "Over" }]);
  await runFixShare(other, id);
  expect(mails("shareFixedCheap", id)).toHaveLength(0);
  expect(unsent(id)).toHaveLength(2);
  const cheap = await add(1_000, 4);
  expect(mails("shareCheap", cheap.id)).not.toHaveLength(0);
  await runFixShare(other, cheap.id);
  expect(mails("shareFixedCheap", cheap.id)).not.toHaveLength(0);
  expect(mails("shareCheap", (await add(5_000, 4)).id)).toHaveLength(0);
  expect(unsent(cheap.id)).toHaveLength(0);
});

test("a message whose own words need the value refuses the change", async () => {
  const { id } = await add();
  await expect(runTellShare(other, id)).rejects.toThrow("no-value:Each");
  expect(stored(id)).toMatchObject({ told: null });
  expect(mails("shareTold", id)).toHaveLength(0);
  await shareData.update(admin, id, { people: 4 });
  await runTellShare(other, id);
  expect(mails("shareTold", id)[0]?.text).toContain("12.50");
});

test("a call that sets a required field without a value is refused in words", async () => {
  process.env.INCOMING_SHARERECEIVED_SECRET = "s3cret";
  const { POST } = (
    Route.options as unknown as {
      server: { handlers: { POST(given: { request: Request }): Promise<Response> } };
    }
  ).server.handlers;
  const request = new Request("http://app.test/incoming/shareReceived", {
    method: "POST",
    headers: { authorization: "Bearer s3cret", "idempotency-key": "no-value" },
    body: JSON.stringify({ name: "By call" }),
  });
  const answer = await POST({ request });
  expect(answer.status).toBe(422);
  expect(await answer.json()).toEqual({ error: w.requiredValue("Settled") });
  expect(db.select().from(shares).where(eq(shares.name, "By call")).all()).toHaveLength(0);
});

test("a payment leaves what it cannot work out, and says so; its condition fits no missing answer", async () => {
  const { sharePayment } = PAYMENT_ENTRIES;
  const due = (id: number) => db.transaction((tx) => sharePayment?.due?.(tx, id));
  const paid = (id: number) => db.transaction((tx) => sharePayment?.paid(tx, id, 1_000));
  const { id } = await add(1_000, 2, { fixed: 7 });
  expect(due(id)).toBe(1_000);
  expect(paid(id)).toBe(true);
  expect(stored(id)).toMatchObject({ fixed: -500 });
  // By four the payment's own formula has no value.
  const four = await add(1_000, 4, { fixed: 7 });
  const note = "a value could not be worked out";
  expect(paid(four.id)).toEqual({ note });
  expect(paymentNote(note)).toBe(w.paymentNotes[note]);
  expect(stored(four.id)).toMatchObject({ fixed: 7 });
  // Without a value "dear" is neither yes nor no: it is not asked for.
  const none = await add(1_000, 0);
  expect(due(none.id)).toBeUndefined();
});
