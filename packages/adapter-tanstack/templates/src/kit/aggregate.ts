// Smithable app kit: the numbers a dashboard shows, worked out from records the viewer may read.
import { now } from "./now";
import { wallTime } from "./zoned";

/**
 * A value as a number to add: an empty one, or a stored one that is no number (Infinity), is 0. NaN
 * is a worked-out one without a value: it stays, and leaves what it is added to without one.
 */
function counted(value: unknown): number {
  return endless(value) ? 0 : Number(value ?? 0);
}
const endless = (value: unknown) => Math.abs(Number(value)) === Number.POSITIVE_INFINITY;

const orNone = (number: number) => (Number.isNaN(number) ? null : number);

/** The sum of a number over records; empty values count as nothing, and one without a value gives none. */
export function sum<R>(rows: R[], value: (row: R) => unknown): number | null {
  return orNone(rows.reduce((total, row) => total + counted(value(row)), 0));
}

/** The average of a number over records that have one, or null when none do. */
export function average<R>(rows: R[], value: (row: R) => unknown): number | null {
  const numbers = rows.map(value).filter((v) => v !== null && v !== undefined && !endless(v));
  const total = sum(numbers, Number);
  return numbers.length && total !== null ? total / numbers.length : null;
}

/** The span of a chart's bars (docs/design/intents.md §5). */
export type Period = "week" | "month" | "quarter" | "year";

/** How many bars a period has: eight weeks, six months, four quarters, three years. */
const SPAN: Record<Period, number> = { week: 8, month: 6, quarter: 4, year: 3 };

const DAY = 86_400_000;

/** A function that works out each answer once: many records share few days. */
function once<K, V>(work: (key: K) => V): (key: K) => V {
  const known = new Map<K, V>();
  return (key) => {
    if (!known.has(key)) known.set(key, work(key));
    return known.get(key) as V;
  };
}

/**
 * Says a value's day as "2026-10-29": a date as it is, a date and time (a Date, its milliseconds or
 * its text) in the app's time zone. The zone's distance from UTC is asked for once a day, not for
 * each value, as asking is slow; only on a day the clocks change is the moment itself asked for.
 */
