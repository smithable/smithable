import { expect, test } from "vitest";

// The kit's hours.ts, as the generated apps get it (a path the build does not follow).
const path: string = "../../adapter-tanstack/templates/src/kit/hours.ts";
type Hours = Record<string, [number, number][]>;
const kit = (await import(path)) as {
  openAt(hours: Hours, now: Date, timeZone?: string): boolean;
  nextOpening(hours: Hours, now: Date, timeZone?: string): Date | undefined;
  wantedTimes(hours: Hours, now: Date, timeZone?: string, lead?: number): Date[];
};

const ZONE = "Europe/Helsinki";
// Mondays 11:00 to 14:00 and 17:00 to 22:00. Helsinki is three hours ahead of UTC until 25 October
// 2026 and two after it; 12 October is a Monday.
const hours: Hours = {
  mon: [
    [660, 840],
    [1020, 1320],
  ],
};
const open = (moment: string, of = hours) => kit.openAt(of, new Date(moment), ZONE);
const next = (moment: string, of = hours) =>
  kit.nextOpening(of, new Date(moment), ZONE)?.toISOString();
const wanted = (moment: string, of: Hours, lead?: number) =>
  kit.wantedTimes(of, new Date(moment), ZONE, lead).map((t) => t.toISOString().slice(11, 16));

test("open from the minute it opens to the minute before it closes", () => {
  expect(open("2026-10-12T07:59:59Z")).toBe(false);
  expect(open("2026-10-12T08:00:00Z")).toBe(true);
  expect(open("2026-10-12T10:59:59Z")).toBe(true);
  expect(open("2026-10-12T11:00:00Z")).toBe(false);
  expect(open("2026-10-12T14:00:00Z")).toBe(true);
  expect(open("2026-10-13T08:00:00Z")).toBe(false);
});

test("the weekday is the app's, not UTC's", () => {
  // Sunday evening in UTC is Monday in Helsinki.
  expect(open("2026-10-11T21:00:00Z", { mon: [[0, 60]] })).toBe(true);
  expect(open("2026-10-11T21:00:00Z", { sun: [[0, 1440]] })).toBe(false);
});

test("the next opening is after now: later today, or up to a week from it", () => {
  expect(next("2026-10-12T07:59:00Z")).toBe("2026-10-12T08:00:00.000Z");
  expect(next("2026-10-12T08:00:00Z")).toBe("2026-10-12T14:00:00.000Z");
  expect(next("2026-10-13T08:00:00Z")).toBe("2026-10-19T08:00:00.000Z");
  // From one Monday evening to the next, over the end of summer time.
  expect(next("2026-10-19T20:00:00Z")).toBe("2026-10-26T09:00:00.000Z");
  expect(next("2026-10-12T08:00:00Z", {})).toBeUndefined();
});

test("an order is wanted at a quarter hour, from the lead time to the close", () => {
  // 11:05 to 11:30, asked at 11:00.
  const short: Hours = { mon: [[665, 690]] };
  expect(wanted("2026-10-12T08:00:00Z", short)).toEqual(["08:15", "08:30"]);
  expect(wanted("2026-10-12T08:00:00Z", short, 15)).toEqual(["08:15", "08:30"]);
  expect(wanted("2026-10-12T08:00:00Z", short, 16)).toEqual(["08:30"]);
  expect(wanted("2026-10-12T08:30:00Z", short)).toEqual(["08:30"]);
  expect(wanted("2026-10-12T08:31:00Z", short)).toEqual([]);
  expect(wanted("2026-10-13T08:00:00Z", short)).toEqual([]);
  // The spans still open: the last quarter of the first, and the second whole.
  const two: Hours = {
    mon: [
      [660, 690],
      [720, 735],
    ],
  };
  expect(wanted("2026-10-12T08:20:00Z", two)).toEqual(["08:30", "09:00", "09:15"]);
});
