// A formula that divides by nothing has no value: on a real database, nothing stands for it but an
// empty, and what cannot do without it refuses whole, in words (T6906).
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { db } from "#/db";
import {
  auditLog,
  outgoingMail,
  passes,
  paymentRefunds,
  payments,
  shares,
  trips,
} from "#/db/schema";
import { runFixShare } from "#/generated/actions/fix-share.server";
import { runSettleShare } from "#/generated/actions/settle-share.server";
import { runTellShare } from "#/generated/actions/tell-share.server";
import { app } from "#/generated/app";
import { passData } from "#/generated/pass.server";
import { PAYMENT_ENTRIES } from "#/generated/payments.server";
import { shareData } from "#/generated/share.server";
import { tripData } from "#/generated/trip.server";
import { formatValue, paymentNote } from "#/kit/format";
import { applyEvent, paymentsOf, provider } from "#/kit/payments.server";
import { caller } from "#/kit/testing";
import { w } from "#/kit/words";
import { Route } from "#/routes/incoming/shareReceived";
import { Route as TripRoute } from "#/routes/incoming/tripReceived";

beforeAll(() => {
  vi.stubEnv("PAYMENTS_SECRET_KEY", "sk_test_stand_in");
  vi.stubEnv("PAYMENTS_WEBHOOK_SECRET", "whsec_stand_in");
  vi.stubEnv("BETTER_AUTH_URL", "http://app.test");
});
afterAll(() => {
  vi.unstubAllEnvs();
});

const admin = caller("admin");
/** Whoever makes a change is not mailed of it: the other administrator is. */
const other = { ...admin, id: "other-admin", email: "other@example.test" };
const add = (price: number | null = 5_000, people: number | null = 0, more = {}) =>
  shareData.create(admin, { name: "Cab", day: null, next: null, price, people, ...more });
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
const unsent = (id: number, model = "Share") =>
  db
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.model, model), eq(auditLog.recordId, id)))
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
  const trip = await tripData.create(admin, { name: "North", home: null });
  await add(5_000, 4, { tripId: trip.id });
  expect(await tripData.get(admin, trip.id)).toMatchObject({ total: 1_250 });
  await add(5_000, 0, { tripId: trip.id });
  expect(await tripData.get(admin, trip.id)).toMatchObject({ total: null });
  // Of stored values, an empty one counts as nothing, as everywhere.
  expect(await kept(trip.id)).toMatchObject([{ total: 1_250, count: 1, records: 2 }]);
});

test("an average over a list is the dashboard's: an empty number skipped, a 0 counted (T6976)", async () => {
  const trip = await tripData.create(admin, { name: "West", home: null });
  const figures = async () => {
    const row = await tripData.get(admin, trip.id);
    const [all] = await kept(trip.id);
    // As a dashboard's tile works out its average from what the database added up.
    expect(row?.usual).toBe(all?.count ? all.total / all.count : null);
    return [row?.usual, row?.least];
  };
  expect(await figures()).toEqual([null, null]);
  await add(5_000, 0, { tripId: trip.id });
  expect(await figures()).toEqual([null, null]);
  await add(5_000, 4, { tripId: trip.id });
  await add(7_000, 4, { tripId: trip.id });
  expect(await figures()).toEqual([1_500, 1_250]);
  await add(0, 4, { tripId: trip.id });
  expect(await figures()).toEqual([1_000, 0]);
});

test("days are counted from a stored date with a time to a plain date (T6977)", async () => {
  // Noon in UTC, which is the same day in the app's own zone.
  const leaves = new Date("2026-12-30T12:00:00Z");
  const trip = await tripData.create(admin, { name: "East", leaves, home: "2027-01-02" });
  expect(await tripData.get(admin, trip.id)).toMatchObject({ nights: 3 });
});

test("a stored number that is none reads as empty, and is out of every sum", async () => {
  const trip = await tripData.create(admin, { name: "Old", home: null });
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
  expect(paid(four.id)).toBe(false);
  expect(paymentNote(note)).toBe(w.paymentNotes[note]);
  expect(stored(four.id)).toMatchObject({ fixed: 7 });
  // An empty date gives an empty one: that clears the field, and is nothing that failed.
  const dated = await add(1_000, 2, { day: "2026-12-31", next: "2020-01-01" });
  expect(paid(dated.id)).toBe(true);
  expect(stored(dated.id)).toMatchObject({ next: "2027-01-01" });
  const undated = await add(1_000, 2, { next: "2020-01-01" });
  expect(paid(undated.id)).toBe(true);
  expect(stored(undated.id)).toMatchObject({ next: null });
  // A date with a time as well, whether the record needs one or not.
  const began = new Date("2020-01-01T10:00:00Z");
  const timed = await add(1_000, 2, { began, ends: null });
  expect(paid(timed.id)).toBe(true);
  expect(stored(timed.id)?.ends).toBeNull();
  expect(stored(timed.id)?.began.getTime()).toBeGreaterThan(began.getTime());
  const unknown = await add(1_000, 4, { began });
  expect(paid(unknown.id)).toBe(false);
  expect(stored(unknown.id)).toMatchObject({ began, ends: expect.any(Date) });
  // Past the calendar there is none: the field is left as it was.
  const last = await add(1_000, 2, { day: "9999-12-31", next: "2020-01-01" });
  expect(paid(last.id)).toBe(false);
  expect(stored(last.id)).toMatchObject({ next: "2020-01-01" });
  // Without a value "dear" is neither yes nor no: it is not asked for.
  const none = await add(1_000, 0);
  expect(due(none.id)).toBeUndefined();
});

