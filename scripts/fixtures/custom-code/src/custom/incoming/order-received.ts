// The new way: the call's changes together, done with the call itself.
import type { Caller } from "#/generated/use/caller.server";
import { type Claim, together } from "#/generated/use/together.server";

/** The claims given, for a test that uses one again. */
export const given: (Claim | undefined)[] = [];

export async function handle(body: unknown, caller: Caller, claim?: Claim): Promise<void> {
  const { from, number } = body as { from: string; number: string };
  given.push(claim);
  await together(
    caller,
    (use) => {
      const customer = use.customers.create({ name: from, note: null });
      use.orders.create({ number, customerId: customer.id, dueOn: null });
    },
    { claim },
  );
}
