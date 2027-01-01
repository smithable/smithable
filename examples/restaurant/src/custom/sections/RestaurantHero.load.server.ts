import type { Caller } from "#/generated/use/caller.server";
import { venues } from "#/generated/use/venue.server";
import { contactHref } from "#/kit/contact-href";

export async function load(caller: Caller | null) {
  const venue = await venues.first(caller).catch(() => null);
  return contactHref(venue?.bookingUrl ?? undefined) ?? null;
}
