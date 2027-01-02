// Smithable app kit: opening hours (docs/design/orders.md §3), in the app's time zone: whether
// a moment is open, when it next opens, the times an order may be wanted for, and the hours in words.
import { clockText } from "./time-text";
import { w } from "./words";
import { dayAfter, instantOf, wallTime } from "./zoned";

/** Minutes after midnight, [opens, closes). */
export type Span = [number, number];
/** Each open weekday's spans: mon, tue, … sun. A day not named is closed. */
export type Hours = Partial<Record<string, Span[]>>;

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const dayOf = (date: string) => DAYS[new Date(`${date}T00:00:00Z`).getUTCDay()] as string;
const minutesOf = (wall: string) => Number(wall.slice(11, 13)) * 60 + Number(wall.slice(14, 16));

/** Whether the hours are open at a moment. */
export function openAt(hours: Hours, now: Date, timeZone?: string): boolean {
  const wall = wallTime(now, timeZone);
  const minute = minutesOf(wall);
  return (hours[dayOf(wall.slice(0, 10))] ?? []).some(([a, b]) => minute >= a && minute < b);
}

/** Find an actual change, skipping adjoining spans and checking both sides of a clock change. */
export function hoursChange(hours: Hours, now: Date, zone?: string): Date | undefined {
  const today = wallTime(now, zone).slice(0, 10);
  const open = openAt(hours, now, zone);
  // An entire span may be skipped on the day clocks go forward. Try the following week too.
  for (let d = 0; d <= 14; d++) {
    const date = dayAfter(today, d);
    const spans = hours[dayOf(date)];
    if (!spans?.length) continue;
    const start = +instantOf(`${date}T00:00`, zone);
    const end = +instantOf(`${dayAfter(date, 1)}T00:00`, zone);
    const candidates = spans.flat().map((minute) => start + minute * 60_000);
    if (end - start !== 86_400_000) {
      // A boundary in a repeated hour happens twice. A jump across one may itself change state.
      candidates.push(...spans.flat().map((minute) => end - (1440 - minute) * 60_000));
      let low = 0;
      let high = (end - start) / 60_000;
      while (high - low > 1) {
        const mid = Math.floor((high + low) / 2);
        const wall = wallTime(new Date(start + mid * 60_000), zone);
        if (Date.parse(`${wall}Z`) === Date.parse(date) + mid * 60_000) low = mid;
        else high = mid;
      }
      candidates.push(start + high * 60_000);
    }
    for (const time of candidates.sort((a, b) => a - b)) {
      if (
        time > +now &&
        time >= start &&
        time <= end &&
        openAt(hours, new Date(time), zone) !== open
      )
        return new Date(time);
    }
  }
  return undefined;
}

/** The next moment the hours open after `now`; undefined when they never do. */
export function nextOpening(hours: Hours, now: Date, timeZone?: string): Date | undefined {
  const change = hoursChange(hours, now, timeZone);
  return change && !openAt(hours, change, timeZone) ? hoursChange(hours, change, timeZone) : change;
}

/** Whether an order may be wanted at a moment: in the hours, their closing time included. */
export const wantedOpen = (hours: Hours, at: Date, timeZone?: string) =>
  openAt(hours, at, timeZone) || openAt(hours, new Date(at.getTime() - 60_000), timeZone);

/**
 * The earliest moment an order may be wanted for: `lead` minutes after now, to the next five
 * minutes, or when the hours next open after that; undefined when they never do.
 */
export function earliestWanted(
  hours: Hours | undefined,
  now: Date,
  timeZone?: string,
  lead = 0,
): Date | undefined {
  const at = new Date(Math.ceil((now.getTime() + lead * 60_000) / 300_000) * 300_000);
  return !hours || wantedOpen(hours, at, timeZone) ? at : nextOpening(hours, at, timeZone);
}

/**
 * Why an order may not be wanted at a moment, as the form says it at the field (refusal.ts): sooner
 * than `lead` minutes from now, or outside the hours, each with the next time that can be wanted;
 * undefined when it may.
 */
export function wantedRefusal(
  field: string,
  at: Date,
  hours: Hours | undefined,
  now: Date,
  timeZone?: string,
  lead = 0,
): string | undefined {
  if (at.getTime() < now.getTime() + lead * 60_000) {
    const earliest = earliestWanted(hours, now, timeZone, lead);
    if (earliest) return `too-early:${field}:${earliest.toISOString()}`;
  }
  if (!hours || wantedOpen(hours, at, timeZone)) return undefined;
  const next = nextOpening(hours, at, timeZone);
  return `outside-hours:${field}${next ? `:${next.toISOString()}` : ""}`;
}

/** "Monday to Thursday 11:00 to 20:00, Friday and Saturday 11:00 to 22:00". */
export function hoursText(hours: Hours): string {
  const clock = (m: number) => clockText(Math.floor(m / 60) % 24, m % 60);
  const spans = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) =>
    (hours[day] ?? []).map(([a, b]) => w.opening.span(clock(a), clock(b))).join(", "),
  );
  return spans
    .flatMap((text, first) => {
      if (!text || spans[first - 1] === text) return [];
      let last = first;
      while (spans[last + 1] === text) last++;
      const [from, until] = [w.weekdays[first] as string, w.weekdays[last] as string];
      return `${last > first ? w.opening.days(from, until, last === first + 1) : from} ${text}`;
    })
    .join(", ");
}
