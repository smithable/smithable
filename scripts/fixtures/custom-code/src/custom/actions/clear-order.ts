import type {
  ClearOrderInput,
  ClearOrderOutput,
  ClearOrderTouches,
} from "#/generated/actions/clear-order";
import type { Caller } from "#/generated/use/caller.server";

/** What a test has the code try besides its work. */
export const tried: { run?: (touched: ClearOrderTouches, viewer: Caller | null) => unknown } = {};

export async function clearOrder(
  input: ClearOrderInput,
  viewer: Caller | null,
  touched: ClearOrderTouches,
): Promise<ClearOrderOutput> {
  if (tried.run) return void (await tried.run(touched, viewer));
  const order = await touched.order.get(viewer, input.order);
  if (!order) return;
  await touched.order.create(viewer, {
    number: `${order.number}-2`,
    customerId: order.customerId,
    dueOn: null,
  });
  await touched.order.remove(viewer, input.order);
}
