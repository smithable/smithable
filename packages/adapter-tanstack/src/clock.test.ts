import { expect, test } from "vitest";

// The kit's clock.ts, as the generated apps get it (a path the build does not follow).
const path: string = "../templates/src/kit/clock.ts";
type Clock = { every: string; at: string } | { cron: string };
const kit = (await import(path)) as {
  names(clock: Clock, wall: string): boolean;
  latestDue(clock: Clock, since: Date, now: Date, timeZone?: string): string | undefined;
  latestMoment(
    clock: Clock,
    since: Date,
    now: Date,
    timeZone?: string,
  ): { wall: string; at: number } | undefined;
  nextMoment(clock: Clock, after: Date, until: Date, timeZone?: string): number | undefined;
  tooSoonAfterRecovery(previous: number, recovered: number, next: number): boolean;
};
const ZONE = "Europe/Mariehamn"; // EET, EEST in summer (UTC+2, +3)

test("every names its day and time: a weekday, the first of a week or a month, a weekday's name", () => {
  // Thursday 22 October 2026.
  expect(kit.names({ every: "day", at: "08:00" }, "2026-10-22T08:00")).toBe(true);
  expect(kit.names({ every: "day", at: "08:00" }, "2026-10-22T08:01")).toBe(false);
  expect(kit.names({ every: "weekday", at: "08:00" }, "2026-10-22T08:00")).toBe(true);
  expect(kit.names({ every: "weekday", at: "08:00" }, "2026-10-24T08:00")).toBe(false);
  expect(kit.names({ every: "week", at: "08:00" }, "2026-10-26T08:00")).toBe(true);
  expect(kit.names({ every: "month", at: "06:00" }, "2026-11-01T06:00")).toBe(true);
  expect(kit.names({ every: "month", at: "06:00" }, "2026-11-02T06:00")).toBe(false);
  expect(kit.names({ every: "thursday", at: "17:30" }, "2026-10-22T17:30")).toBe(true);
  expect(kit.names({ every: "friday", at: "17:30" }, "2026-10-22T17:30")).toBe(false);
});

test("a cron expression: lists, ranges, steps, either day field, Sunday as 0 or 7", () => {
  expect(kit.names({ cron: "0 6 25 * *" }, "2026-10-25T06:00")).toBe(true);
  expect(kit.names({ cron: "0 6 25 * *" }, "2026-10-24T06:00")).toBe(false);
  expect(kit.names({ cron: "*/15 8-18 * * 1-5" }, "2026-10-22T09:45")).toBe(true);
  expect(kit.names({ cron: "*/15 8-18 * * 1-5" }, "2026-10-22T09:50")).toBe(false);
  expect(kit.names({ cron: "0,30 9 * * *" }, "2026-10-22T09:30")).toBe(true);
  expect(kit.names({ cron: "0 8-18/2 * * *" }, "2026-10-22T10:00")).toBe(true);
  expect(kit.names({ cron: "0 8-18/2 * * *" }, "2026-10-22T11:00")).toBe(false);
  // The 1st of the month or any Monday.
  expect(kit.names({ cron: "0 7 1 * 1" }, "2026-10-26T07:00")).toBe(true);
  expect(kit.names({ cron: "0 7 * * 7" }, "2026-10-25T07:00")).toBe(true);
  expect(kit.names({ cron: "0 7 * * 0" }, "2026-10-25T07:00")).toBe(true);
  // A step on "*" counts from the field's first value: odd days of the month, from the 1st.
  expect(kit.names({ cron: "0 0 */2 * *" }, "2026-10-01T00:00")).toBe(true);
  expect(kit.names({ cron: "0 0 */2 * *" }, "2026-10-02T00:00")).toBe(false);
  expect(kit.names({ cron: "0 0 1 */3 *" }, "2026-04-01T00:00")).toBe(true);
  // Monday, Wednesday, Friday: not Sunday as 7.
  expect(kit.names({ cron: "0 9 * * 1/2" }, "2026-10-25T09:00")).toBe(false);
  expect(kit.names({ cron: "0 9 * * 5-7" }, "2026-10-25T09:00")).toBe(true);
  // A start with a step runs to the field's last value: 5, 20, 35, 50.
  expect(kit.names({ cron: "5/15 * * * *" }, "2026-10-22T09:35")).toBe(true);
  expect(kit.names({ cron: "5/15 * * * *" }, "2026-10-22T09:30")).toBe(false);
});

test("the latest time due in a stretch, in the app's zone, once however long it was", () => {
  const clock = { every: "day", at: "08:00" };
  // 08:00 in Mariehamn is 05:00 UTC in October before the change.
  const now = new Date("2026-10-22T05:00:30Z");
  expect(kit.latestDue(clock, new Date("2026-10-22T04:59:00Z"), now, ZONE)).toBe(
    "2026-10-22T08:00",
  );
  // The minute after: nothing new.
  expect(
    kit.latestDue(clock, new Date("2026-10-22T05:00:00Z"), new Date("2026-10-22T05:01:30Z"), ZONE),
  ).toBeUndefined();
  // Down for three days: one run, for the latest.
  expect(
    kit.latestDue(clock, new Date("2026-10-19T00:00:00Z"), new Date("2026-10-22T12:00:00Z"), ZONE),
  ).toBe("2026-10-22T08:00");
});

