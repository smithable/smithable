// Smithable app kit: a list filter's range as its two fields have it, and in words (Filters.tsx). A
// date's periods (upcoming, this week) are ranges too: one fills the two dates, and dates that are
// a period's are that period.
import { FORMATS } from "./formats";
import { now } from "./now";
import { dateText, shownZone, whenOf } from "./time-text";
import { w } from "./words";
import { dayAfter, RELATIVE, type Relative, relativeDays, wallTime } from "./zoned";

export const isRelative = (value: string | undefined): value is Relative =>
  (RELATIVE as readonly string[]).includes(value ?? "");

/** What a range filter is over, as Filters.tsx's FilterUi says it. */
export interface RangeKind {
  input?: "number" | "date";
  moments?: boolean;
  relative?: readonly Relative[];
}

/** A range's two ends as its fields have them. */
export interface Ends {
  from: string;
  to: string;
}

/** The first and the last day of a period, as the two fields say it. */
export function daysOf(period: Relative, filter: RangeKind, timeZone?: string): Ends {
  const { from = "", to } = relativeDays(period, now(), shownZone(timeZone));
  // relativeDays ends before `to`; moments in the past reach into today.
  const last = to && (period === "past" && filter.moments ? to : dayAfter(to, -1));
  return { from, to: last ?? "" };
}

/** A range's value as its two fields have it. */
export function endsOf(value: string | undefined, filter: RangeKind, timeZone?: string): Ends {
  if (isRelative(value)) return daysOf(value, filter, timeZone);
  const [from = "", to = ""] = (value ?? "").split("..");
  return { from, to };
}

/** What an empty date says while the other one is set: the range has no start, or no end. */
export const openSide = (ends: Ends, side: keyof Ends): string | undefined =>
  ends[side] || !(ends.from || ends.to) ? undefined : side === "from" ? w.noStart : w.noEnd;

/**
 * The two fields as a value: a period where the dates are one's. Upcoming and past split a day with
 * moments in it at this very moment, so dates, which are whole days, are never those two there.
 */
export function rangeOf(
  { from, to }: Ends,
  filter: RangeKind,
  timeZone?: string,
): string | undefined {
  if (!from && !to) return undefined;
  if (filter.input !== "date") return `${from}..${to}`;
  const [first, last] = from && to && from > to ? [to, from] : [from, to];
  const period = (filter.relative ?? RELATIVE).find((r) => {
    if (filter.moments && (r === "upcoming" || r === "past")) return false;
    const days = daysOf(r, filter, timeZone);
    return days.from === first && days.to === last;
  });
  return period ?? `${first}..${last}`;
}

/** A value as it is sent and said: a period stays itself, and dates that are a period's become it. */
export const settled = (
  value: string | undefined,
  filter: RangeKind,
  timeZone?: string,
): string | undefined =>
  isRelative(value) ? value : rangeOf(endsOf(value, filter, timeZone), filter, timeZone);

/** Two dates in words: "9–20 Dec", "From 9 Dec", "Until 20 Dec", with the year unless it is this one. */
export function datesText({ from, to }: Ends, timeZone?: string): string {
  const year = Number(wallTime(now(), shownZone(timeZone)).slice(0, 4));
  const [a, b] = [whenOf(from || to), whenOf(to || from)];
  const shown = { year: a.year !== year || b.year !== year };
  if (!to) return w.fromDate(dateText(a, shown));
  if (!from) return w.untilDate(dateText(b, shown));
  if (from === to) return dateText(a, shown);
  if (a.year !== b.year || a.month !== b.month)
    return `${dateText(a, { year: a.year !== b.year })} – ${dateText(b, shown)}`;
  return FORMATS.date === "month-day"
    ? `${dateText(a)}–${b.day}${shown.year ? `, ${b.year}` : ""}`
    : `${a.day}–${dateText(b, shown)}`;
}
