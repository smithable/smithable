import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const app = vi.hoisted(() => ({ timeZone: "UTC" }));
vi.mock("#/generated/app", () => ({ app }));

// The kit's formula.ts, as the generated apps get it (a path the build does not follow).
const path: string = "../templates/src/kit/formula.ts";
type Op = "=" | "<>" | "<" | ">" | "<=" | ">=";
const { F } = (await import(path)) as {
  F: {
    compare(op: Op, a: unknown, b: unknown): boolean;
    TODAY(): string;
    NOW(): string;
    DATEADD(date: string, amount: number, unit: "day" | "month" | "year"): string;
    DAYS(end: string, start: string): number;
  };
};

/** The operators that hold between `a` and `b`. */
const holds = (a: unknown, b: unknown) =>
  (["=", "<>", "<", ">", "<=", ">="] as const).filter((op) => F.compare(op, a, b)).join(" ");
const LESS = "<> < <=";
const EQUAL = "= <= >=";
const MORE = "<> > >=";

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

  test("a date-time before NOW() is overdue", () => {
    expect(F.compare("<", new Date(Date.now() - 60_000), F.NOW())).toBe(true);
    expect(F.compare("<", new Date(Date.now() + 60_000), F.NOW())).toBe(false);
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
  });
});
