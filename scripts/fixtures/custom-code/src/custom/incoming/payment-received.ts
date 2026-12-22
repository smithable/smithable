// Written before callers were handed out, and before a call had a claim: two arguments.
import { customerData } from "#/generated/customer.server";
import type { Viewer } from "#/kit/access";

export async function handle(body: unknown, caller: Viewer): Promise<void> {
  await customerData.create(caller, { name: (body as { from: string }).from, note: null });
}
