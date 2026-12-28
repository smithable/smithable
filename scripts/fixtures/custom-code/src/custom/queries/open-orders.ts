// Written before callers were handed out.
import { eq } from "drizzle-orm";
import { orders } from "#/db/schema";
import { orderData } from "#/generated/order.server";
import type { OpenOrdersRows } from "#/generated/queries/open-orders";
import type { Viewer } from "#/kit/access";

export async function openOrders(viewer: Viewer | null): Promise<OpenOrdersRows> {
  return orderData.list(viewer, eq(orders.status, "open"));
}
