// Smithable app kit: the numbers a dashboard shows, worked out from records the viewer may read.
import { wallTime } from "./zoned";

/** The sum of a number over records; empty values count as nothing. */
export function sum<R>(rows: R[], value: (row: R) => unknown): number {
  return rows.reduce((total, row) => total + (Number(value(row)) || 0), 0);
}

/** The average of a number over records that have one, or null when none do. */
export function average<R>(rows: R[], value: (row: R) => unknown): number | null {
  const numbers = rows.map(value).filter((v) => v !== null && v !== undefined) as number[];
  return numbers.length ? sum(numbers, Number) / numbers.length : null;
}

/** The span of a chart's bars (docs/design/intents.md §5). */
export type Period = "week" | "month" | "quarter" | "year";

/** How many bars a period has: eight weeks, six months, four quarters, three years. */
const SPAN: Record<Period, number> = { week: 8, month: 6, quarter: 4, year: 3 };

/** A day as "2026-10-29": a date as it is, a date and time in the app's time zone. */
function dayOf(value: unknown, timeZone: string): string | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  // A date and time, as a Date or as its text, is the day it is in the app's time zone.
  const text = String(value);
  if (value instanceof Date || text.includes("T"))
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(value instanceof Date ? value : new Date(text));
  return text.slice(0, 10);
}

/** The bar a day falls in: its week's Monday ("2026-10-26"), "2026-10", "2026-Q4" or "2026". */
function bucketOf(day: string, period: Period): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  if (period === "year") return String(y);
  if (period === "quarter") return `${y}-Q${Math.ceil(m / 3)}`;
  if (period === "month") return day.slice(0, 7);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}

/** The bar `steps` before a bar. */
function before(bucket: string, period: Period, steps: number): string {
  if (period === "year") return String(Number(bucket) - steps);
  if (period === "quarter") {
    const [y, q] = bucket.split("-Q").map(Number) as [number, number];
    const n = y * 4 + (q - 1) - steps;
    return `${Math.floor(n / 4)}-Q${(n % 4) + 1}`;
  }
  if (period === "month") {
    const [y, m] = bucket.split("-").map(Number) as [number, number];
    return new Date(Date.UTC(y, m - 1 - steps, 1)).toISOString().slice(0, 7);
  }
  const date = new Date(`${bucket}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 7 * steps);
  return date.toISOString().slice(0, 10);
}

/** What a chart measures: how many records, the sum of a number, or its average. */
export type Measure = "count" | "sum" | "average";

/**
 * One bucket of a chart: its key (a period as "2026-10", "2026-Q4", "2026", a week's Monday, or a
 * choice's value) and its figure. A count or sum with no records in it is 0; an average with no
 * number in it is null, missing rather than zero.
 */
export type Bucket = { key: string; value: number | null };

/**
 * What a chart shows (docs/design/dashboard-and-section-charts.md): its buckets in order, and how
 * many records went into them, so no records at all reads apart from a legitimate total of 0.
 */
export type Aggregate = { measure: Measure; buckets: Bucket[]; records: number };

/** How a chart groups: by a date's periods, or by a choice's values in the choice's order. */
export type Grouping<R> =
  | { by: "period"; date: (row: R) => unknown; period: Period; timeZone: string; inside?: boolean }
  | { by: "choice"; choice: (row: R) => unknown; values: readonly string[] };

/** A bucket's running total and how many numbers it holds: an average is the one over the other. */
type Tally = { total: number; count: number };

/**
 * The one calculation every chart shares, over the records the viewer may read, already narrowed.
 * A record with no date or no choice value is left out. By a date: up to the latest record's
 * period, eight weeks (from Monday), six months, four quarters or three years, in the app's time
 * zone; `inside` (a dashboard's period) gives only the periods from the first record's to the
 * last's. By a choice: a bar per value some record has, in the choice's order, and for an average
 * none for a value whose records hold no number.
 */
export function aggregate<R>(
  rows: R[],
  measure: Measure,
  value: (row: R) => unknown,
  group: Grouping<R>,
): Aggregate {
  const tallies = new Map<string, Tally>();
  let records = 0;
  for (const row of rows) {
    const key =
      group.by === "period"
        ? bucketOfDay(dayOf(group.date(row), group.timeZone), group.period)
        : textOf(group.choice(row));
    if (key === undefined) continue;
    records++;
    const tally = tallies.get(key) ?? { total: 0, count: 0 };
    const raw = measure === "count" ? 1 : value(row);
    if (raw !== null && raw !== undefined && raw !== "") {
      tally.total += measure === "average" ? Number(raw) : Number(raw) || 0;
      tally.count += 1;
    }
    tallies.set(key, tally);
  }
  const figure = (key: string): number | null => {
    const tally = tallies.get(key);
    if (measure === "average") return tally?.count ? tally.total / tally.count : null;
    return tally?.total ?? 0;
  };
  return {
    measure,
    buckets: keysOf(group, [...tallies.keys()]).map((key) => ({ key, value: figure(key) })),
    records,
  };

  function keysOf(g: Grouping<R>, seen: string[]): string[] {
    if (g.by === "choice")
      return g.values.filter(
        (v) => tallies.has(v) && (measure !== "average" || figure(v) !== null),
      );
    const sorted = seen.sort();
    const last = sorted.at(-1);
    if (!last) return [];
    const first = sorted[0] ?? last;
    let count = SPAN[g.period];
    if (g.inside) for (count = 1; before(last, g.period, count - 1) > first; ) count++;
    return Array.from({ length: count }, (_, i) => before(last, g.period, count - 1 - i));
  }
}

const textOf = (v: unknown) => (v === null || v === undefined || v === "" ? undefined : String(v));
const bucketOfDay = (day: string | undefined, period: Period) =>
  day === undefined ? undefined : bucketOf(day, period);

/** The newest records first: the highest ids. */
export function latest<R extends { id: number }>(rows: R[], limit: number): R[] {
  return [...rows].sort((a, b) => b.id - a.id).slice(0, limit);
}

/** A date `days` after another, both "YYYY-MM-DD". */
const dayAfter = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * What is due (look-gap §4): the rows whose date falls before the end of the span from today, in
 * the app's time zone, earliest first, the overdue (before today) marked. A date-time counts by
 * its day there; a row without one is left out.
 */
export function due<R>(
  rows: R[],
  when: (row: R) => unknown,
  within: { amount: number; unit: "day" | "week" },
  timeZone: string,
  now = new Date(),
): { row: R; day: string; overdue: boolean }[] {
  const today = wallTime(now, timeZone).slice(0, 10);
  const end = dayAfter(today, within.amount * (within.unit === "week" ? 7 : 1));
  const dayOf = (value: unknown) =>
    value instanceof Date
      ? wallTime(value, timeZone).slice(0, 10)
      : typeof value === "string" && value
        ? value.slice(0, 10)
        : undefined;
  return rows
    .flatMap((row) => {
      const day = dayOf(when(row));
      return day && day < end ? [{ row, day, overdue: day < today }] : [];
    })
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}
