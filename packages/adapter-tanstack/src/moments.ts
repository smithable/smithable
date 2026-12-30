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
 * For a migration, whose number is right to be fixed once; in the app's files a wall time is
 * momentCode.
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

/**
 * A date and time from the spec as code, a Date in the app: the wall time as written, which the
 * app reads on its own clock (the kit's instantOf). How far that is from UTC is never worked out
 * here, since each Node carries the zone tables of the day it was built, and the same spec must
 * give the same files on every machine. Its file needs momentImports.
 */
export function momentCode(value: string, timeZone?: string): string {
  const [, day, time = "00:00", seconds = ":00"] = WRITTEN.exec(value) ?? [];
  if (!timeZone || !day || Number.isNaN(Date.parse(`${day}T${time}:00Z`)))
    return `new Date(${JSON.stringify(momentText(value, timeZone))})`;
  const at = `instantOf("${day}T${time}", app.timeZone)`;
  // The kit reads a wall time to the minute.
  const more = Number(seconds.slice(1)) * 1000;
  return more ? `new Date(${at}.getTime() + ${more})` : at;
}

/** Whether code holds a time momentCode wrote; a text of the spec has its quotes escaped. */
export const readsMoment = (code: string): boolean => /\binstantOf\("\d/.test(code);

/** The imports of a file whose code holds a time momentCode wrote, else nothing. */
export const momentImports = (code: string): string =>
  readsMoment(code)
    ? 'import { app } from "#/generated/app";\nimport { instantOf } from "#/kit/zoned";\n'
    : "";
