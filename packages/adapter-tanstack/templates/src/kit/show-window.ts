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

/**
 * A list's mark, and a reading page's badge, on a record not on show now: none when it is.
 * `fromWord` is the maker's word for From (show-window.md §9), said before the time.
 */
export function windowMark(
  from: Instant,
  until: Instant,
  zone?: string,
  now = new Date(),
  fromWord?: string,
): string | undefined {
  const state = windowState(from, until, now);
  const start = at(from);
  const end = at(until);
  if (state === "waiting" && start)
    return fromWord ? `${fromWord} ${short(start, zone)}` : w.markFrom(short(start, zone));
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

/**
 * Looking at another time (show-window.md §6): the tab keeps the chosen time in its own session,
 * never saved to the app, and sends it with every call in this header.
 */
export const LOOK_HEADER = "x-look-at";
/** How far from now a chosen time may be: the server weighs one further away at now. */
export const LOOK_RANGE = 10 * 366 * 86_400_000;
/** Whether a time is one the server takes: within LOOK_RANGE of now. */
export const lookable = (at: number) =>
  Number.isSafeInteger(at) && at > 0 && Math.abs(at - Date.now()) < LOOK_RANGE;
const LOOK_KEY = "lookAt";

/** The time this tab looks at, when one was chosen; undefined on the server and at now. */
export function lookTime(): number | undefined {
  // Storage a browser refuses (a SecurityError) is no time chosen: the call goes on at now.
  try {
    const at = Number(sessionStorage.getItem(LOOK_KEY));
    return lookable(at) ? at : undefined;
  } catch {
    return undefined;
  }
}

/** Choose a time to look at, or undefined to go back to now; the bar hears of it at once. */
export function lookAtTime(at: number | undefined): void {
  // A time the server would not take is no time chosen; storage a browser refuses keeps now
  // (lookTime reads nothing from it then), and whoever follows the time is told either way.
  try {
    if (at === undefined || !lookable(at)) sessionStorage.removeItem(LOOK_KEY);
    else sessionStorage.setItem(LOOK_KEY, String(at));
  } catch {}
  window.dispatchEvent(new Event(LOOK_KEY));
}

/** Calls back when this tab's chosen time changes; returns the way to stop. */
export function onLookChange(change: () => void): () => void {
  window.addEventListener(LOOK_KEY, change);
  return () => window.removeEventListener(LOOK_KEY, change);
}

/** A chosen time as the bar says it: "Friday 12 December 18:00". */
export const lookText = (at: number, zone?: string) => long(new Date(at), zone);
