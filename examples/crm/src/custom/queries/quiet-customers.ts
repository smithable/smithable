// Your implementation of the "quietCustomers" query in smithable.yml. Smithable created this file
// once and never changes it. Start from the records the viewer may read (the functions in
// src/generated/use/ check access), then choose and order them.
import type { QuietCustomersRows } from "#/generated/queries/quiet-customers";
import type { Caller } from "#/generated/use/caller.server";
import { customers } from "#/generated/use/customer.server";
import { orders } from "#/generated/use/order.server";

const QUIET_AFTER = 90 * 86_400_000;

/**
 * Customers worth a call, with no order in the last 90 days.
 *
 * Rules (from smithable.yml):
 * - An order that was cancelled does not count.
 * - A customer who has never ordered is quiet too.
 */
export async function quietCustomers(viewer: Caller | null): Promise<QuietCustomersRows> {
  const since = Date.now() - QUIET_AFTER;
  const recent = new Set(
    (await orders.list(viewer))
      .filter(
        (o) => o.status !== "cancelled" && o.placedAt && new Date(o.placedAt).getTime() > since,
      )
      .map((o) => o.customerId),
  );
  return (await customers.list(viewer, { order: "name" })).filter((c) => !recent.has(c.id));
}
