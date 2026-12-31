import { validateSpec } from "@smithable/core";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { formulaCompiler } from "./formulas.js";

const app = vi.hoisted(() => ({ timeZone: "UTC" }));
vi.mock("#/generated/app", () => ({ app }));

// The kit's formula.ts, as the generated apps get it (a path the build does not follow).
const path: string = "../templates/src/kit/formula.ts";
type Op = "=" | "<>" | "<" | ">" | "<=" | ">=";
const { F } = (await import(path)) as {
  F: {
    compare(op: Op, a: unknown, b: unknown): boolean;
    value<T>(formula: () => T): T | null;
    div(a: number, b: number): number;
    PMT(rate: number, periods: number, amount: number): number;
    of<T>(value: T | null): T;
    n(value: unknown): number;
    decimal(value: number): number;
    ROUND(value: number, digits?: number): number;
    SUM(values: number[]): number;
    toCents(value: number): number;
    TODAY(): string;
    NOW(): string;
    DATEADD(date: string, amount: number, unit: "day" | "month" | "year"): string;
    DAYS(end: unknown, start: unknown): number;
  };
};

/** The operators that hold between `a` and `b`. */
const holds = (a: unknown, b: unknown) =>
  (["=", "<>", "<", ">", "<=", ">="] as const).filter((op) => F.compare(op, a, b)).join(" ");
const LESS = "<> < <=";
const EQUAL = "= <= >=";
const MORE = "<> > >=";

