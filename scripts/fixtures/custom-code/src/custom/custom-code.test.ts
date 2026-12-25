// What an app's own code may use (docs/design/custom-code-surface.md): the use modules on a real
// database, and code from before them, which goes on as it was.
import { sql } from "drizzle-orm";
import { expect, test } from "vitest";
import { runClearOrder } from "#/generated/actions/clear-order.server";
import { runCloseOrder } from "#/generated/actions/close-order.server";
import { runTidyOrder } from "#/generated/actions/tidy-order.server";
import { runDaily } from "#/generated/hooks";
import { ledger } from "#/generated/plugins/ledger/hooks";
import { type Caller, currentCaller } from "#/generated/use/caller.server";
import { callers } from "#/generated/use/caller-records.server";
import { customers } from "#/generated/use/customer.server";
import { type OrderWhere, orders } from "#/generated/use/order.server";
import { together } from "#/generated/use/together.server";
import { AccessDenied, type Viewer } from "#/kit/access";
import { asCaller } from "#/kit/caller.server";
import { caller } from "#/kit/testing";
import { traced } from "#/kit/trace.server";
import { Route } from "#/routes/incoming/paymentReceived";
import { tried as clearing } from "./actions/clear-order";
import { tried as tidying } from "./actions/tidy-order";
import { days, greeted } from "./hooks";
import { openOrders } from "./queries/open-orders";

const admin = caller("admin");
const sales = caller("sales");
const day = (n: number) => new Date(Date.UTC(2026, 11, n));

/** Runs inside a request of its own, as src/start.ts does. */
async function request<T>(run: () => Promise<T>): Promise<T> {
  let out: T | undefined;
  await traced(new Request("http://app.test/"), undefined, async () => {
    out = await run();
    return new Response();
  });
  return out as T;
}

const { id: customer } = await customers.create(admin, { name: "Nordic Timber", note: null });
for (const [number, total, at, status] of [
  ["A1", 1_000, 1, "open"],
  ["A2", 2_000, 2, "closed"],
  ["A3", 3_000, 3, "open"],
] as const)
  await orders.create(sales, {
    number,
    customerId: customer,
    total,
    placedAt: day(at),
    status,
    dueOn: null,
  });
await orders.create(admin, { number: "B1", customerId: customer, paid: true, dueOn: "2026-12-24" });

// Of this test's customer: the app's other tests add records to the same database.
const numbers = async (where?: OrderWhere, by: Caller | null = admin) =>
  (await orders.list(by, { where: { customer, ...where }, order: "number" })).map((o) => o.number);

test("a condition is by field names, in the values the records hold", async () => {
  expect(await numbers()).toEqual(["A1", "A2", "A3", "B1"]);
  expect(await numbers({ status: "open", total: { over: 1_000 } })).toEqual(["A3"]);
  expect(await numbers({ total: { from: 1_000, under: 3_000 } })).toEqual(["A1", "A2"]);
  expect(await numbers({ placedAt: { over: day(1), to: day(3) } })).toEqual(["A2", "A3"]);
  expect(await numbers({ placedAt: day(2) })).toEqual(["A2"]);
  expect(await numbers({ dueOn: { to: "2026-12-24" }, paid: true })).toEqual(["B1"]);
  expect(await numbers({ total: null })).toEqual(["B1"]);
  // Exactly the value, not a part of it.
  expect(await numbers({ number: "A" })).toEqual([]);
  expect(await numbers({ number: ["A1", "B1"] })).toEqual(["A1", "B1"]);
  expect(await numbers({ id: [] })).toEqual([]);
  expect(await numbers({ mine: true })).toEqual(["B1"]);
});

test("what would quietly widen the answer is refused", async () => {
  await expect(numbers({ status: undefined })).rejects.toThrow("no value to look for");
  await expect(numbers({ total: { over: undefined } })).rejects.toThrow("takes a range");
  await expect(numbers({ total: {} })).rejects.toThrow("none is given");
  await expect(numbers({ town: "Mariehamn" } as OrderWhere)).rejects.toThrow('no field "town"');
  await expect(numbers({ toString: "x" } as unknown as OrderWhere)).rejects.toThrow("no field");
  await expect(numbers({ status: "lost" } as unknown as OrderWhere)).rejects.toThrow("one of open");
  await expect(orders.list(admin, { limit: -1 })).rejects.toThrow("whole number");
});

