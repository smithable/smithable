// Smithable app kit: a record's show window in words (docs/design/show-window.md §5): where it
// stands now, the form's line, a list's mark and the banner. Display only: who may read a record
// outside its window is the server's rule (the data module's readable and reading).
import { dateText, whenAt } from "./time-text";
import { w } from "./words";

/** A windowed record's two times, as its row carries them. */
export const WINDOW_FIELDS = ["windowFrom", "windowUntil"];

type Instant = Date | string | number | null | undefined;
const at = (value: Instant) => (value == null || value === "" ? undefined : new Date(value));

/** Where a record stands at `now`: waiting for "from", on show, or ended at "until". */
export function windowState(
  from: Instant,
  until: Instant,
  now = new Date(),
): "waiting" | "shown" | "ended" {
  const start = at(from);
  const end = at(until);
  if (start && start.getTime() > now.getTime()) return "waiting";
  if (end && end.getTime() <= now.getTime()) return "ended";
  return "shown";
}

const long = (value: Date, zone?: string) =>
  dateText(whenAt(value, zone), { weekday: "long", month: "long", time: true });
const short = (value: Date, zone?: string) => dateText(whenAt(value, zone), { time: true });

/** The form's line under From and Until: what the two mean together. */
export function windowLine(from: Instant, until: Instant, zone?: string): string {
  const start = at(from);
  const end = at(until);
  if (start && end) return w.shownBetween(long(start, zone), long(end, zone));
  if (start) return w.shownFrom(long(start, zone));
  if (end) return w.shownUntil(long(end, zone));
  return w.alwaysShown;
}

/** A list's mark, and a reading page's badge, on a record not on show now: none when it is. */
export function windowMark(
  from: Instant,
  until: Instant,
  zone?: string,
  now = new Date(),
): string | undefined {
  const state = windowState(from, until, now);
  const start = at(from);
  const end = at(until);
  if (state === "waiting" && start) return w.markFrom(short(start, zone));
  if (state === "ended" && end) return w.markEnded(dateText(whenAt(end, zone)));
  return undefined;
}

/** The record page's banner for those who keep it, outside its window: none when on show. */
export function windowBanner(
  from: Instant,
  until: Instant,
  zone?: string,
  now = new Date(),
): string | undefined {
  const state = windowState(from, until, now);
  const start = at(from);
  const end = at(until);
  if (state === "waiting" && start) return w.notOnShowFrom(long(start, zone));
  if (state === "ended" && end) return w.notOnShowEnded(long(end, zone));
  return undefined;
}
