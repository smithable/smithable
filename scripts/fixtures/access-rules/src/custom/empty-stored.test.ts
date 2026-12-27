import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { db } from "#/db";
import { bills, incomingSeen, letters, payments } from "#/db/schema";
import { PAYMENTS_PROVIDER } from "#/generated/payments.server";
import { applyEvent, type Provider } from "#/kit/payments.server";
import { Route } from "#/routes/incoming/letterCame";

// What an incoming call and a payment store when a template or a formula gives nothing (T6143).
const old = new Date("2026-01-01T08:00:00Z");
const call = async (body: Record<string, string>) => {
  process.env.INCOMING_LETTERCAME_SECRET = "a-secret";
  const { handlers } = Route.options.server as unknown as {
    handlers: { POST: (c: { request: Request }) => Promise<Response> };
  };
  const response = await handlers.POST({
    request: new Request("https://app.example.test/incoming/letterCame", {
      method: "POST",
      headers: { authorization: "Bearer a-secret", "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
  return { status: response.status, body: await response.json() };
};
const came = (name: string) => db.select().from(letters).where(eq(letters.name, name)).get();

test("a call that leaves a date, a date and time or a choice out leaves it empty", async () => {
  const { status } = await call({ id: "1", name: "Bare", main: "ada@example.test" });
  expect(status).toBe(201);
  expect(came("Bare")).toMatchObject({ due: null, day: null, tone: null });
  // A formula reads the record before it is made: a required field is empty there too.
  expect(came("Bare")).toMatchObject({ sent: null, second: null });
});

test("a call's own values are stored, and one that is no date is refused", async () => {
  const whole = { main: "ada@example.test", due: "2026-03-01T10:30:00Z", day: "2026-03-31" };
  await call({ ...whole, id: "2", name: "Whole", tone: "plain" });
  expect(came("Whole")).toMatchObject({
    due: new Date(whole.due),
    day: "2026-03-31",
    tone: "plain",
  });
  expect((await call({ ...whole, id: "3", name: "Wrong", due: "soon" })).status).toBe(422);
  expect(came("Wrong")).toBeUndefined();
});

const asked = (name: string) => {
  const bill = db
    .insert(bills)
    .values({ name, total: 500, start: old, sent: old, other: "2026-01-01" })
    .returning()
    .get();
  const payment = db
    .insert(payments)
    .values({
      entry: "billPaid",
      record: bill.id,
      amount: 500,
      currency: "EUR",
      provider: PAYMENTS_PROVIDER,
      providerMode: "test",
    })
    .returning()
    .get();
  const pay = () =>
    applyEvent(
      {
        id: `event-${name}`,
        kind: "paid",
        payment: payment.id,
        amount: 500,
        currency: "EUR",
        mode: "test",
      },
      { name: PAYMENTS_PROVIDER } as Provider,
    );
  const now = () => ({
    bill: db.select().from(bills).where(eq(bills.id, bill.id)).get(),
    payment: db.select().from(payments).where(eq(payments.id, payment.id)).get(),
    seen: db
      .select()
      .from(incomingSeen)
      .where(eq(incomingSeen.key, `event-${name}`))
      .all(),
  });
  return { pay, now };
};

test("a payment whose formulas give nothing leaves the optional dates empty", () => {
  const { pay, now } = asked("Started");
  expect(pay()).toBe("done");
  expect(now().bill).toMatchObject({ state: "paid", sent: null, other: null, start: old });
  expect(now().payment?.status).toBe("paid");
});

test("a payment that gives a required date and time nothing changes nothing, and is asked again", () => {
  const { pay, now } = asked("No start");
  expect(pay).toThrow();
  expect(now().bill).toMatchObject({ state: "open", start: old });
  expect(now().payment?.status).toBe("pending");
  // The event's id is given back with the rest, so the provider's retry is acted on.
  expect(now().seen).toEqual([]);
});
