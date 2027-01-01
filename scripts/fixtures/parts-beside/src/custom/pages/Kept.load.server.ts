import type { PageInput } from "#/generated/custom";
import type { Caller } from "#/generated/use/caller.server";

export async function load(_caller: Caller | null, input: PageInput["kept"]) {
  return input.adults === true;
}
