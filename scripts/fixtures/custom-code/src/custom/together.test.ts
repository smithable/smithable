// Several changes, all or nothing (docs/design/custom-code-surface.md §3.2), and the caller of a
// daily job (§3.3), on a real database.
import { count, desc, eq } from "drizzle-orm";
import { beforeEach, expect, test, vi } from "vitest";
import { db } from "#/db";
import {
  auditLog,
  customers as customerTable,
  orders as orderTable,
  outgoingMail,
} from "#/db/schema";
import { committed, runDaily } from "#/generated/hooks";
import { ledger } from "#/generated/plugins/ledger/hooks";
import { type Caller, currentCaller } from "#/generated/use/caller.server";
import { customers } from "#/generated/use/customer.server";
import { orders, ordersTogether } from "#/generated/use/order.server";
import { type Claim, together, type Use } from "#/generated/use/together.server";
import { AccessDenied } from "#/kit/access";
import { caller } from "#/kit/testing";
import type { Run } from "#/kit/together.server";
import { traced } from "#/kit/trace.server";
import { Route } from "#/routes/incoming/orderReceived";
import { fails, followed, job, seen } from "./hooks";
import { given } from "./incoming/order-received";

const admin = caller("admin");
const sales = caller("sales");
const { id: customer } = await customers.create(admin, { name: "Harbour Ab" });
const order = (number: string) => ({ number, customerId: customer });

/** How much there is of everything a change leaves behind. */
const kept = () =>
  [customerTable, orderTable, auditLog, outgoingMail].map(
    (table) => db.select({ n: count() }).from(table).get()?.n,
  );

beforeEach(() => {
  followed.length = 0;
});

/** Expects that nothing of what ran is left: no record, no line in Activity, no mail, no hook. */
async function nothing(run: () => Promise<unknown>, why: string | typeof AccessDenied) {
  const before = kept();
  await expect(run()).rejects.toThrow(why);
  expect(kept()).toEqual(before);
  expect(followed).toEqual([]);
}

test("the steps are made together, each on what the ones before it left", async () => {
  const before = kept() as number[];
  const total = await together(admin, (use) => {
    const made = use.customers.create({ name: "Quay Oy" });
    const one = use.orders.create({ ...order("T1"), customerId: made.id, total: 500 });
    expect(use.orders.update(one.id, { total: 700 }).total).toBe(700);
    expect(use.orders.get(one.id)?.total).toBe(700);
    // No hook yet: nothing is saved so far.
    expect(followed).toEqual([]);
    return use.orders.list({ where: { customer: made.id } }).map((o) => o.total);
  });
  expect(total).toEqual([700]);
  expect(followed).toEqual(["made Quay Oy", "made T1"]);
  const after = kept() as number[];
  // Two records and three lines in Activity, and the mail the outgoing entry asks for.
  expect(after.slice(0, 3).map((n, i) => n - (before[i] as number))).toEqual([1, 1, 3]);
  expect(after[3]).toBeGreaterThan(before[3] as number);
});

test("a third step that fails leaves nothing of the first two", async () => {
  await nothing(
    () =>
      together(admin, (use) => {
        const made = use.customers.create({ name: "Gone Ab" });
        use.orders.create({ ...order("G1"), customerId: made.id });
        use.orders.create({ ...order("G2"), customerId: 999_999 });
      }),
    AccessDenied,
  );
  await nothing(
    () =>
      together(admin, (use) => {
        use.orders.create(order("G3"));
        throw new Error("Not today.");
      }),
    "Not today.",
  );
});

test("a step refused is not passed over by catching it", () =>
  nothing(
    () =>
      together(admin, (use) => {
        use.orders.create(order("C1"));
        try {
          use.orders.create({ ...order("C2"), customerId: 999_999 });
        } catch {}
        try {
          use.orders.create(order("C3"));
        } catch {}
      }),
    AccessDenied,
  ));

test("a caller without the right is refused at the step that needs it", async () => {
  const theirs = await orders.create(admin, order("A9"));
  followed.length = 0;
  const reached: string[] = [];
  await nothing(
    () =>
      together(sales, (use) => {
        use.orders.create(order("S1"));
        reached.push("made");
        expect(use.orders.get(theirs.id)).toBeNull();
        reached.push("not theirs to read");
        use.orders.update(theirs.id, { total: 1 });
        reached.push("changed");
      }),
    AccessDenied,
  );
  expect(reached).toEqual(["made", "not theirs to read"]);
  await nothing(() => together(null, (use) => use.orders.create(order("V1"))), AccessDenied);
  await nothing(() => together(null, (use) => use.orders.list()), AccessDenied);
  const copied = { ...sales, role: "admin" } as unknown as Caller;
  await nothing(() => together(copied, () => 1), "not handed out by the app");
});

