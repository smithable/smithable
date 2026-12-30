// Refunds whose provider does not answer, on a real database, with a stand-in for the provider.
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { db } from "#/db";
import { auditLog, bills, paymentRefunds, payments } from "#/db/schema";
import {
  allPayments,
  applyEvent,
  mayRefund,
  paymentRow,
  paymentsOf,
  provider,
  refund,
  releaseExpired,
} from "#/kit/payments.server";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const admin = { id: "a", role: "admin" } as NonNullable<Parameters<typeof mayRefund>[0]>;
const member = { ...admin, id: "m", role: "member" } as typeof admin;

/** What the provider does with a refund: `lost` makes it, and its answer never arrives. */
let provides: "answers" | "nothing" | "lost" | "refuses" = "answers";
const made: { id: string; status: string; metadata: { key: string } }[] = [];
let calls = 0;

beforeAll(() => {
  vi.stubEnv("PAYMENTS_SECRET_KEY", "sk_test_stand_in");
  vi.stubEnv("PAYMENTS_WEBHOOK_SECRET", "whsec_stand_in");
  vi.stubEnv("BETTER_AUTH_URL", "http://app.test");
  vi.stubGlobal("fetch", async (address: string, init?: RequestInit) => {
    calls++;
    if (provides === "nothing") throw new TypeError("fetch failed");
    const answer = (body: object, status = 200) => new Response(JSON.stringify(body), { status });
    if (init?.method === "POST") {
      if (provides === "refuses") return answer({ error: { message: "balance too low" } }, 400);
      const key = new URLSearchParams(String(init.body)).get("metadata[key]") ?? "";
      const one = { id: `re_${made.length + 1}`, status: "succeeded", metadata: { key } };
      made.push(one);
      if (provides === "lost") throw new TypeError("fetch failed");
      return answer(one);
    }
    if (address.includes("/refunds?")) return answer({ data: made });
    return answer({ id: "cs_test_1", payment_intent: "pi_1" });
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
beforeEach(() => {
  db.delete(paymentRefunds).run();
  db.delete(payments).run();
  db.delete(auditLog).run();
  made.length = 0;
  calls = 0;
  provides = "answers";
});

/** A bill that is paid, and its payment. */
function paid(set: Partial<typeof payments.$inferInsert> = {}) {
  const bill = db
    .insert(bills)
    .values({ name: "Bill", state: "sent", price: 9_000, parts: 2 })
    .returning()
    .get();
  const { id } = db
    .insert(payments)
    .values({
      entry: "billPayment",
      record: bill.id,
      amount: 4_500,
      currency: "EUR",
      status: "paid",
      provider: "stripe",
      providerMode: "test",
      reference: "cs_test_1",
      paidAt: new Date(),
      ...set,
    })
    .returning()
    .get();
  return { id, bill };
}
const row = (id: number) => paymentRow(id) as NonNullable<ReturnType<typeof paymentRow>>;
const lines = (id: number) =>
  db.select().from(paymentRefunds).where(eq(paymentRefunds.paymentId, id)).all();
const said = () =>
  db
    .select()
    .from(auditLog)
    .all()
    .map((line) => line.action);

/** A refund asked while the provider is silent, and given up after a day. */
async function givenUp(how: typeof provides = "nothing") {
  const { id, bill } = paid();
  provides = how;
  await expect(refund(id, admin)).rejects.toThrow();
  provides = "nothing";
  await releaseExpired(Date.now() + 25 * HOUR);
  return { id, bill };
}

test("a refund nobody answers for a day is said, and an administrator asks again: one refund (T5594)", async () => {
  const { id, bill } = paid();
  provides = "nothing";
  await expect(refund(id, admin)).rejects.toThrow();
  await releaseExpired(Date.now() + 23 * HOUR);
  expect(said()).toEqual(["refund asked"]);
  expect(mayRefund(admin, row(id), bill)).toBe(false);

  await releaseExpired(Date.now() + 25 * HOUR);
  await releaseExpired(Date.now() + 26 * HOUR);
  expect(said()).toEqual(["refund asked", "refund not answered"]);
  const before = calls;
  await releaseExpired(Date.now() + 27 * HOUR);
  expect(calls).toBe(before);
  expect(mayRefund(admin, row(id))).toBe(true);
  expect(mayRefund(member, row(id), bill)).toBe(false);
  const shown = { status: "refunding", note: "no answer about the refund", again: true };
  expect(allPayments(admin)?.[0]).toMatchObject({ ...shown, refundable: true });
  expect(paymentsOf(admin, "Bill", bill.id, bill).lines[0]).toMatchObject(shown);
  expect(paymentsOf(member, "Bill", bill.id, bill).lines[0]).toMatchObject({ again: false });

  provides = "answers";
  await refund(id, admin);
  expect(row(id).status).toBe("refunded");
  expect(lines(id).map((l) => [l.status, l.note])).toEqual([["done", null]]);
  expect(made).toHaveLength(1);
});

test("a refund that was made, its answer lost, is found again and not made twice (T5594)", async () => {
  const { id } = await givenUp("lost");
  expect(made).toHaveLength(1);
  provides = "answers";
  await refund(id, admin);
  expect(row(id).status).toBe("refunded");
  expect(made).toHaveLength(1);
});

test("a second silence is given up again, and only one person asks at a time (T5594)", async () => {
  const { id } = await givenUp();
  await expect(refund(id, admin)).rejects.toThrow();
  expect(mayRefund(admin, row(id))).toBe(false);
  const before = calls;
  await expect(refund(id, admin)).rejects.toThrow();
  expect(calls).toBe(before);
  await releaseExpired(Date.now() + 26 * HOUR);
  expect(mayRefund(admin, row(id))).toBe(true);
  expect(lines(id)).toHaveLength(1);
});

test("the provider's own word after the app gave up settles the refund (T5594)", async () => {
  const { id } = await givenUp();
  const from = provider();
  if (!from) throw new Error("no provider");
  const word = { id: "evt_1", payment: id, amount: 4_500, refund: "re_9", mode: "test" } as const;
  applyEvent({ ...word, kind: "refunded" }, from);
  expect(row(id).status).toBe("refunded");
  expect(lines(id).map((l) => [l.status, l.reference])).toEqual([["done", "re_9"]]);
});

test("an app that was down for days asks before it gives up (T5594)", async () => {
  const { id } = paid();
  provides = "nothing";
  await expect(refund(id, admin)).rejects.toThrow();
  provides = "answers";
  await releaseExpired(Date.now() + 3 * DAY);
  expect(row(id).status).toBe("refunded");
  expect(said()).not.toContain("refund not answered");
});

test("money after the hold goes back also when the app was down longer than a day (T5594)", async () => {
  const late = (days: number) =>
    paid({ note: "paid after the hold", paidAt: new Date(Date.now() - days * DAY) }).id;
  const [recent, old] = [late(3), late(31)];
  await releaseExpired();
  expect([row(recent).status, row(old).status]).toEqual(["refunded", "paid"]);
});

test("a refused refund is said in Activity, by the answer or by the later call, once (T5594)", async () => {
  const first = paid().id;
  provides = "refuses";
  await expect(refund(first, admin)).rejects.toThrow();
  expect(row(first).status).toBe("paid");
  expect(said()).toEqual(["refund asked", "refund refused"]);

  const { id } = await givenUp();
  const from = provider();
  if (!from) throw new Error("no provider");
  const word = { payment: id, refund: "re_7", reason: "failed", mode: "test" } as const;
  applyEvent({ ...word, id: "evt_2", kind: "refund-refused" }, from);
  applyEvent({ ...word, id: "evt_3", kind: "refund-refused" }, from);
  expect(row(id).status).toBe("paid");
  expect(lines(id).map((l) => [l.status, l.note])).toEqual([["refused", "failed"]]);
  expect(said().filter((action) => action === "refund refused")).toHaveLength(2);
});

/** The provider's word about a refund made in its own dashboard, not asked for by the app. */
const elsewhere = (payment: number, amount: number, kind: "refunded" | "refund-refused") => {
  const from = provider();
  if (!from) throw new Error("no provider");
  const id = `dash:${payment}:${kind}`;
  applyEvent({ id, payment, kind, amount, refund: "re_dash", mode: "test" }, from);
};
const amounts = (id: number) => lines(id).map((l) => [l.amount, l.status, l.reference]);

test("a part refunded at the provider while the app's own refund waits is that part only (T7028)", async () => {
  const { id } = paid();
  provides = "nothing";
  await expect(refund(id, admin)).rejects.toThrow();
  elsewhere(id, 1_000, "refunded");
  expect(row(id).status).toBe("refunding");
  expect(amounts(id)).toEqual([
    [4_500, "asked", null],
    [1_000, "done", "re_dash"],
  ]);
  // The whole can no longer go back, so the provider refuses it; the rest can be asked for.
  provides = "refuses";
  await releaseExpired(Date.now() + 2 * MINUTE);
  expect(row(id).status).toBe("paid");
  provides = "answers";
  await refund(id, admin);
  expect(row(id).status).toBe("refunded");
  expect(amounts(id).map(([amount, status]) => [amount, status])).toEqual([
    [4_500, "refused"],
    [1_000, "done"],
    [3_500, "done"],
  ]);
});

test("a refund refused at the provider that the app did not ask for leaves the app's own waiting (T7028)", async () => {
  const { id } = paid();
  provides = "nothing";
  await expect(refund(id, admin)).rejects.toThrow();
  elsewhere(id, 1_000, "refund-refused");
  expect([row(id).status, ...amounts(id)]).toEqual(["refunding", [4_500, "asked", null]]);
  provides = "answers";
  await releaseExpired(Date.now() + 2 * MINUTE);
  expect(row(id).status).toBe("refunded");
});

test("the whole refunded at the provider while the app's own refund waits is one refund (T7028)", async () => {
  const { id } = paid();
  provides = "nothing";
  await expect(refund(id, admin)).rejects.toThrow();
  elsewhere(id, 4_500, "refunded");
  expect([row(id).status, ...amounts(id)]).toEqual(["refunded", [4_500, "done", "re_dash"]]);
  const before = calls;
  await releaseExpired(Date.now() + 2 * MINUTE);
  expect(calls).toBe(before);
});
