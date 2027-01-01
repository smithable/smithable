import type { Caller } from "#/generated/use/caller.server";

export async function load(_caller: Caller | null, input: { week?: number | undefined }) {
  return { week: input.week ?? 1 };
}
