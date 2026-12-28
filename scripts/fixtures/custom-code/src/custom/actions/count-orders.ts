import type { CountOrdersInput, CountOrdersOutput } from "#/generated/actions/count-orders";
import type { Caller } from "#/generated/use/caller.server";
import { orders } from "#/generated/use/order.server";
import { step } from "#/kit/timer-work.server";

/** Who ran it, and with what. */
export const ran: { by?: string; input: CountOrdersInput }[] = [];

export async function countOrders(
  input: CountOrdersInput,
  viewer: Caller | null,
): Promise<CountOrdersOutput> {
  ran.push({ by: viewer?.id, input });
  return { orders: await step("count orders", async () => (await orders.list(viewer)).length) };
}
