import type { Caller } from "#/generated/use/caller.server";
import { stops as stopRecords } from "#/generated/use/stop.server";
import { now } from "#/kit/now";
import { upcomingStops } from "./schedule";

export async function load(caller: Caller | null) {
  try {
    const checkedAt = now();
    const rows = await stopRecords.list(caller, {
      where: { status: "confirmed", endsAt: { over: checkedAt } },
    });
    const stops = upcomingStops(rows, checkedAt).map(
      ({ id, place, address, startsAt, endsAt, directionsUrl, menuOverride, photo }) => ({
        id,
        place,
        address,
        startsAt: new Date(startsAt).toISOString(),
        endsAt: new Date(endsAt).toISOString(),
        directionsUrl,
        menuOverride,
        photo: photo && {
          src: `/files/stop/${id}/photo?v=${photo.file.slice(-29, -5)}`,
          alt: photo.alt,
          width: photo.width,
          height: photo.height,
        },
      }),
    );
    const nextEnd = stops.reduce(
      (soonest, stop) => Math.min(soonest, Date.parse(stop.endsAt)),
      Infinity,
    );
    return {
      stops,
      checkedAt: checkedAt.getTime(),
      refreshAfter: stops.length ? nextEnd - checkedAt.getTime() : null,
    };
  } catch {
    return null;
  }
}