test("an order and a limit, and the newest first without them", async () => {
  const of = async (ask: Parameters<typeof orders.list>[1]) =>
    (await orders.list(admin, { where: { customer }, ...ask })).map((o) => o.number);
  expect(await of({ order: "-placedAt", limit: 2 })).toEqual(["A3", "A2"]);
  expect(await of({ limit: 1 })).toEqual(["B1"]);
  expect(await of({ limit: 0 })).toEqual([]);
});

test("each function does what the caller may, and no more", async () => {
  expect(await numbers({}, sales)).toEqual(["A1", "A2", "A3"]);
  const [b1] = await orders.list(admin, { where: { number: "B1" } });
  const id = b1?.id as number;
  expect(await orders.get(sales, id)).toBeNull();
  await expect(orders.update(sales, id, { total: 1 })).rejects.toThrow();
  await expect(orders.remove(sales, id)).rejects.toThrow();
  await expect(orders.list(null)).rejects.toThrow(AccessDenied);
  expect((await orders.get(admin, id))?.total).toBeNull();
  // A model named as the folder's own file.
  const { id: added } = await callers.create(admin, { phone: "+358 18 12345" });
  expect(await callers.list(admin, { where: { id: added } })).toHaveLength(1);
});

test("a caller built, copied or changed is refused by every function", async () => {
  const built = { id: admin.id, name: "", email: "", role: "admin" };
  const copied = { ...sales, role: "admin" };
  // The type check says so first.
  // @ts-expect-error a viewer written by hand is no Caller
  await expect(orders.list(built)).rejects.toThrow("not handed out by the app");
  // @ts-expect-error nor is a copy of one
  await expect(orders.list(copied)).rejects.toThrow("not handed out by the app");
  expect(() => Object.assign(sales, { role: "admin" })).toThrow(TypeError);
  const wrong = copied as unknown as Caller;
  for (const call of [
    () => orders.get(wrong, 1),
    () => orders.create(wrong, { number: "X", customerId: customer, dueOn: null }),
    () => orders.update(wrong, 1, { total: 0 }),
    () => orders.remove(wrong, 1),
    () => orders.list(undefined as unknown as Caller),
  ])
    await expect(call()).rejects.toThrow("not handed out by the app");
  expect(await numbers()).toEqual(["A1", "A2", "A3", "B1"]);
});

test("a caller is refused in another request than its own", async () => {
  let kept: Caller | null = null;
  await request(() =>
    asCaller(admin as Viewer, async (given) => {
      // A test's own caller becomes one of the request's, as currentCaller() gives.
      kept = given;
      expect(await numbers({}, given)).toHaveLength(4);
    }),
  );
  await expect(request(() => orders.list(kept))).rejects.toThrow("for another request");
  await expect(orders.list(kept)).rejects.toThrow("for another request");
});

test("currentCaller asks the request, and there is none here", async () => {
  await expect(currentCaller()).rejects.toThrow();
});

test("code from before: an action, a query, a hook, a daily job and a plugin's hooks", async () => {
  const viewer: Viewer = { ...sales };
  const [a1] = await orders.list(admin, { where: { number: "A1" } });
  await runCloseOrder(viewer, { order: a1?.id as number });
  expect(await numbers({ status: "open" })).toEqual(["A3", "B1"]);
  // The hook that followed handed its caller on.
  expect((await customers.get(admin, customer))?.note).toBe("A1 is closed");
  expect((await openOrders(viewer)).map((o) => o.number)).toEqual(["A3"]);
  expect(ledger.map((entry) => entry.number)).toEqual(["A1", "A2", "A3", "B1"]);
  expect(ledger[0]?.by).toBe(sales.id);
  await runDaily();
  expect(days).toEqual(["ran"]);
});

