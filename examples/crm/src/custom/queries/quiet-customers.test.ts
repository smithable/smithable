// Tests for the quiet customers (quiet-customers.ts): custom logic needs its own tests.
import { expect, test } from "vitest";
import { customers } from "#/generated/use/customer.server";
import { orders } from "#/generated/use/order.server";
import { caller } from "#/kit/testing";
import { quietCustomers } from "./quiet-customers";

const admin = caller("admin");
const names = async () => (await quietCustomers(admin)).map((c) => c.name);

test("a customer is quiet until they order, and a cancelled order does not count", async () => {
  const { id } = await customers.create(admin, { name: "Quiet Oy" });
  await orders.create(admin, { number: "Q-1", customerId: id, total: 10, status: "cancelled" });
  expect(await names()).toContain("Quiet Oy");
  await orders.create(admin, { number: "Q-2", customerId: id, total: 10, status: "placed" });
  expect(await names()).not.toContain("Quiet Oy");
});

test("an order counts for 90 days from when it was placed", async () => {
  const placed = async (name: string, number: string, ago: number) => {
    const { id } = await customers.create(admin, { name });
    const placedAt = new Date(Date.now() - ago);
    await orders.create(admin, { number, customerId: id, total: 10, status: "placed", placedAt });
  };
  const day = 86_400_000;
  await placed("Recent Oy", "Q-3", 90 * day - 60_000);
  await placed("Lapsed Oy", "Q-4", 90 * day + 60_000);
  const quiet = await names();
  expect(quiet).not.toContain("Recent Oy");
  expect(quiet).toContain("Lapsed Oy");
});
