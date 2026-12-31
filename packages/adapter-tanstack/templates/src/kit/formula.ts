// Smithable app kit: the spreadsheet functions used by the formulas in src/generated/*.formulas.ts.
// Blank values behave like blank spreadsheet cells: 0 in arithmetic, "" in text.
import { app } from "#/generated/app";
import { now } from "./now";
import { instantOf, wallTime } from "./zoned";

type Value = unknown;

/** Thrown inside a formula that has no value, like a division by zero or a day after year 9999: `value` gives none for the whole. */
class NoValue extends Error {}

/** A formula's value, or null where it has none: never Infinity or NaN, and never 0 in its place. */
function value<T>(formula: () => T): T | null {
  try {
    return finite(formula());
  } catch (error) {
    if (error instanceof NoValue) return null;
    throw error;
  }
}

/** The value, unless it is a number that is none. */
function finite<T>(value: T): T {
  if (typeof value === "number" && !Number.isFinite(value)) throw new NoValue();
  return value;
}

const div = (a: number, b: number) => finite(a / b);

/** A missing field or an empty result. Zero and false are values. */
const ISBLANK = (value: Value) =>
  value == null || value === "" || (typeof value === "number" && !Number.isFinite(value));

/** Another formula's value: a formula that reads one without a value has none itself. */
function of<T>(value: T | null): T {
  if (value === null) throw new NoValue();
  return finite(value);
}

/** A number, or 0 for a blank value and a stored Infinity; NaN for a text that is no number. */
function n(value: Value): number {
  if (typeof value === "number") return Math.abs(value) === Number.POSITIVE_INFINITY ? 0 : value;
  const number = value == null || value === "" ? 0 : Number(value);
  return Number.isFinite(number) ? number : Number.NaN;
}

/** A number to nine decimals and, below the limit, fifteen digits, as the noise grows with the number; + 0 makes -0 plain 0. From 1e13 fifteen digits no longer hold the cents. */
function decimal(value: number, limit = 1e13): number {
  const digits = Math.abs(value) < limit ? Number(value.toPrecision(15)) : value;
  return Number(digits.toFixed(9)) + 0;
}

/** Text, or "" for a blank value. */
function t(value: Value): string {
  if (value == null) return "";
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

/** A date as YYYY-MM-DD, or "" for a blank value. */
function d(value: Value): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return value == null ? "" : String(value).slice(0, 10);
}

/** A date and time in ISO with its zone, as NOW() gives it. */
const INSTANT = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/;

/** Comparable form of a value: numbers, dates and text compare like in a spreadsheet. */
function key(value: Value): number | string {
  if (typeof value === "number") return decimal(value);
  if (typeof value === "boolean") return Number(value);
  return t(value);
}

/** A date and time's instant, whether it is a Date (as stored) or ISO text; else undefined. */
function instant(value: Value): number | undefined {
  if (value instanceof Date) return value.getTime();
  return typeof value === "string" && INSTANT.test(value) ? Date.parse(value) : undefined;
}

/**
 * A value set against a date and time: a plain date is the start of its day in the app's time
 * zone, and a blank one comes first.
 */
function moment(value: Value): number | string {
  // Before every instant, those before 1970 too, which are numbers below 0.
  if (value == null || value === "") return -Infinity;
  if (typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value)) {
    return instantOf(`${value}T00:00`, app.timeZone).getTime();
  }
  return instant(value) ?? key(value);
}

function compare(op: "=" | "<>" | "<" | ">" | "<=" | ">=", a: Value, b: Value): boolean {
  const timed = instant(a) !== undefined || instant(b) !== undefined;
  let x = timed ? moment(a) : key(a);
  let y = timed ? moment(b) : key(b);
  // Other text beside a date and time, which only a text field can hold, compares as text.
  if (timed && ((typeof x === "string" && x !== "") || (typeof y === "string" && y !== ""))) {
    x = t(a);
    y = t(b);
  }
  switch (op) {
    case "=":
      return x === y;
    case "<>":
      return x !== y;
    case "<":
      return x < y;
    case ">":
      return x > y;
    case "<=":
      return x <= y;
    case ">=":
      return x >= y;
  }
}

/**
 * Rounds half away from zero, like spreadsheets. Float noise is removed first, so 0.5 * 19.99 (9.995) rounds to 10.00 and 72.5 * 999.99 to 72,499.28.
 */
function ROUND(value: number, digits = 0): number {
  const scaled = decimal(Math.abs(value) * 10 ** digits, 1e15);
  return (Math.sign(value) * Math.round(scaled)) / 10 ** digits;
}