test("an async function is refused, and what it did is undone", async () => {
  let late: unknown;
  await nothing(
    () =>
      // @ts-expect-error the steps are made at once
      together(admin, async (use) => {
        use.orders.create(order("P1"));
        await Promise.resolve();
        try {
          use.orders.create(order("P2"));
        } catch (error) {
          late = error;
        }
      }),
    "not async",
  );
  await vi.waitFor(() => expect(late).toMatchObject({ message: expect.stringContaining("ended") }));
});

test("the functions work inside it only, and those outside it not inside", async () => {
  let taken: Use | undefined;
  await together(admin, (use) => {
    taken = use;
  });
  expect(() => taken?.orders.create(order("L1"))).toThrow("has ended");
  const beside: Promise<unknown>[] = [];
  await nothing(
    () =>
      together(admin, (use) => {
        use.orders.create(order("B8"));
        beside.push(orders.create(admin, order("B9")).catch((error) => error));
      }),
    "Inside together",
  );
  await nothing(
    () =>
      together(admin, () => {
        beside.push(together(admin, (use) => use.orders.create(order("N1"))).catch((e) => e));
      }),
    "Inside together",
  );
  for (const error of await Promise.all(beside)) expect(error).toBeInstanceOf(Error);
  // Nor are they had with a run of one's own making.
  const forged = { viewer: admin, read: () => [], write: () => null } as unknown as Run;
  expect(() => ordersTogether(forged).create(order("F1"))).toThrow("Only together gives");
  // And outside again as before.
  expect((await orders.create(admin, order("B10"))).number).toBe("B10");
});

test("a hook that fails afterwards leaves the change, runs the others and is marked", async () => {
  const error = await together(admin, (use) => {
    use.orders.create(order("FAILS1"));
    use.orders.create(order("FAILS2"));
    use.orders.create(order("K1"));
  }).catch((e: unknown) => e);
  expect(followed).toEqual(["made FAILS1", "made FAILS2", "made K1"]);
  // The plugin's hook of the same record too, which comes after the one that failed.
  expect(ledger.map((entry) => entry.number).slice(-3)).toEqual(["FAILS1", "FAILS2", "K1"]);
  expect(error).toMatchObject({ message: "The hook of FAILS1 failed." });
  const [first] = await orders.list(admin, { where: { number: "FAILS1" } });
  expect(committed(error)).toEqual({ id: first?.id });
  expect(await orders.list(admin, { where: { number: ["FAILS2", "K1"] } })).toHaveLength(2);
});

test("what the callback does to a record it was given reaches no hook and no mark", async () => {
  const spoil = (o: { id: number; number: string; placedAt: Date | null }) => {
    o.id = 999_999;
    o.number = "SPOILED";
    o.placedAt?.setFullYear(1999);
  };
  const values = { ...order("FAILS-MADE"), placedAt: new Date(Date.UTC(2026, 11, 1)) };
  const stored = async (number: string) =>
    (await orders.list(admin, { where: { number } })).map((o) => o.id);
  seen.length = 0;
  const made = await together(admin, (use) => {
    spoil(use.orders.create(values));
  }).catch((e: unknown) => e);
  const [id] = await stored("FAILS-MADE");
  expect(id).toBeDefined();
  const row = () =>
    db
      .select()
      .from(orderTable)
      .where(eq(orderTable.id, id as number))
      .get();
  expect(row()?.placedAt).toEqual(new Date(Date.UTC(2026, 11, 1)));
  expect(seen).toEqual([row()]);
  expect(ledger.at(-1)?.number).toBe("FAILS-MADE");
  expect(committed(made)).toEqual({ id });

  seen.length = 0;
  const changed = await together(admin, (use) => {
    spoil(use.orders.update(id as number, { number: "FAILS-CHANGED" }));
  }).catch((e: unknown) => e);
  expect(changed).toMatchObject({ message: "The hook of a change failed." });
  expect(seen).toEqual([row()]);
  expect(row()).toMatchObject({ number: "FAILS-CHANGED", placedAt: values.placedAt });
  expect(committed(changed)).toEqual({ id });
});

test("a delete's hook that fails is marked too", async () => {
  const { id } = await customers.create(admin, { name: "Leaves" });
  fails.onDelete = id;
  const error = await customers.remove(admin, id).catch((e: unknown) => e);
  expect(error).toMatchObject({ message: "The hook of a delete failed." });
  expect(committed(error)).toEqual({ id });
  expect(await customers.get(admin, id)).toBeNull();
});

