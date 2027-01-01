// An action that a page or a section of one's own starts (T7247): the page only calls it, and the
// server decides who may, with what, and how often, whatever the page sends.
import { expect, test, vi } from "vitest";
import { caller } from "#/kit/testing";

const now = vi.hoisted(() => ({ viewer: null as unknown }));
vi.mock("#/lib/viewer.server", () => ({ currentViewer: async () => now.viewer }));
vi.mock("@tanstack/react-start/server", async (original) => ({
  ...(await original<object>()),
  getRequestHeaders: () => new Headers(),
  getRequestIP: () => "203.0.113.7",
}));
// A server function is its check of the input and its handler here, as the server runs them.
vi.mock("@tanstack/react-start", async (original) => ({
  ...(await original<object>()),
  createServerFn: () => {
    let input: { parse: (data: unknown) => unknown } | undefined;
    const made = {
      validator: (given: typeof input) => {
        input = given;
        return made;
      },
      handler: (run: (args: unknown) => unknown) => async (args?: { data?: unknown }) =>
        run({ ...args, data: input ? input.parse(args?.data) : args?.data }),
    };
    return made;
  },
}));

const { countOrders_action } = await import("#/generated/actions/count-orders");
const { tidyOrder_action } = await import("#/generated/actions/tidy-order");
const { customers } = await import("#/generated/use/customer.server");
const { orders } = await import("#/generated/use/order.server");
const { AccessDenied } = await import("#/kit/access");
const { ran } = await import("./actions/count-orders");

const admin = caller("admin");
const sales = caller("sales");

test("a page's button starts the action, as the person who presses it", async () => {
  now.viewer = admin;
  const before = ran.length;
  const all = (await orders.list(admin)).length;
  expect(await countOrders_action({ data: { note: null } })).toEqual({ orders: all });
  expect(ran.slice(before)).toEqual([{ by: admin?.id, input: { note: null } }]);
});

test("one who may not run it is refused by the server, though the page calls it", async () => {
  const before = ran.length;
  for (const viewer of [null, sales]) {
    now.viewer = viewer;
    await expect(countOrders_action({ data: { note: null } })).rejects.toBeInstanceOf(AccessDenied);
  }
  now.viewer = null;
  await expect(tidyOrder_action({ data: { order: 1 } })).rejects.toBeInstanceOf(AccessDenied);
  expect(ran.length).toBe(before);
});

test("an input that is not the action's own is refused, whatever the page sends", async () => {
  now.viewer = sales;
  for (const data of [{}, { order: "first" }, { order: null }, undefined])
    await expect(tidyOrder_action({ data } as never)).rejects.toThrow();
  const { id: customerId } = await customers.create(sales, { name: "Nordic Timber", note: null });
  const { id: order } = await orders.create(sales, { number: "P1", customerId, status: "open" });
  await tidyOrder_action({ data: { order } });
  expect((await orders.get(sales, order))?.status).toBe("closed");
});
