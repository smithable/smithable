// A date and time written in the spec, as the moment it is: the app's clock says it, never the
// clock of the machine that generates, builds or runs the app.

/** How far `timeZone`'s wall clock is ahead of UTC at an instant, in milliseconds. */
function offsetAt(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(new Date(instant));
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const wall = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"));
  return wall - Math.floor(instant / 60_000) * 60_000;
}

/**
 * The instant a wall time ("2026-10-05T08:00") is in `timeZone`, as the kit's zoned.ts reads a
 * form (the first of a doubled autumn hour); without a zone, UTC.
 */
export function instantOf(wall: string, timeZone?: string): number {
  const asUtc = Date.parse(`${wall.slice(0, 16)}:00Z`);
  if (!timeZone) return asUtc;
  const candidates = [
    asUtc - offsetAt(asUtc - 86_400_000, timeZone),
    asUtc - offsetAt(asUtc + 86_400_000, timeZone),
  ];
  const fits = candidates.filter((t) => asUtc === t + offsetAt(t, timeZone)).sort((a, b) => a - b);
  return fits[0] ?? (candidates[0] as number);
}

const WRITTEN = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(:\d{2})?)?$/;

/**
 * A date and time from the spec with its zone in the text, so every machine reads the same moment:
 * without one it is the clock's time in the app's zone ("2026-09-01T09:30" is
 * "2026-09-01T09:30:00+03:00" in Mariehamn), UTC in an app that names none. A plain date is the
 * start of its day. One that names its zone, or is no date and time at all, stays as written.
 */
export function momentText(value: string, timeZone?: string): string {
  const [, day, time = "00:00", seconds = ":00"] = WRITTEN.exec(value) ?? [];
  const utc = Date.parse(`${day}T${time}:00Z`);
  if (!day || Number.isNaN(utc)) return value;
  const wall = `${day}T${time}${seconds}`;
  if (!timeZone) return `${wall}Z`;
  const ahead = (utc - instantOf(wall, timeZone)) / 60_000;
  const part = (n: number) => String(n).padStart(2, "0");
  const by = Math.abs(ahead);
  return `${wall}${ahead < 0 ? "-" : "+"}${part(Math.floor(by / 60))}:${part(by % 60)}`;
}