/** The day in the app's time zone. */
function TODAY(): string {
  return wallTime(now(), app.timeZone).slice(0, 10);
}

/** The current date and time, e.g. for "placed at" when a record is created. */
function NOW(): string {
  return now().toISOString();
}

function DATEADD(date: string, amount: number, unit: "day" | "month" | "year"): string {
  if (date === "") return "";
  const value = new Date(`${date}T00:00:00Z`);
  if (unit === "day") value.setUTCDate(value.getUTCDate() + amount);
  else {
    const day = value.getUTCDate();
    value.setUTCDate(1);
    if (unit === "month") value.setUTCMonth(value.getUTCMonth() + amount);
    else value.setUTCFullYear(value.getUTCFullYear() + amount);
    const last = new Date(
      Date.UTC(value.getUTCFullYear(), value.getUTCMonth() + 1, 0),
    ).getUTCDate();
    value.setUTCDate(Math.min(day, last)); // 31 January + 1 month is 28 or 29 February
  }
  // An amount that leaves the calendar gives no value.
  const year = value.getUTCFullYear();
  if (!(year >= 0 && year <= 9999)) throw new NoValue();
  return value.toISOString().slice(0, 10);
}

/**
 * The payment per period that repays `amount` over `periods` at `rate` per period (the
 * spreadsheet PMT, as a positive number); with no interest, the amount split evenly. Over no
 * periods there is no payment to name: no value, never 0, which would read as nothing to pay.
 */
function PMT(rate: number, periods: number, amount: number): number {
  if (!(periods > 0)) throw new NoValue();
  if (rate === 0) return amount / periods;
  const growth = (1 + rate) ** periods;
  return div(amount * rate * growth, growth - 1);
}

/** Whole calendar days from `start` to `end`; a date with a time is its day in the app's time zone. */
function DAYS(end: Value, start: Value): number {
  const day = (value: Value) => {
    const at = instant(value);
    return at === undefined ? d(value) : wallTime(new Date(at), app.timeZone).slice(0, 10);
  };
  const [to, from] = [day(end), day(start)];
  if (to === "" || from === "") return 0;
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** The related records a formula aggregates over (a list relation), or none. */
function list(value: Value): Record<string, unknown>[] {
  return Array.isArray(value) ? value : [];
}

const SUM = (values: number[]) => values.reduce((a, b) => a + b, 0);
/** Whether a field of a listed record holds a number: AVG, MIN and MAX skip an empty one, as a dashboard does. */
const has = (value: Value) =>
  value != null && value !== "" && Math.abs(Number(value)) !== Number.POSITIVE_INFINITY;
/** The numbers, when there are any: with none, their average, smallest and largest have no value. */
function some(values: number[]): number[] {
  if (!values.length) throw new NoValue();
  return values;
}
const AVG = (values: number[]) => SUM(values) / some(values).length;
const MIN = (values: number[]) => Math.min(...some(values));
const MAX = (values: number[]) => Math.max(...some(values));
/** The newest (LAST) or oldest (FIRST) record of a list by when it was made, then its number. */
const when = (row: Record<string, unknown>) => [
  new Date(String(row.createdAt ?? 0)).getTime() || 0,
  Number(row.id) || 0,
];
const newest = (rows: Record<string, unknown>[], last: boolean) =>
  rows.reduce<Record<string, unknown> | undefined>((best, row) => {
    if (!best) return row;
    const [a, b] = [when(row), when(best)] as [number[], number[]];
    const later = (a[0] as number) - (b[0] as number) || (a[1] as number) - (b[1] as number);
    return (last ? later > 0 : later < 0) ? row : best;
  }, undefined);
const LAST = <T>(rows: Record<string, unknown>[], value: (row: Record<string, unknown>) => T) => {
  const row = newest(rows, true);
  return row ? value(row) : null;
};
const FIRST = <T>(rows: Record<string, unknown>[], value: (row: Record<string, unknown>) => T) => {
  const row = newest(rows, false);
  return row ? value(row) : null;
};

/** Money is stored in cents; formulas work in whole currency units. */
const fromCents = (value: Value) => n(value) / 100;
const toCents = (value: number) => Math.round(ROUND(value, 2) * 100);

export const F = {
  value,
  div,
  of,
  n,
  decimal,
  t,
  d,
  compare,
  ISBLANK,
  ROUND,
  PMT,
  TODAY,
  NOW,
  DATEADD,
  DAYS,
  list,
  has,
  SUM,
  AVG,
  MIN,
  MAX,
  LAST,
  FIRST,
  fromCents,
  toCents,
};
