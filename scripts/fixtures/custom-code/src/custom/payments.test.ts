// Paying for an existing record, on a real database, with a stand-in for the provider's answers.
import { and, desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { db } from "#/db";
import { auditLog, customers, orders, payments } from "#/db/schema";
import {
  applyEvent,
  checkout,
  provider,
  releaseExpired,
  startPayment,
} from "#/kit/payments.server";

vi.mock("@tanstack/react-start/server", async (original) => ({
  ...(await original<object>()),
  getCookie: () => undefined,
  setCookie: () => undefined,
}));

const MINUTE = 60_000;
/** What the provider says of each checkout it made, by its reference, and how often it was asked. */
const said = new Map<string, "open" | "paid" | "processing" | "closed">();
const asked: string[] = [];
/** What each checkout was made with, as the provider says it back; a test may change it. */
const facts = new Map<string, Record<string, unknown>>();
let reached = true;

beforeAll(() => {
  vi.stubEnv("PAYMENTS_SECRET_KEY", "sk_test_stand_in");
  vi.stubEnv("PAYMENTS_WEBHOOK_SECRET", "whsec_stand_in");
  vi.stubEnv("BETTER_AUTH_URL", "http://app.test");
  vi.stubGlobal("fetch", async (address: string, init?: RequestInit) => {
    if (!reached) throw new TypeError("fetch failed");
    const answer = (body: object) => new Response(JSON.stringify(body));
    if (init?.method === "POST") {
      const id = `cs_test_${said.size + 1}`;
      said.set(id, "open");
      const sent = new URLSearchParams(String(init.body));
      facts.set(id, {
        amount_total: Number(sent.get("line_items[0][price_data][unit_amount]")),
        currency: sent.get("line_items[0][price_data][currency]"),
        livemode: false,
        metadata: { payment: sent.get("metadata[payment]"), app: sent.get("metadata[app]") },
      });
      return answer({ id, url: `https://pay.test/${id}` });
    }
    const id = /cs_test_\d+/.exec(address)?.[0] ?? "";
    asked.push(id);
    const state = said.get(id);
    return answer({
      id,
      ...facts.get(id),
      payment_status: state === "paid" ? "paid" : "unpaid",
      status: state === "open" ? "open" : state === "closed" ? "expired" : "complete",
    });
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
beforeEach(() => {
  asked.length = 0;
  reached = true;
  db.update(payments).set({ status: "failed" }).where(eq(payments.status, "pending")).run();
});

const customer = db.insert(customers).values({ name: "Payer AB" }).returning().get();
let made = 0;
/** An order that asks for its payment, and the page its payer was sent to. */
async function asking() {
  const order = db
    .insert(orders)
    .values({ number: `P-${++made}`, customerId: customer.id, status: "open", total: 4_500 })
    .returning()
    .get();
  const url = await startPayment("orderPayment", order, `Order ${order.number}`);
  return { order, url, reference: url.split("/").at(-1) as string };
}
/** The order's own: the test files share a database, and another model's record may have its number. */
const paymentsOf = (order: number) =>
  db
    .select()
    .from(payments)
    .where(and(eq(payments.entry, "orderPayment"), eq(payments.record, order)))
    .orderBy(desc(payments.id))
    .all();
const isPaid = (order: number) =>
  db.select().from(orders).where(eq(orders.id, order)).get()?.paid === true;
const paidLines = (order: number) =>
  db
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.action, "paid"), eq(auditLog.model, "Order")))
    .all()
    .filter((line) => line.recordId === order).length;
/** The provider's own call, as it comes later. */
const called = (payment: number, reference: string) => {
  const from = provider();
  if (!from) throw new Error("no provider");
  return applyEvent(
    {
      id: `evt_${payment}`,
      payment,
      reference,
      kind: "paid",
      amount: 4_500,
      currency: "EUR",
      mode: "test",
    },
    from,
  );
};

test("Pay leads to the page again while the provider has it open (T5593)", async () => {
  const { order, url } = await asking();
  expect(await startPayment("orderPayment", order, "Again")).toBe(url);
  expect(paymentsOf(order.id)).toHaveLength(1);
  // The provider not reached: the page kept is the best there is.
  reached = false;
  expect(await startPayment("orderPayment", order, "Again")).toBe(url);
});

test("Pay makes a new page where the provider has closed the one before (T5593)", async () => {
  const { order, url, reference } = await asking();
  said.set(reference, "closed");
  const next = await startPayment("orderPayment", order, "Again");
  expect(next).toMatch(/^https:\/\/pay\.test\//);
  expect(next).not.toBe(url);
  expect(paymentsOf(order.id).map((p) => [p.status, p.note])).toEqual([
    ["pending", null],
    ["failed", "left unfinished"],
  ]);
  // An order that no longer asks gets none, and its old payment is given up all the same.
  said.set(next.split("/").at(-1) as string, "closed");
  db.update(orders).set({ status: "closed" }).where(eq(orders.id, order.id)).run();
  const [pending] = paymentsOf(order.id);
  await expect(checkout(pending?.id as number)).rejects.toThrow();
  expect(paymentsOf(order.id).map((p) => p.status)).toEqual(["failed", "failed"]);
});

test("Pay on one that turns out paid records it once, also when the call comes later (T5593)", async () => {
  const { order, reference } = await asking();
  said.set(reference, "paid");
  const [payment] = paymentsOf(order.id);
  const id = payment?.id as number;
  expect(await startPayment("orderPayment", order, "Again")).toBe(`/payments/${id}/back`);
  expect(isPaid(order.id)).toBe(true);
  called(id, reference);
  expect(paymentsOf(order.id).map((p) => [p.status, p.note])).toEqual([["paid", null]]);
  expect(paidLines(order.id)).toBe(1);
});

// Pay and the timer both ask, and record by what the provider says, never by what is stored.
const ways = {
  Pay: (order: Awaited<ReturnType<typeof asking>>["order"]) =>
    startPayment("orderPayment", order, "Again"),
  "the timer": () => releaseExpired(Date.now() + 31 * MINUTE),
};
for (const [way, ask] of Object.entries(ways)) {
  test(`${way}: another amount or currency than asked pays no order, nor does its later call (T5593)`, async () => {
    for (const other of [{ amount_total: 4_400 }, { currency: "sek" }]) {
      const { order, reference } = await asking();
      said.set(reference, "paid");
      facts.set(reference, { ...facts.get(reference), ...other });
      await ask(order);
      const after = () => paymentsOf(order.id).map((p) => [p.status, p.note]);
      expect(after()).toEqual([["paid", "amount differs"]]);
      expect(isPaid(order.id)).toBe(false);
      called(paymentsOf(order.id)[0]?.id as number, reference);
      expect(after()).toEqual([["paid", "amount differs"]]);
      expect(isPaid(order.id)).toBe(false);
      expect(paidLines(order.id)).toBe(1);
    }
  });

  test(`${way}: an answer that leaves something out records nothing, and the call settles it (T5593)`, async () => {
    const without = [
      { amount_total: null },
      { currency: null },
      { livemode: undefined },
      { livemode: true },
      { metadata: {} },
      { id: "" },
      { id: "cs_test_another" },
      { metadata: { payment: "999999", app: "another" } },
    ];
    for (const missing of without) {
      const { order, reference } = await asking();
      said.set(reference, "paid");
      facts.set(reference, { ...facts.get(reference), ...missing });
      await ask(order);
      const [payment] = paymentsOf(order.id);
      expect([payment?.status, isPaid(order.id)], JSON.stringify(missing)).toEqual([
        "pending",
        false,
      ]);
      called(payment?.id as number, reference);
      expect([paymentsOf(order.id)[0]?.status, isPaid(order.id)]).toEqual(["paid", true]);
      expect(paidLines(order.id)).toBe(1);
    }
  });
}

test("a payment whose call never came is asked about, less and less often (T5593)", async () => {
  const { order, reference } = await asking();
  const start = paymentsOf(order.id)[0]?.createdAt.getTime() as number;
  const askedBy = async (minutes: number) => {
    asked.length = 0;
    await releaseExpired(start + minutes * MINUTE);
    return asked.length;
  };
  // Not before the hold time; then as its age doubles.
  expect(await askedBy(20)).toBe(0);
  expect(await askedBy(31)).toBe(1);
  expect(await askedBy(32)).toBe(0);
  expect(await askedBy(61)).toBe(0);
  expect(await askedBy(63)).toBe(1);
  // On its way at the provider: left alone.
  said.set(reference, "processing");
  expect(await askedBy(127)).toBe(1);
  expect(paymentsOf(order.id)[0]?.status).toBe("pending");
  // A provider that is not reached changes nothing.
  reached = false;
  expect(await askedBy(255)).toBe(0);
  expect(paymentsOf(order.id)[0]?.status).toBe("pending");
  reached = true;
  said.set(reference, "paid");
  expect(await askedBy(511)).toBe(1);
  expect(isPaid(order.id)).toBe(true);
  expect(paidLines(order.id)).toBe(1);
  expect(await askedBy(2_000)).toBe(0);
});

test("one the provider has closed is given up, and one after a month is asked about no more (T5593)", async () => {
  const closed = await asking();
  said.set(closed.reference, "closed");
  const old = await asking();
  await releaseExpired(Date.now() + 31 * MINUTE);
  expect(paymentsOf(closed.order.id).map((p) => [p.status, p.note])).toEqual([
    ["failed", "not paid in time"],
  ]);
  expect(isPaid(closed.order.id)).toBe(false);
  expect(paymentsOf(old.order.id)[0]?.status).toBe("pending");
  asked.length = 0;
  await releaseExpired(Date.now() + 31 * 24 * 60 * MINUTE);
  expect(asked).toEqual([]);
});