/** The provider's verified word on a payment of this share, as its calls bring it. */
function told(share: number) {
  const from = provider();
  if (!from) throw new Error("no provider");
  const payment = db
    .insert(payments)
    .values({
      entry: "sharePayment",
      record: share,
      amount: 1_000,
      currency: app.currency,
      provider: from.name,
      providerMode: "test",
    })
    .returning()
    .get();
  return {
    says: (kind: "paid" | "disputed", amount = 1_000) =>
      applyEvent(
        {
          id: `evt_no_value_${payment.id}_${kind}`,
          payment: payment.id,
          kind,
          amount,
          currency: app.currency,
          mode: "test",
        },
        from,
      ),
    now: () => db.select().from(payments).where(eq(payments.id, payment.id)).get(),
  };
}

test("a message that cannot be written never undoes a payment: it is left out, and the others go", async () => {
  const { id } = await add(1_000, 2);
  const payment = told(id);
  expect(payment.says("paid")).toBe("done");
  expect(payment.now()).toMatchObject({ status: "paid", note: null });
  expect(stored(id)).toMatchObject({ fixed: -500 });
  expect(mails("sharePaidBy", id)).toHaveLength(0);
  expect(mails("sharePaid", id)).not.toHaveLength(0);
  expect(unsent(id)).toEqual([{ outgoing: "sharePaidBy", field: "Later" }]);
  // The provider's call again is the same event: nothing is told twice.
  expect(payment.says("paid")).toBe("seen");
  const dated = await add(1_000, 2, { day: "2026-12-30" });
  expect(told(dated.id).says("paid")).toBe("done");
  expect(mails("sharePaidBy", dated.id)).not.toHaveLength(0);
});

test("a payment disputed before its word came stays noted so, whatever could not be worked out", async () => {
  const { id } = await add(1_000, 4);
  const payment = told(id);
  payment.says("disputed");
  payment.says("paid");
  expect(payment.now()).toMatchObject({ status: "paid", note: "disputed" });
  const other = told((await add(1_000, 4)).id);
  other.says("paid");
  expect(other.now()).toMatchObject({ note: "a value could not be worked out" });
});

test("why a refund was refused is shown, also on a payment that left a value out", async () => {
  const { id } = await add(1_000, 4);
  const payment = told(id);
  payment.says("paid");
  const shown = () => paymentsOf(admin, "Share", id, stored(id) ?? {}).lines[0];
  expect(shown()).toMatchObject({ note: "a value could not be worked out" });
  db.insert(paymentRefunds)
    .values({
      paymentId: payment.now()?.id ?? 0,
      amount: 1_000,
      status: "refused",
      note: "balance too low",
    })
    .run();
  expect(shown()).toMatchObject({ note: "balance too low" });
  // A dispute still weighs more than either.
  payment.says("disputed");
  expect(shown()).toMatchObject({ note: "disputed" });
});

test("a call that leaves a yes/no without a value sends no message that asks for no", async () => {
  process.env.INCOMING_TRIPRECEIVED_SECRET = "s3cret";
  const { POST } = (
    TripRoute.options as unknown as {
      server: { handlers: { POST(given: { request: Request }): Promise<Response> } };
    }
  ).server.handlers;
  const request = new Request("http://app.test/incoming/tripReceived", {
    method: "POST",
    headers: { authorization: "Bearer s3cret", "idempotency-key": "no-value-trip" },
    body: JSON.stringify({ name: "Trip by call" }),
  });
  expect((await POST({ request })).status).toBe(201);
  const made = db.select().from(trips).where(eq(trips.name, "Trip by call")).get();
  expect(made).toMatchObject({ long: null });
  expect(mails("tripShort", made?.id ?? 0)).toHaveLength(0);
  expect(unsent(made?.id ?? 0, "Trip")).toEqual([{ outgoing: "tripShort", field: "Long" }]);
  const short = await tripData.create(admin, { name: "Short", home: null, long: false });
  expect(mails("tripShort", short.id)).not.toHaveLength(0);
  // Made by hand with the yes/no left out, no formula failed: that is a no, as everywhere.
  const plain = await tripData.create(admin, { name: "Plain", home: null });
  expect(mails("tripShort", plain.id)).not.toHaveLength(0);
  expect(unsent(plain.id, "Trip")).toHaveLength(0);
});

test("a record held for its payment is told of by what it was, not by what the payment set", async () => {
  // Held, and paid at once as the provider's word has it: the payment sets four seats.
  const bought = async (seats: number | null) => {
    const { id } = await passData.create(
      admin,
      { name: "Pass", price: 2_000, months: 4, seats },
      true,
    );
    expect(mails("passMade", id)).toHaveLength(0);
    db.transaction((tx) => PAYMENT_ENTRIES.passPayment?.paid(tx, id, 500));
    expect(mails("passMade", id)).not.toHaveLength(0);
    return db.select().from(passes).where(eq(passes.id, id)).get();
  };
  // By no seats "steep" had no value; by the four it now has it would be a no.
  const none = await bought(null);
  expect(none).toMatchObject({ steep: null, seats: 4 });
  expect(mails("passCheap", none?.id ?? 0)).toHaveLength(0);
  expect(unsent(none?.id ?? 0, "Pass")).toEqual([{ outgoing: "passCheap", field: "Steep" }]);
  const cheap = await bought(4);
  expect(cheap).toMatchObject({ steep: false });
  expect(mails("passCheap", cheap?.id ?? 0)).not.toHaveLength(0);
});
