import type { Caller } from "#/generated/use/caller.server";
import { visits } from "#/generated/use/visit.server";

export async function load(caller: Caller | null) {
  return { titles: (await visits.list(caller)).map((visit) => visit.title) };
}
