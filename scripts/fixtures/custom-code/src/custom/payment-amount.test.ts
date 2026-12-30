// What a payment asks when a formula works out its amount, on a real database: one that gives no
// number asks for no payment and lets nothing through unpaid; a real zero is free (T6928).
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { db } from "#/db";
import { bills, fares, outgoingMail, passes, payments, recordLinks } from "#/db/schema";
import { billData } from "#/generated/bill.server";
import { fareData } from "#/generated/fare.server";
import { passData } from "#/generated/pass.server";
import { PAYMENT_ENTRIES } from "#/generated/payments.server";
import { paymentsOf, startPayment } from "#/kit/payments.server";
import { caller } from "#/kit/testing";
import { w } from "#/kit/words";

beforeAll(() => {
  vi.stubEnv("PAYMENTS_SECRET_KEY", "sk_test_stand_in");
  vi.stubEnv("PAYMENTS_WEBHOOK_SECRET", "whsec_stand_in");
  vi.stubEnv("BETTER_AUTH_URL", "http://app.test");
  vi.stubGlobal("fetch", async () => {
    throw new Error("the provider was asked");
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const admin = caller("admin");
/** Zero by zero, nothing by nothing, and an amount by zero: none is a number. */
const NONE = [
  [0, 0],
  [null, null],
  [2_000, 0],
] as const;
/** The mails and the payments of these records alone: the test files share a database. */
const mailed = (entry: string, records: number[]) =>
  db
    .select()
    .from(outgoingMail)
    .where(and(eq(outgoingMail.entry, entry), inArray(outgoingMail.recordId, records)))
    .all().length > 0;
const asked = (entry: string, records: number[]) =>
  db
    .select()
    .from(payments)
    .where(and(eq(payments.entry, entry), inArray(payments.record, records)))
    .all()
    .map((p) => p.amount);
/** A bill as its page has it, its worked-out amount with it. */
async function read(id: number) {
  const row = await billData.get(admin, id);
  if (!row) throw new Error("no such bill");
  return row;
}
const links = (bill: number) =>
  db
    .select()
    .from(recordLinks)
    .where(and(eq(recordLinks.model, "Bill"), eq(recordLinks.recordId, bill)))
    .all();
/** How many records, payments and mails there are of all: a refused save adds none. */
const kept = () =>
  [passes, fares, payments, outgoingMail].map((t) => db.select().from(t).all().length);

test("a record paid for to be made is refused whole when its amount cannot be worked out", async () => {
  const before = kept();
  for (const [price, by] of NONE) {
    const pass = passData.create(admin, { name: "None", price, months: by }, true);
    await expect(pass).rejects.toThrow(w.amountUnknown);
    const fare = fareData.create(admin, { name: "None", price, people: by }, true);
    await expect(fare).rejects.toThrow(w.amountUnknown);
  }
  // A default the form empties is not worked out either.
  const emptied = { name: "None", price: 2_000, months: 4, fee: null };
  await expect(passData.create(admin, emptied, true)).rejects.toThrow(w.amountUnknown);
  // Nothing is kept, asked for or sent.
  expect(kept()).toEqual(before);
});

test("a worked-out amount is asked for, and a real zero is free", async () => {
  const pass = (price: number) => passData.create(admin, { name: "Pass", price, months: 4 }, true);
  const fare = (price: number) => fareData.create(admin, { name: "Fare", price, people: 4 }, true);
  for (const [make, entry, mail] of [
    [pass, "passPayment", "passMade"],
    [fare, "farePayment", "fareMade"],
  ] as const) {
    const [asks, free] = [await make(2_000), await make(0)];
    // Held until it is paid, and told of then; the free one is made at once.
    expect([asks.payHeldAt, free.payHeldAt]).toEqual([expect.any(Date), null]);
    expect(asked(entry, [asks.id, free.id])).toEqual([500]);
    expect([mailed(mail, [asks.id]), mailed(mail, [free.id])]).toEqual([false, true]);
  }
});

test("a record that is there already is offered no payment it cannot work out, and none is started", async () => {
  for (const [price, parts] of NONE) {
    const payer = "payer@example.test";
    const { id } = await billData.create(admin, { name: "None", price, parts, payer });
    // A mail with the link to pay is refused, with the change that would send it.
    await expect(billData.update(admin, id, { state: "sent" })).rejects.toThrow("no-value:Due");
    expect(db.select().from(bills).where(eq(bills.id, id)).get()?.state).toBe("draft");
    // With nobody to send it to, nothing is refused.
    await billData.update(admin, id, { state: "sent", payer: null });
    const row = await read(id);
    expect(paymentsOf(admin, "Bill", id, row)).toEqual({ lines: [], pay: null, unknown: "Due" });
    // Which field it is, is for those who look after the payments.
    expect(paymentsOf(caller("sales"), "Bill", id, row)).toEqual({ lines: [], pay: null });
    expect(db.transaction((tx) => PAYMENT_ENTRIES.billPayment?.due?.(tx, id))).toBeNull();
    await expect(startPayment("billPayment", row, "Bill")).rejects.toThrow(w.amountUnknown);
    expect([asked("billPayment", [id]), mailed("billSent", [id]), links(id)]).toEqual([
      [],
      false,
      [],
    ]);
  }

  const { id } = await billData.create(admin, { name: "Good", price: 2_000, parts: 4 });
  await billData.update(admin, id, { state: "sent", payer: "payer@example.test" });
  const shown = paymentsOf(admin, "Bill", id, await read(id));
  expect(shown).toEqual({ lines: [], pay: { entry: "billPayment", amount: 500 } });
  expect(links(id)).toMatchObject([{ kind: "pay", amount: 500 }]);
});
