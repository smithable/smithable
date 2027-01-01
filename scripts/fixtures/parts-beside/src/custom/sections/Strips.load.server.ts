import type { Caller } from "#/generated/use/caller.server";

export async function load(_caller: Caller | null, input: { adults?: boolean | undefined }) {
  return { adults: input.adults === true };
}
