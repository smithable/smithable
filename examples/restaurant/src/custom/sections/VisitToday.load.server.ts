import { app } from "#/generated/app";
import type { Caller } from "#/generated/use/caller.server";
import { serviceHours } from "#/generated/use/service-hour.server";
import { venues } from "#/generated/use/venue.server";
import { now } from "#/kit/now";
import { localServiceDay, servingWeek } from "./service";

export async function load(caller: Caller | null) {
  const { date, weekday } = localServiceDay(now(), app.timeZone);
  const result = await Promise.all([serviceHours.list(caller), venues.first(caller)]).catch(
    () => null,
  );
  if (!result) return null;
  const [windows, venue] = result;
  const week = servingWeek(windows);
  return {
    date,
    weekday,
    today: week.find((day) => day.weekday === weekday)?.hours ?? [],
    week,
    address: venue?.address,
    booking: venue?.bookingUrl,
    directions: venue?.directionsUrl,
    phone: venue?.phone,
  };
}
