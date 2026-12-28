// Written before callers were handed out: a Viewer, and the data functions.
import type { CloseOrderInput, CloseOrderOutput } from "#/generated/actions/close-order";
import { orderData } from "#/generated/order.server";
import type { Viewer } from "#/kit/access";

export async function closeOrder(
  input: CloseOrderInput,
  viewer: Viewer | null,
): Promise<CloseOrderOutput> {
  await orderData.update(viewer, input.order, { status: "closed" });
}
