import { expect, test } from "vitest";

// The names of the approved surface (surface.ts) no other test calls, as the generated apps get
// them (paths the build does not follow).
const kit = async <T>(file: string) => (await import(`../templates/src/kit/${file}.ts`)) as T;
interface When {
  year: number;
  month: number;
  day: number;
  weekday: number;
  hour: number;
  minute: number;
}
const { dayText, fileSize, instantText, spanText } = await kit<{
  dayText(day: string): string;
  fileSize(bytes: number): string;
  instantText(at: Date, timeZone?: string): string;
  spanText(
    from: Date | string | null,
    to: Date | string | null,
    dateOnly: boolean,
    timeZone?: string,
  ): string | undefined;
}>("format");
const { clockText, dateText, shownZone, wallClock, whenAt, whenOf } = await kit<{
  clockText(hour: number, minute: number): string;
  dateText(when: When, shown?: { weekday?: boolean; year?: boolean; time?: boolean }): string;
  shownZone(appZone?: string): string | undefined;
  wallClock(time: string): string;
  whenAt(instant: Date, appZone?: string): When;
  whenOf(text: string): When;
}>("time-text");
const { dayAfter } = await kit<{ dayAfter(day: string, days: number): string }>("zoned");
const { language } = await kit<{ language(): string }>("words");

const ZONE = "Europe/Mariehamn";

test("dates and times as custom code writes them", () => {
  expect(dayAfter("2026-12-31", 1)).toBe("2027-01-01");
  expect(dayText("2026-11-05")).toBe("5 Nov 2026");
  expect(clockText(9, 5)).toBe("09:05");
  expect(wallClock("9:00")).toBe("09:00");
  expect(whenOf("2026-11-05T09:30")).toMatchObject({ month: 11, day: 5, weekday: 3, hour: 9 });
  const at = new Date("2026-11-05T12:30:00Z");
  expect(whenAt(at, ZONE)).toMatchObject({ day: 5, hour: 14, minute: 30 });
  expect(dateText(whenAt(at, ZONE), { year: true })).toBe("5 Nov 2026");
  expect(instantText(at, ZONE)).toContain("14:30");
  // A visitor has no zone of their own: the app's.
  expect(shownZone(ZONE)).toBe(ZONE);
});

test("a start and an end, in the app's zone whatever the machine's (T3591)", () => {
  const span = (from: string | null, to: string | null) =>
    spanText(from && new Date(from), to && new Date(to), false, ZONE);
  // Summer time (UTC+3) and winter time (UTC+2).
  expect(span("2026-10-12T19:00:00Z", "2026-10-12T20:00:00Z")).toBe("12 Oct 2026, 22:00–23:00");
  expect(span("2026-11-12T19:00:00Z", "2026-11-12T20:00:00Z")).toBe("12 Nov 2026, 21:00–22:00");
  // One day in UTC, two on Åland.
  expect(span("2026-10-12T20:00:00Z", "2026-10-12T22:30:00Z")).toBe(
    "12 Oct 2026, 23:00 – 13 Oct 2026, 01:30",
  );
  expect(span("2026-10-12T19:00:00Z", null)).toBe("From 12 Oct 2026, 22:00");
  expect(span(null, "2026-10-12T19:00:00Z")).toBe("Until 12 Oct 2026, 22:00");
  expect(span(null, null)).toBeUndefined();
  expect(spanText("2026-10-12", "2026-10-14", true)).toBe("12 Oct 2026 – 14 Oct 2026");
  expect(spanText("2026-10-12", "2026-10-12", true)).toBe("12 Oct 2026");
});

test("a file's size, and the page's language", () => {
  expect(fileSize(820_000)).toMatch(/kB$/);
  expect(fileSize(2_400_000)).toMatch(/^2\.4\u00a0MB$/);
  expect(language()).toBe("en");
});