function dayIn(timeZone: string): (value: unknown) => string | undefined {
  const format = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  /** How far the zone is ahead of UTC as a day of UTC begins. */
  const ahead = once((day: number) => {
    const wall = format.format(day * DAY);
    return Date.parse(`${wall.slice(0, 10)}T${wall.slice(-5)}Z`) - day * DAY;
  });
  const named = once((day: number) => new Date(day * DAY).toISOString().slice(0, 10));
  return (value) => {
    if (value === null || value === undefined || value === "") return undefined;
    if (typeof value === "string" && !value.includes("T")) return value.slice(0, 10);
    const at = typeof value === "number" ? value : new Date(value as Date | string).getTime();
    const day = Math.floor(at / DAY);
    if (ahead(day) !== ahead(day + 1)) return format.format(at).slice(0, 10);
    return named(Math.floor((at + ahead(day)) / DAY));
  };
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
export type Bucket = {
  key: string;
  value: number | null;
  /** Split by a series: each series value's figure in this bucket, by the same rules. */
  parts?: Record<string, number | null>;
};

/**
 * What a chart shows (docs/design/dashboard-and-section-charts.md): its buckets in order, and how
 * many records went into them, so no records at all reads apart from a legitimate total of 0.
 * Split by a series, `series` is the values some record has, in the choice's order.
 */
export type Aggregate = { measure: Measure; buckets: Bucket[]; records: number; series?: string[] };

/** A second group that splits each bucket (groupedBar, stackedBar): a choice and its values. */
export type Series<R> = { of: (row: R) => unknown; values: readonly string[] };

/** How a chart groups: by a date's periods, or by a choice's values in the choice's order. */
export type Grouping<R> =
  | { by: "period"; date: (row: R) => unknown; period: Period; timeZone: string; inside?: boolean }
  | { by: "choice"; choice: (row: R) => unknown; values: readonly string[] };

/** A bucket's running total and how many numbers it holds: an average is the one over the other. */
type Tally = { total: number; count: number };

/**
 * Records added up already, by the database (a data module's `tally`): those with this key and
 * series value, how many there are, the sum of their numbers and how many of them have one.
 */
export type Tallied = Tally & { key: unknown; part?: unknown; records: number };

/**
 * The one calculation every chart shares, over the records the viewer may read, already narrowed.
 * A record with no date or no choice value is left out. By a date: up to the latest record's
 * period that is not after today's (`at`), or the latest one's when every record is ahead, so one
 * dated far ahead does not empty the chart: eight weeks (from Monday), six months, four quarters or
 * three years, in the app's time zone; `inside` (a dashboard's period) gives only the periods from
 * the first record's to the last's. By a choice: a bar per value some record has, in the choice's
 * order, and for an average none for a value whose records hold no number. With `series`, a record
 * with no series value is left out too, and each bucket has a figure per series value some record
 * has: a count or sum none of its records reach is 0, an average with no number in it null.
 */
export function aggregate<R>(
  rows: R[],
  measure: Measure,
  value: (row: R) => unknown,
  group: Grouping<R>,
  series?: Series<R>,
  at = now(),
): Aggregate {
  const keyOf = group.by === "period" ? group.date : group.choice;
  return chart(
    rows.map((row) => {
      const raw = measure === "count" ? 1 : value(row);
      const none = raw === null || raw === undefined || raw === "" || endless(raw);
      return {
        key: keyOf(row),
        part: series?.of(row),
        records: 1,
        total: none ? 0 : counted(raw),
        count: none ? 0 : 1,
      };
    }),
    measure,
    group,
    series?.values,
    at,
  );
}

/** aggregate, over records the database has added up: by a date's periods or a choice's values. */
export function chart(
  groups: Tallied[],
  measure: Measure,
  by:
    | { by: "period"; period: Period; timeZone: string; inside?: boolean }
    | { by: "choice"; values: readonly string[] },
  series?: readonly string[],
  at = now(),
): Aggregate {
  const day = by.by === "period" ? dayIn(by.timeZone) : undefined;
  const barOf = once((of: string) => (by.by === "period" ? bucketOf(of, by.period) : of));
  const tallies = new Map<string, Tally>();
  /** Each bucket's tallies by series value. */
  const split = new Map<string, Map<string, Tally>>();
  let records = 0;
  for (const group of groups) {
    const of = day ? day(group.key) : textOf(group.key);
    const key = of === undefined ? undefined : barOf(of);
    // A series value the choice no longer has counts nowhere, as a missing one: the bar's total
    // stays the sum of its parts.
    const part = series ? textOf(group.part) : undefined;
    if (key === undefined || (series && (part === undefined || !series.includes(part)))) continue;
    records += group.records;
    tallies.set(key, add(tallies.get(key), group));
    if (part !== undefined) {
      const parts = split.get(key) ?? new Map<string, Tally>();
      parts.set(part, add(parts.get(part), group));
      split.set(key, parts);
    }
  }
  const figureOf = (tally: Tally | undefined): number | null =>
    orNone(
      measure === "average"
        ? tally?.count
          ? tally.total / tally.count
          : Number.NaN
        : (tally?.total ?? 0),
    );
  const figure = (key: string) => figureOf(tallies.get(key));
  const keys = keysOf([...tallies.keys()]);
  // The series some record in a shown bucket has: one seen only outside the window is not named.
  const shown = series?.filter((v) => keys.some((key) => split.get(key)?.has(v)));
  return {
    measure,
    buckets: keys.map((key) => ({
      key,
      value: figure(key),
      ...(shown
        ? { parts: Object.fromEntries(shown.map((s) => [s, figureOf(split.get(key)?.get(s))])) }
        : {}),
    })),
    records,
    ...(shown ? { series: shown } : {}),
  };

  function add(tally: Tally | undefined, more: Tally): Tally {
    const { total, count } = tally ?? { total: 0, count: 0 };
    return { total: total + more.total, count: count + more.count };
  }

  function keysOf(seen: string[]): string[] {
    if (by.by === "choice")
      return by.values.filter(
        (v) => tallies.has(v) && (measure !== "average" || figure(v) !== null),
      );
    const sorted = seen.sort();
    const today = barOf(day?.(at) ?? "");
    const past = by.inside ? sorted : sorted.filter((key) => key <= today);
    const last = past.at(-1) ?? sorted.at(-1);
    if (!last) return [];
    const first = sorted[0] ?? last;
    let count = SPAN[by.period];
    if (by.inside) for (count = 1; before(last, by.period, count - 1) > first; ) count++;
    return Array.from({ length: count }, (_, i) => before(last, by.period, count - 1 - i));
  }
}

/**
 * A stacked bar's parts, in the series' order: each starts where the parts of its sign before it
 * end, the positive ones above zero and the negative ones below, so +3 and −2 reach 3 and −2
 * rather than 1. A part of 0 or with no number takes no room.
 */
export function stack(
  parts: Record<string, number | null>,
  order: readonly string[],
): { key: string; from: number; to: number }[] {
  let up = 0;
  let down = 0;
  return order.flatMap((key) => {
    const v = parts[key] ?? 0;
    if (!v) return [];
    const from = v > 0 ? up : down;
    if (v > 0) up += v;
    else down += v;
    return [{ key, from, to: from + v }];
  });
}

const textOf = (v: unknown) => (v === null || v === undefined || v === "" ? undefined : String(v));

/** The newest records first: the highest ids. */
export function latest<R extends { id: number }>(rows: R[], limit: number): R[] {
  return [...rows].sort((a, b) => b.id - a.id).slice(0, limit);
}

/** A date `days` after another, both "YYYY-MM-DD". */
const dayAfter = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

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