test("the spring change's missing hour runs at the next minute, as written; the autumn's repeated hour once", () => {
  // 29 March 2026: 03:00 local becomes 04:00 (01:00 UTC).
  const clock = { every: "day", at: "03:30" };
  expect(
    kit.latestDue(clock, new Date("2026-03-29T00:59:00Z"), new Date("2026-03-29T01:00:30Z"), ZONE),
  ).toBe("2026-03-29T03:30");
  // 25 October 2026: 04:00 local goes back to 03:00 (01:00 UTC); 03:30 comes twice.
  const autumn = { every: "day", at: "03:30" };
  expect(
    kit.latestDue(autumn, new Date("2026-10-25T00:29:00Z"), new Date("2026-10-25T00:30:30Z"), ZONE),
  ).toBe("2026-10-25T03:30");
  expect(
    kit.latestDue(autumn, new Date("2026-10-25T01:29:00Z"), new Date("2026-10-25T01:30:30Z"), ZONE),
  ).toBe("2026-10-25T03:30");
});

test("a sparse clock looks all the way back to its saved time", () => {
  expect(
    kit.latestDue(
      { cron: "0 6 29 2 *" },
      new Date("2024-01-01T10:00:00Z"),
      new Date("2026-04-04T10:00:00Z"),
      "UTC",
    ),
  ).toBe("2024-02-29T06:00");
});

test("a skipped wall time has the instant when it actually falls due", () => {
  const found = kit.latestMoment(
    { every: "day", at: "03:30" },
    new Date("2026-03-29T00:59:00Z"),
    new Date("2026-03-29T01:00:30Z"),
    ZONE,
  );
  expect(found).toEqual({ wall: "2026-03-29T03:30", at: Date.parse("2026-03-29T01:00:00Z") });
});

test("only a next run less than half its actual gap after recovery is too soon", () => {
  const previous = Date.parse("2026-12-25T18:00:00Z");
  const next = Date.parse("2026-12-26T18:00:00Z");
  expect(kit.tooSoonAfterRecovery(previous, Date.parse("2026-12-26T17:00:00Z"), next)).toBe(true);
  expect(kit.tooSoonAfterRecovery(previous, Date.parse("2026-12-26T06:00:00Z"), next)).toBe(false);
  expect(kit.tooSoonAfterRecovery(previous, next, next)).toBe(false);
});

test("the next time due is the first after now, in the app's zone, over the days it skips and the clock changes", () => {
  const year = 366 * 24 * 60 * 60 * 1000;
  const next = (clock: Clock, after: string, zone = ZONE) => {
    const at = kit.nextMoment(clock, new Date(after), new Date(Date.parse(after) + year), zone);
    return at === undefined ? undefined : new Date(at).toISOString().slice(0, 16);
  };
  const daily = { every: "day", at: "08:00" };
  expect(next(daily, "2026-10-22T04:59:59Z")).toBe("2026-10-22T05:00");
  expect(next(daily, "2026-10-22T05:00:00Z")).toBe("2026-10-23T05:00");
  // Over the autumn change: 08:00 is an hour later in UTC.
  expect(next(daily, "2026-10-24T05:00:00Z")).toBe("2026-10-25T06:00");
  expect(next({ every: "month", at: "06:00" }, "2026-10-22T05:00:00Z")).toBe("2026-11-01T04:00");
  expect(next({ cron: "*/15 8-18 * * 1-5" }, "2026-10-23T16:00:00Z")).toBe("2026-10-26T06:00");
  // 29 February and a date there never is.
  expect(next({ cron: "0 0 1 1 *" }, "2026-01-01T00:00:00Z", "UTC")).toBe("2027-01-01T00:00");
  expect(next({ cron: "0 0 31 2 *" }, "2026-10-22T05:00:00Z")).toBe(undefined);
  // The spring change skips 03:30: due at the first minute after it. The autumn's second 03:30 is a time too.
  const night = { every: "day", at: "03:30" };
  expect(next(night, "2026-03-28T22:00:00Z")).toBe("2026-03-29T01:00");
  // Every next time is the latest one when it has come.
  for (const clock of [daily, night, { cron: "7 */5 * * *" }, { every: "sunday", at: "00:00" }])
    for (let t = Date.parse("2026-03-26T00:00:00Z"), i = 0; i < 12; i++) {
      const at = kit.nextMoment(clock, new Date(t), new Date(t + year), ZONE) as number;
      expect(kit.latestMoment(clock, new Date(t), new Date(at), ZONE)?.at).toBe(at);
      if (at - t > 60_000)
        expect(kit.latestMoment(clock, new Date(t), new Date(at - 60_000), ZONE)).toBe(undefined);
      t = at;
    }
});