test("code from before: an incoming call with two arguments", async () => {
  process.env.INCOMING_PAYMENTRECEIVED_SECRET = "s3cret";
  const { POST } = (
    Route.options as unknown as {
      server: { handlers: { POST(given: { request: Request }): Promise<Response> } };
    }
  ).server.handlers;
  const call = new Request("http://app.test/incoming/paymentReceived", {
    method: "POST",
    headers: { authorization: "Bearer s3cret" },
    body: JSON.stringify({ from: "Bank Ab" }),
  });
  expect((await POST({ request: call })).status).toBe(200);
  expect(greeted).toContain("Bank Ab by paymentReceived");
});

/** Runs what a test tries as the code of an action that touches some of an order. */
async function trying(run: NonNullable<typeof tidying.run>, by: Viewer = admin) {
  const [order] = await orders.list(admin, { where: { number: "A3" } });
  tidying.run = run;
  try {
    await runTidyOrder(by, { order: order?.id as number });
  } finally {
    tidying.run = undefined;
  }
}

test("what a contract hands out works as the viewer the action was given", async () => {
  const [a3] = await orders.list(admin, { where: { number: "A3" } });
  const id = a3?.id as number;
  await runTidyOrder({ ...sales }, { order: id });
  expect((await orders.get(admin, id))?.status).toBe("closed");
  let seen: unknown[] = [];
  await trying(async (touched, viewer) => {
    const people = await touched.user.list(viewer, "http://app.test");
    const ask = { where: { name: "Nordic Timber" }, limit: 1 } as const;
    seen = [people.users.length > 0, (await touched.customer.list(viewer, ask)).length];
  });
  expect(seen).toEqual([true, 1]);
  // Of the person's own records only: B1 is the admin's.
  const [b1] = await orders.list(admin, { where: { number: "B1" } });
  await trying(
    async (touched, viewer) => {
      seen = [await touched.order.get(viewer, b1?.id as number)];
    },
    { ...sales },
  );
  expect(seen).toEqual([null]);
  // The whole model: also one more and one less.
  await runClearOrder(admin, { order: id });
  expect(await numbers({ number: ["A3", "A3-2"] })).toEqual(["A3-2"]);
  await orders.create(sales, { number: "A3", customerId: customer, dueOn: null });
});

test("a viewer made up, copied or changed is refused by all a contract hands out", async () => {
  const [a2] = await orders.list(admin, { where: { number: "A2" } });
  const id = a2?.id as number;
  const refused = "not handed out by the app";
  await trying(
    async (touched, viewer) => {
      const wrong: Viewer = { ...(viewer as Viewer), role: "admin" };
      for (const call of [
        () => touched.user.list(wrong, "http://app.test"),
        () => touched.customer.get(wrong, customer),
        () => touched.customer.list(wrong),
        () => touched.order.get(wrong, id),
        () => touched.order.list(wrong),
        () => touched.order.update(wrong, id, { status: "open" }),
        () => touched.order.list({ ...(viewer as Viewer) }),
      ])
        await expect(call()).rejects.toThrow(refused);
    },
    { ...sales },
  );
  clearing.run = async (touched, viewer) => {
    const wrong = { ...(viewer as Viewer), role: "admin" };
    const values = { number: "X", customerId: customer, dueOn: null };
    await expect(touched.order.create(wrong, values)).rejects.toThrow(refused);
    await expect(touched.order.remove(wrong, id)).rejects.toThrow(refused);
    await expect(touched.order.update(wrong, id, { total: 0 })).rejects.toThrow(refused);
  };
  await runClearOrder({ ...sales }, { order: id });
  clearing.run = undefined;
  expect((await orders.get(admin, id))?.status).toBe("closed");
  expect(await numbers({ number: "X" })).toEqual([]);
});

