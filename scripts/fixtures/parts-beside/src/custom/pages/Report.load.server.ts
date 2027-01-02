import type { PageInput } from "#/generated/custom";
import type { Caller } from "#/generated/use/caller.server";
import { visits } from "#/generated/use/visit.server";

export async function load(caller: Caller | null, input: PageInput["custompage"]) {
  const shown = (await visits.list(caller)).filter(
    (visit) => !input.day || visit.startsAt.toISOString().startsWith(input.day),
  );
  return { day: input.day, titles: shown.map((visit) => visit.title) };
}
