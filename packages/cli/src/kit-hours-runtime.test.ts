import { expect, test } from "vitest";

// The kit's hours.ts, as the generated apps get it (a path the build does not follow).
const path: string = "../../adapter-tanstack/templates/src/kit/hours.ts";
type Hours = Record<string, [number, number][]>;
const kit = (await import(path)) as {
  openAt(hours: Hours, now: Date, timeZone?: string): boolean;
  nextOpening(hours: Hours, now: Date, timeZone?: string): Date | undefined;
  earliestWanted(
    hours: Hours | undefined,
    now: Date,
    zone?: string,
    lead?: number,
  ): Date | undefined;
  wantedRefusal(
    field: string,
    at: Date,
    hours: Hours | undefined,
    now: Date,
    zone?: string,
    lead?: number,
  ): string | undefined;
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
const earliest = (now: string, lead?: number, of: Hours | undefined = hours) =>
  kit.earliestWanted(of, new Date(now), ZONE, lead)?.toISOString();
const refused = (at: string, now: string, lead?: number, of: Hours | undefined = hours) =>
  kit.wantedRefusal("wanted", new Date(at), of, new Date(now), ZONE, lead);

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

test("an opening in the hour the clocks skip is not offered: the next one that is open is", () => {
  // 03:15 to 03:45 on Sundays; on 28 March 2027 Helsinki goes from 03:00 to 04:00.
  expect(next("2027-03-27T12:00:00Z", { sun: [[195, 225]] })).toBe("2027-04-04T00:15:00.000Z");
});

test("hours the clocks open a second time are the next opening, on the night they go back", () => {
  // Helsinki, 31 October 2027: 04:00 becomes 03:00 at 01:00 UTC, in 02:30 to 03:30 once more.
  expect(next("2027-10-31T00:45:00Z", { sun: [[150, 210]] })).toBe("2027-10-31T01:00:00.000Z");
});

test("the earliest wanted time is the lead from now, or when the hours next open after it", () => {
  // Asked at 11:01, 20 minutes ahead: 11:25, on a five-minute step.
  expect(earliest("2026-10-12T08:01:00Z", 20)).toBe("2026-10-12T08:25:00.000Z");
  // 13:50 and 20 minutes is in the gap: the evening's opening. The close itself can be wanted.
  expect(earliest("2026-10-12T10:50:00Z", 20)).toBe("2026-10-12T14:00:00.000Z");
  expect(earliest("2026-10-12T10:40:00Z", 20)).toBe("2026-10-12T11:00:00.000Z");
  expect(earliest("2026-10-12T19:00:00Z", 90)).toBe("2026-10-19T08:00:00.000Z");
  // Always open: the lead alone. Never open: no time.
  expect(kit.earliestWanted(undefined, new Date("2026-10-12T01:00:00Z"), ZONE, 20)).toEqual(
    new Date("2026-10-12T01:20:00Z"),
  );
  expect(earliest("2026-10-12T08:00:00Z", 0, {})).toBeUndefined();
});

test("a wanted time past, too soon or outside the hours is refused, and one within them is not", () => {
  const now = "2026-10-12T08:01:00Z";
  const early = "too-early:wanted:2026-10-12T08:25:00.000Z";
  expect(refused("2026-10-11T09:00:00Z", now, 20)).toBe(early);
  expect(refused("2026-10-12T08:20:00Z", now, 20)).toBe(early);
  expect(refused("2026-10-12T08:21:00Z", now, 20)).toBeUndefined();
  expect(refused("2026-10-12T11:00:00Z", now, 20)).toBeUndefined();
  expect(refused("2026-10-12T11:01:00Z", now, 20)).toBe(
    "outside-hours:wanted:2026-10-12T14:00:00.000Z",
  );
  expect(refused("2026-10-13T09:00:00Z", now, 20)).toBe(
    "outside-hours:wanted:2026-10-19T08:00:00.000Z",
  );
  expect(refused("2026-10-19T09:00:00Z", now, 20)).toBeUndefined();
  // Without hours the lead still holds, and any later time will do.
  expect(kit.wantedRefusal("wanted", new Date(now), undefined, new Date(now), ZONE, 20)).toBe(
    "too-early:wanted:2026-10-12T08:25:00.000Z",
  );
  expect(
    kit.wantedRefusal(
      "wanted",
      new Date("2026-10-13T01:00:00Z"),
      undefined,
      new Date(now),
      ZONE,
      20,
    ),
  ).toBeUndefined();
});