test("no condition of the database's own, no transaction and no other argument gets through", async () => {
  const [a1] = await orders.list(admin, { where: { number: "A1" } });
  const id = a1?.id as number;
  let reached = 0;
  const guard = () => void reached++;
  await trying(async (touched, viewer) => {
    // @ts-expect-error a condition is by field names
    await expect(touched.order.list(viewer, { where: sql`1 = 1` })).rejects.toThrow("no field");
    // @ts-expect-error and there is no third argument
    await touched.order.list(viewer, {}, guard);
    await expect(
      // @ts-expect-error only the fields the contract names
      touched.order.update(viewer, id, { total: 1_000 }),
    ).rejects.toThrow("may not update Order.total");
    // @ts-expect-error nor a guard, which would be given the transaction
    await touched.order.update(viewer, id, { status: "closed" }, "changed", [], guard);
    // @ts-expect-error nothing else is there
    expect(touched.order.create).toBeUndefined();
  });
  clearing.run = async (touched, viewer) => {
    // @ts-expect-error the same for one more
    const made = await touched.order.create(viewer, { number: "G", customerId: customer }, guard);
    // @ts-expect-error and for one less
    await touched.order.remove(viewer, made.id, true, 0, true);
  };
  await runClearOrder(admin, { order: id });
  clearing.run = undefined;
  expect(reached).toBe(0);
  expect(await numbers({ number: "G" })).toEqual([]);
});

test("a contract holds its action's whole run, by whatever way the code writes", async () => {
  const [a1] = await orders.list(admin, { where: { number: "A1" } });
  const id = a1?.id as number;
  await orders.update(admin, id, { status: "open" });
  await trying(async (touched, viewer) => {
    const by = viewer as Caller;
    // The type check lets a value of another name through.
    const more = { status: "closed" as const, total: 5 };
    await expect(touched.order.update(by, id, more)).rejects.toThrow(
      "The action tidyOrder may not update Order.total: its touches in smithable.yml name only Order.status.",
    );
    // The use modules, which the code may import too, also for a model it only reads.
    await expect(orders.update(by, id, { total: 5 })).rejects.toThrow("may not update Order.total");
    await expect(orders.create(by, { number: "N", customerId: customer })).rejects.toThrow(
      "may not create Order",
    );
    await expect(orders.remove(by, id)).rejects.toThrow("may not remove Order");
    await expect(customers.update(by, customer, { note: "x" })).rejects.toThrow(
      "may not update Customer: its touches in smithable.yml do not name it under writes",
    );
    // All or nothing: the step it may take is undone with the one it may not.
    await expect(
      together(by, (use) => {
        use.orders.update(id, { status: "closed" });
        use.orders.update(id, { total: 5 });
      }),
    ).rejects.toThrow("may not update Order.total");
    expect((await orders.get(by, id))?.status).toBe("open");
    // The whole record given back: the type check lets it through, and an old total could be in it.
    const whole = await orders.get(by, id);
    await expect(
      touched.order.update(by, id, { ...whole, status: "closed" as const }),
    ).rejects.toThrow("total");
    // Reading is its caller's to do, and a field left undefined is none.
    expect((await orders.get(by, id))?.total).toBe(a1?.total);
    await orders.update(by, id, { status: "closed", total: undefined });
  });
  expect(await orders.get(admin, id)).toMatchObject({ status: "closed", total: a1?.total });
  await orders.update(admin, id, { status: "open" });
});

test("what follows a change is not the action's: a hook writes what its contract does not name", async () => {
  const [a1] = await orders.list(admin, { where: { number: "A1" } });
  await customers.update(admin, customer, { note: null });
  await runTidyOrder(admin, { order: a1?.id as number });
  expect((await customers.get(admin, customer))?.note).toBe("A1 is closed");
  await orders.update(admin, a1?.id as number, { status: "open" });
});

test("two runs at once are each held to their own contract", async () => {
  const [a1] = await orders.list(admin, { where: { number: "A1" } });
  const id = a1?.id as number;
  const total = a1?.total ?? null;
  // Each waits inside its run for the other to have started, and tidy until clear has written.
  let start = () => {};
  let clear = () => {};
  const started = new Promise<void>((done) => {
    start = done;
  });
  const cleared = new Promise<void>((done) => {
    clear = done;
  });
  clearing.run = async (touched, viewer) => {
    await started;
    await touched.order.update(viewer, id, { total });
    clear();
  };
  try {
    await Promise.all([
      trying(async (_, viewer) => {
        start();
        await cleared;
        await expect(orders.update(viewer as Caller, id, { total })).rejects.toThrow("tidyOrder");
      }),
      runClearOrder(admin, { order: id }),
    ]);
  } finally {
    clearing.run = undefined;
  }
  // Nobody's contract: a test, a page and an action without one.
  await orders.update(admin, id, { total });
});
