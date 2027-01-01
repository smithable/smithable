import type { PageInput } from "#/generated/custom";
import type { Caller } from "#/generated/use/caller.server";

export async function load(_caller: Caller | null, input: PageInput["reader"]) {
  return { strip: input.strip ?? 1, adults: input.adults === true };
}
