import { expect, test } from "vitest";

// The kit's show-window.ts, as the generated apps get it (a path the build does not follow): a
// record's window in words, in a zone given (docs/design/show-window.md §5).
const path: string = "../templates/src/kit/show-window.ts";
type Instant = Date | string | null | undefined;
const kit = (await import(path)) as {
  windowState(from: Instant, until: Instant, now?: Date): "waiting" | "shown" | "ended";
  windowLine(from: Instant, until: Instant, zone?: string): string;
  windowMark(from: Instant, until: Instant, zone?: string, now?: Date): string | undefined;
  windowBanner(from: Instant, until: Instant, zone?: string, now?: Date): string | undefined;
};

const zone = "Europe/Mariehamn";
const now = new Date("2026-12-10T12:00:00Z");
// Saturday 12 December 18:00 and Monday 7 December 22:00 in Mariehamn (UTC+2).
const saturday = new Date("2026-12-12T16:00:00Z");
const monday = new Date("2026-12-07T20:00:00Z");

test("where a record stands: waiting, on show, ended; an empty time is no limit", () => {
  expect(kit.windowState(saturday, null, now)).toBe("waiting");
  expect(kit.windowState(monday, saturday, now)).toBe("shown");
  expect(kit.windowState(null, monday, now)).toBe("ended");
  expect(kit.windowState(null, null, now)).toBe("shown");
  expect(kit.windowState("", "", now)).toBe("shown");
  // "until" itself is no longer on show, "from" is.
  expect(kit.windowState(now, null, now)).toBe("shown");
  expect(kit.windowState(null, now, now)).toBe("ended");
});

test("the form's line says what the two times mean together, each line of words", () => {
  expect(kit.windowLine(saturday, null, zone)).toBe("Shown from Saturday 12 December, 18:00");
  expect(kit.windowLine(null, monday, zone)).toBe("Shown until Monday 7 December, 22:00");
  expect(kit.windowLine(monday, saturday, zone)).toBe(
    "Shown from Monday 7 December, 22:00 until Saturday 12 December, 18:00",
  );
  // Both cleared: always shown.
  expect(kit.windowLine(null, null, zone)).toBe("Always shown");
});

test("a list's mark and the banner: only a record not on show now has one", () => {
  expect(kit.windowMark(saturday, null, zone, now)).toBe("From 12 Dec, 18:00");
  expect(kit.windowMark(null, monday, zone, now)).toBe("Ended 7 Dec");
  expect(kit.windowMark(monday, saturday, zone, now)).toBeUndefined();
  expect(kit.windowBanner(saturday, null, zone, now)).toBe(
    "Not on show: visitors see this from Saturday 12 December, 18:00.",
  );
  expect(kit.windowBanner(null, monday, zone, now)).toBe(
    "Not on show: visitors stopped seeing this on Monday 7 December, 22:00.",
  );
  expect(kit.windowBanner(null, null, zone, now)).toBeUndefined();
});
