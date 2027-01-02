// Smithable app kit: opening hours (docs/design/orders.md §3), in the app's time zone: whether
// a moment is open, when it next opens, the times an order may be wanted for, and the hours in words.
import { clockText } from "./time-text";
import { w } from "./words";
import { instantOf, wallTime } from "./zoned";

/** Minutes after midnight, [opens, closes). */
export type Span = [number, number];
/** Each open weekday's spans: mon, tue, … sun. A day not named is closed. */
export type Hours = Partial<Record<string, Span[]>>;

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const dayOf = (date: string) => DAYS[new Date(`${date}T00:00:00Z`).getUTCDay()] as string;
const minutesOf = (wall: string) => Number(wall.slice(11, 13)) * 60 + Number(wall.slice(14, 16));
const clock = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Whether the hours are open at a moment. */
export function openAt(hours: Hours, now: Date, timeZone?: string): boolean {
  const wall = wallTime(now, timeZone);
  const minute = minutesOf(wall);
  return (hours[dayOf(wall.slice(0, 10))] ?? []).some(([a, b]) => minute >= a && minute < b);
}

/** The next moment the hours open after `now`; undefined when they never do. */
export function nextOpening(hours: Hours, now: Date, timeZone?: string): Date | undefined {
  const today = wallTime(now, timeZone).slice(0, 10);
  for (let d = 0; d <= 14; d++) {
    const date = addDays(today, d);
    for (const [opens] of hours[dayOf(date)] ?? []) {
      const at = instantOf(`${date}T${clock(opens)}`, timeZone);
      // Opening in the hour the clocks skip, the day may have no open minute at all.
      if (at > now && openAt(hours, at, timeZone)) return at;
    }
  }
  return undefined;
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