const { POST } = (
  Route.options as unknown as {
    server: { handlers: { POST(given: { request: Request }): Promise<Response> } };
  }
).server.handlers;
/** Delivers a call, as src/start.ts takes it. */
async function deliver(key: string, body: unknown): Promise<Response> {
  process.env.INCOMING_ORDERRECEIVED_SECRET = "s3cret";
  const request = new Request("http://app.test/incoming/orderReceived", {
    method: "POST",
    headers: { authorization: "Bearer s3cret", "idempotency-key": key },
    body: JSON.stringify(body),
  });
  return traced(request, undefined, () => POST({ request }));
}

test("a call delivered twice acts once, also when a hook failed after it was saved", async () => {
  const body = { from: "Twice Ab", number: "I1" };
  expect(await (await deliver("one", body)).json()).toEqual({ received: true });
  expect(await (await deliver("one", body)).json()).toEqual({ received: true, repeat: true });
  expect(await customers.list(admin, { where: { name: "Twice Ab" } })).toHaveLength(1);

  const failing = { from: "Fails Ab", number: "FAILS9" };
  const failed = await deliver("two", failing);
  expect(failed.status).toBe(500);
  expect(await failed.json()).toEqual({ error: "The call was refused." });
  expect(await (await deliver("two", failing)).json()).toEqual({ received: true, repeat: true });
  expect(await customers.list(admin, { where: { name: "Fails Ab" } })).toHaveLength(1);
});

test("a call that was refused can be sent again", async () => {
  const before = kept() as number[];
  for (let i = 0; i < 2; i++)
    expect((await deliver("three", { from: "Again Ab", number: null })).status).toBe(422);
  // Only the daily refusal is kept. Both records and their mail rolled back.
  expect(kept()).toEqual(before.map((n, i) => (i === 2 ? n + 1 : n)));
  expect(db.select().from(auditLog).orderBy(desc(auditLog.id)).get()).toMatchObject({
    action: "refused incoming calls",
    details: { incoming: "orderReceived", error: "the app refused the values" },
    address: null,
    browser: null,
  });
  expect((await deliver("three", { from: "Again Ab", number: "I3" })).status).toBe(200);
});

test("only the claim a call was given is one", async () => {
  let called = false;
  const own = () => {
    called = true;
  };
  // The last one is an earlier call's own.
  expect(given[0]).toBeDefined();
  for (const claim of [own, {}, null, "claim", given[0]])
    await nothing(
      () =>
        together(admin, (use) => use.orders.create(order("X1")), {
          claim: claim as unknown as Claim,
        }),
      "not the one this incoming call was given",
    );
  // @ts-expect-error nor in types
  await nothing(() => together(admin, () => 1, { claim: own }), "not the one");
  expect(called).toBe(false);
});

test("a daily job acts as the app itself, in a run of its own", async () => {
  const callers: Caller[] = [];
  job.run = async (app) => {
    callers.push(app);
    await together(app, (use) => use.orders.create(order(`D${callers.length}`)));
    await customers.update(app, customer, { note: "seen by the job" });
  };
  await runDaily();
  // Also when a request had started it: the job is no part of that.
  await traced(new Request("http://app.test/"), undefined, async () => {
    await runDaily();
    return new Response();
  });
  expect((await customers.get(admin, customer))?.note).toBe("seen by the job");
  expect(await orders.list(admin, { where: { number: ["D1", "D2"] } })).toHaveLength(2);
  const line = db
    .select()
    .from(auditLog)
    .where(eq(auditLog.model, "Customer"))
    .orderBy(desc(auditLog.id))
    .get();
  expect(line).toMatchObject({ who: "timer:daily", role: "", trace: null, address: null });
  // Code that asks who is asking, as a page's does, is told the app itself (T5605).
  const asked: (Caller | null)[] = [];
  job.run = async () => {
    const asking = await currentCaller();
    asked.push(asking);
    await customers.update(asking, customer, { note: "asked by the job" });
  };
  await runDaily();
  expect(asked).toMatchObject([{ id: "timer:daily", system: true }]);
  expect((await customers.get(admin, customer))?.note).toBe("asked by the job");
  // One kept from an earlier run counts in no later one.
  const refused: unknown[] = [];
  job.run = async () => {
    for (const app of callers) refused.push(await orders.list(app).catch((e: Error) => e.message));
  };
  await runDaily();
  expect(refused).toEqual([
    expect.stringContaining("for another request"),
    expect.stringContaining("for another request"),
  ]);
});