test("generated ISBLANK sees missing values before spreadsheet coercion", () => {
  const { ir, diagnostics } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Tasks }
models:
  Task:
    fields:
      name: string!
      note: string
      hours: int
      done: bool
      dueOn: date
      ratio: { type: decimal, formula: '10 / hours' }
      missingNote: { type: bool, formula: 'ISBLANK(note)' }
      missingHours: { type: bool, formula: 'ISBLANK(hours)' }
      missingDone: { type: bool, formula: 'ISBLANK(done)' }
      missingDate: { type: bool, formula: 'ISBLANK(dueOn)' }
      missingRatio: { type: bool, formula: 'ISBLANK(ratio)' }
      overdue: { type: bool, formula: 'AND(NOT(ISBLANK(dueOn)), dueOn < TODAY())' }
`,
  });
  if (!ir?.models[0]) throw new Error(JSON.stringify(diagnostics));
  const model = ir.models[0];
  const { compile, stored, valued } = formulaCompiler(model, ir, model);
  const entries = model.fields.flatMap((f) => {
    if (!f.formula) return [];
    const body = valued(f.formula, stored(f, compile(f.formula, model, "r")));
    return [`${f.name}: (r) => ${body}`];
  });
  const read = new Function(
    "F",
    `const taskFormulas = { ${entries.join(", ")} };
    return (row) => Object.fromEntries(Object.entries(taskFormulas).map(([field, fn]) => [field, fn(row)]));`,
  )(F) as (row: Record<string, unknown>) => Record<string, unknown>;
  expect(read({})).toMatchObject({
    missingNote: true,
    missingHours: true,
    missingDone: true,
    missingDate: true,
    missingRatio: true,
    overdue: false,
  });
  expect(read({ note: "", hours: 0, done: false, dueOn: null })).toMatchObject({
    missingNote: true,
    missingHours: false,
    missingDone: false,
    missingDate: true,
    missingRatio: true,
    overdue: false,
  });
  expect(read({ hours: Infinity, dueOn: "" })).toMatchObject({
    missingHours: true,
    missingDate: true,
    overdue: false,
  });
  expect(read({ note: " ", hours: 2, done: true, dueOn: "2000-01-01" })).toMatchObject({
    missingNote: false,
    missingHours: false,
    missingDone: false,
    missingDate: false,
    missingRatio: false,
    overdue: true,
  });
});

describe("no value", () => {
  test("a division by nothing gives none to all that reads it, and a guard one", () => {
    const by = (people: number) => F.value(() => F.div(10, people));
    expect([by(4), by(0), F.value(() => F.div(0, 0))]).toEqual([2.5, null, null]);
    expect(F.value(() => (F.of(by(0)) > 1 ? "dear" : "cheap"))).toBeNull();
    expect(F.value(() => F.SUM([1, F.of(by(0))]))).toBeNull();
    const guarded = (people: number) =>
      F.value(() => (F.compare("=", people, 0) ? 0 : F.div(10, people)));
    expect([guarded(0), guarded(4)]).toEqual([0, 2.5]);
    expect(F.value(() => F.compare("<>", 0, 0) && F.div(1, 0) > 1)).toBe(false);
  });

  test("a payment over more periods than a number holds is none, in a comparison too", () => {
    expect(F.value(() => F.PMT(0.01, 1e6, 1_000) > 5)).toBeNull();
    expect(F.value(() => F.PMT(0, 4, 1_000))).toBe(250);
    // Over no periods too: a payment of 0 would read as nothing to pay.
    for (const rate of [0, 0.01])
      for (const none of [0, -1, F.n(null)])
        expect(F.value(() => F.PMT(rate, none, 1_000))).toBeNull();
  });

  test("a failure of another kind is not taken for a missing value", () => {
    expect(() =>
      F.value(() => {
        throw new TypeError("broken");
      }),
    ).toThrow("broken");
  });

  test("a stored number that is none is blank, and an impossible day is none", () => {
    expect([F.n(Number.POSITIVE_INFINITY), F.n(""), F.n("3")]).toEqual([0, 0, 3]);
    // A stored text that is no number is never taken for 0: what is worked out from it has no value.
    expect(F.n("x")).toBeNaN();
    expect(F.value(() => F.n("x") * 2)).toBeNull();
    expect(F.value(() => F.DATEADD("2026-12-30", 1e12, "day"))).toBeNull();
    // Never 0 days between a day and one that is not there.
    expect(F.value(() => F.DAYS(F.DATEADD("9999-12-31", 1, "day"), "9999-12-31"))).toBeNull();
    expect(F.DATEADD("2026-12-30", 1, "day")).toBe("2026-12-31");
  });
});

describe("compare", () => {
  // A stored date-time reaches a formula as a Date; NOW() and examples give ISO text.
  const at = "2026-12-23T12:00:00.000Z";
  test.each([
    ["Date, Date", new Date("2026-12-23T11:00:00Z"), new Date(at), LESS],
    ["Date, ISO text", new Date("2026-12-23T11:00:00Z"), at, LESS],
    ["ISO text, Date", "2026-12-23T13:00:00Z", new Date(at), MORE],
    ["the same instant", new Date(at), at, EQUAL],
    ["ISO text with an offset", "2026-12-23T14:00:00+02:00", at, EQUAL],
    ["ISO texts written differently", "2026-12-23T12:00Z", at, EQUAL],
    ["blank, Date", null, new Date(at), LESS],
    ["blank, ISO text", null, at, LESS],
    ["Date, blank", new Date(at), "", MORE],
    ["date, date", "2026-12-22", "2026-12-23", LESS],
    ["number, number", 3, 2, MORE],
    ["bool, bool", true, true, EQUAL],
    ["text, text", "a", "b", LESS],
    ["text, a date and time as text", "a", at, MORE],
    ["blank, blank", null, "", EQUAL],
  ])("%s", (_, a, b, expected) => {
    expect(holds(a, b)).toBe(expected);
  });

  // An instant before 1970 is a negative number, so a blank one must not count as 0.
  const early = "1969-07-20T20:17:00.000Z";
  test.each([
    ["blank, Date before 1970", null, new Date(early), LESS],
    ["Date before 1970, blank", new Date(early), null, MORE],
    ["empty text, ISO text before 1970", "", early, LESS],
    ["ISO text before 1970, empty text", early, "", MORE],
    ["blank, the start of 1970", null, new Date(0), LESS],
    ["the start of 1970, blank", new Date(0), null, MORE],
  ])("%s", (_, a, b, expected) => {
    expect(holds(a, b)).toBe(expected);
  });

  test("a date-time before NOW() is overdue", () => {
    expect(F.compare("<", new Date(Date.now() - 60_000), F.NOW())).toBe(true);
    expect(F.compare("<", new Date(Date.now() + 60_000), F.NOW())).toBe(false);
  });
});

describe("a number to nine decimals", () => {
  test("a sum compares as it is written", () => {
    const sum = F.SUM([0.1, 0.7]);
    expect(F.compare(">=", sum, 0.8)).toBe(true);
    expect(F.compare(">", 0.8, sum)).toBe(false);
    expect(holds(sum, 0.8)).toBe(EQUAL);
    expect(holds(0.8, sum)).toBe(EQUAL);
    expect(holds(F.SUM([-0.1, -0.7]), -0.8)).toBe(EQUAL);
  });

  test("the ninth decimal still tells two numbers apart", () => {
    expect(holds(0.800000001, 0.8)).toBe(MORE);
    expect(holds(0.799999999, 0.8)).toBe(LESS);
  });

  test.each([
    [F.SUM([0.1, 0.7]), 0.8],
    [F.SUM([7, 7, 9.1, 9.3, 7.6]) - 40, 0],
    [40 - F.SUM([7, 7, 9.1, 9.3, 7.6]), 0],
    [1 / 3, 0.333333333],
    [-2.5, -2.5],
    [123456789, 123456789],
  ])("%d is %d", (value, expected) => {
    expect(F.decimal(value)).toBe(expected);
  });
});

describe("an amount to the cent", () => {
  test.each([
    ["half a cent on a large amount", 72.5 * 999.99, 72499.28],
    ["the smallest one found a cent low before", 1983.5 * 16.83, 33382.31],
    ["1.005", 1.005, 1.01],
    ["9.995", 0.5 * 19.99, 10],
    ["VAT of 25.5% on 612,345.00", (612345 * 25.5) / 100, 156147.98],
    ["a hair below the half, from four decimals", 1000000.005 - 0.0001 * 0.0001, 1000000],
    ["just below the half", 72499.2749, 72499.27],
    ["just above the half", 72499.2751, 72499.28],
    // The limit: a number holds fifteen digits, and this one differs from the half in the sixteenth.
    ["the ninth decimal at a million is not seen", 1000000.005 - 0.000000001, 1000000.01],
    // The same at a hundred billion: with the cents counted as wholes, one decimal is left.
    ["just under half a cent at a hundred billion", 100000000000.0049, 100000000000.01],
  ])("%s", (_, value, expected) => {
    const cents = Math.round(expected * 100);
    expect(F.ROUND(value, 2)).toBe(expected);
    expect(F.ROUND(-value, 2)).toBe(-expected);
    expect(F.toCents(value)).toBe(cents);
    expect(F.toCents(-value)).toBe(-cents);
  });

  test("a long sum, and VAT on every amount, as whole numbers give them", () => {
    let sum = 0;
    let exact = 0;
    for (let i = 1; i <= 20_000; i++) {
      const cents = i * 4999 + 7; // up to a million
      const vat = Math.floor((cents * 255 + 500) / 1000);
      expect(F.toCents(((cents / 100) * 25.5) / 100)).toBe(vat);
      sum += cents / 1000;
      exact += cents;
      if (i % 100 === 0) expect(F.toCents(sum)).toBe(Math.floor((exact + 5) / 10));
    }
  });

  test("two large amounts a cent apart stay apart", () => {
    expect(F.decimal(10000000000000.01)).toBe(10000000000000.01);
    expect(holds(10000000000000, 10000000000000.01)).toBe(LESS);
    expect(holds(9999999999999.99, 10000000000000)).toBe(LESS);
  });

  test("a whole number keeps every digit", () => {
    expect(F.decimal(1234567890123457)).toBe(1234567890123457);
    expect(holds(1234567890123456, 1234567890123457)).toBe(LESS);
    expect(holds(1000000000000001, 1000000000000001.5)).toBe(LESS);
    expect(holds(999999999999999.9, 1000000000000001)).toBe(LESS);
  });
});

// A date-time field computed from a date holds the date's text, and compares with a date and time.
describe("a plain date against a date and time", () => {
  afterEach(() => void vi.useRealTimers());

  describe.each([
    // Half past midnight on the 23rd in Helsinki, where the UTC day is still the 22nd.
    ["Europe/Helsinki", "2026-12-22T22:30:00Z", "2026-12-22T22:00:00Z"],
    // Nine in the evening of the 23rd in New York, where the UTC day is already the 24th.
    ["America/New_York", "2026-12-24T02:00:00Z", "2026-12-23T05:00:00Z"],
  ])("in %s", (zone, instant, midnight) => {
    beforeEach(() => {
      app.timeZone = zone;
    });

    test.each([
      ["the day before", "2026-12-22", LESS, MORE],
      ["the same day, which counts from its start", "2026-12-23", LESS, MORE],
      ["the day after", "2026-12-24", MORE, LESS],
    ])("%s", (_, date, dateFirst, instantFirst) => {
      for (const at of [instant, new Date(instant)]) {
        expect(holds(date, at)).toBe(dateFirst);
        expect(holds(at, date)).toBe(instantFirst);
      }
    });

    test("the day's start is its midnight in the zone", () => {
      expect(holds("2026-12-23", new Date(midnight))).toBe(EQUAL);
      expect(holds(midnight, "2026-12-23")).toBe(EQUAL);
    });

    test("a date before NOW() is overdue", () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(instant));
      const overdue = (dueDate: string) => F.compare("<", dueDate, F.NOW());
      expect(overdue("2026-12-22")).toBe(true);
      expect(overdue("2026-12-24")).toBe(false);
    });
  });
});

describe("the day in the app's zone", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  test.each([
    // Just after midnight east of UTC, where the UTC day is still yesterday.
    ["Europe/Helsinki", "2026-12-31T22:30:00Z", "2027-01-01", "2027-01-02", "2027-02-01"],
    // Just after midnight west of UTC.
    ["America/New_York", "2027-01-01T05:30:00Z", "2027-01-01", "2027-01-02", "2027-02-01"],
    // Late evening west of UTC, where the UTC day is already tomorrow.
    ["America/New_York", "2027-01-01T02:00:00Z", "2026-12-31", "2027-01-01", "2027-01-31"],
  ])("%s at %s", (zone, instant, today, tomorrow, nextMonth) => {
    app.timeZone = zone;
    vi.setSystemTime(new Date(instant));
    expect(F.TODAY()).toBe(today);
    expect(F.DATEADD(F.TODAY(), 1, "day")).toBe(tomorrow);
    expect(F.DATEADD(F.TODAY(), 1, "month")).toBe(nextMonth);
    expect(F.DAYS(F.TODAY(), "2026-12-01")).toBe(today === "2027-01-01" ? 31 : 30);
    expect(F.DAYS(F.NOW(), "2026-12-01")).toBe(today === "2027-01-01" ? 31 : 30);
    expect(F.DAYS(F.NOW(), F.TODAY())).toBe(0);
  });

  test.each([
    // Twenty minutes over midnight in Helsinki are a day, and on one day in UTC they are none.
    ["Europe/Helsinki", "2026-12-30T22:10:00Z", "2026-12-30T21:50:00Z", 1],
    ["UTC", "2026-12-30T22:10:00Z", "2026-12-30T21:50:00Z", 0],
    // Nearly two days of hours, and one midnight between them.
    ["UTC", "2026-12-31T23:50:00Z", "2026-12-30T00:10:00Z", 1],
    // The clocks change in Helsinki on 28 March 2027 (a day of 23 hours) and 31 October (25).
    ["Europe/Helsinki", "2027-03-28T21:30:00Z", "2027-03-27T22:30:00Z", 1],
    ["Europe/Helsinki", "2027-03-28T20:30:00Z", "2027-03-27T22:30:00Z", 0],
    ["Europe/Helsinki", "2027-10-31T21:30:00Z", "2027-10-30T21:30:00Z", 0],
    ["Europe/Helsinki", "2027-10-31T22:30:00Z", "2027-10-30T21:30:00Z", 1],
    // Backwards, and beside a plain date, which is the same day in every zone.
    ["America/New_York", "2026-12-30T04:00:00Z", "2026-12-31T06:00:00Z", -2],
    ["America/New_York", "2027-01-01", "2026-12-31T04:00:00Z", 2],
    ["America/New_York", "2026-12-31T04:00:00Z", "2026-12-30", 0],
  ])("whole days in %s from %s back to %s", (zone, end, start, days) => {
    app.timeZone = zone;
    const stored = (value: string) => (value.includes("T") ? new Date(value) : value);
    expect(F.DAYS(end, start)).toBe(days);
    expect(F.DAYS(stored(end), stored(start))).toBe(days);
  });

  test("no days to or from an empty date with a time", () => {
    expect([F.DAYS(null, new Date()), F.DAYS(new Date(), ""), F.DAYS(null, null)]).toEqual([
      0, 0, 0,
    ]);
  });
});
