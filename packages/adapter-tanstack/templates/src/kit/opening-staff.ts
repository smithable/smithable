// Smithable app kit: the staff's side of opening and closing for orders (docs/design/order-opening.md):
// what the sign shows, and which records a press on it writes. The rule itself is in order-opening.ts.
import { type Hours, hoursChange, openAt } from "./hours";
import { type Opening, ordering } from "./order-opening";
import { dayAfter, instantOf, wallTime } from "./zoned";

/** For how long a press holds: until the hours change, midnight, this time tomorrow, the next press. */
export const LENGTHS = ["hours", "today", "day", "always"] as const;
export type Length = (typeof LENGTHS)[number];

/** What staff ask for on the sign and in its dialogs. */
export type Press =
  | { to: "open" | "closed"; length: Length; note?: string | null }
  | { to: "hours" }
  | { to: "message"; note?: string | null }
  | { to: "plan"; from: Date; until: Date; note?: string | null }
  | { to: "unplan"; id: number };

/** What a press writes: the records it ends, or whose text it changes, and the one it adds. */
interface Written {
  change: { id: number; until?: Date; note?: string | null }[];
  add?: Omit<Opening, "id"> & { state: "open" | "closed" | null };
}

const running = (r: Opening, now: Date) => r.from <= now && (!r.until || r.until > now);
/** The decisions that hold now, the one that wins first. */
const holding = (rows: Opening[], now: Date) =>
  rows
    .filter((r) => r.state !== null && running(r, now))
    .sort((a, b) => +b.from - +a.from || b.id - a.id);
/** A decision without an end: staff open and close by hand, and the weekly hours change nothing. */
const byHand = (rows: Opening[], now: Date) => holding(rows, now).some((r) => !r.until);

/** When a press of this length ends: null never, undefined where the hours have no change to wait for. */
function end(rows: Opening[], hours: Hours | undefined, now: Date, length: Length, zone?: string) {
  if (length === "always") return null;
  if (length === "hours")
    return hours && !byHand(rows, now) ? hoursChange(hours, now, zone) : undefined;
  const wall = wallTime(now, zone);
  return instantOf(
    `${dayAfter(wall.slice(0, 10), 1)}T${length === "today" ? "00:00" : wall.slice(11)}`,
    zone,
  );
}

/**
 * What a press writes; undefined when it no longer fits. A timed decision ends the timed ones before
 * it and lies over one without an end, which holds again after it; one without an end ends them all.
 * What lies ahead stays.
 */
export function press(
  rows: Opening[],
  hours: Hours | undefined,
  now: Date,
  asked: Press,
  zone?: string,
): Written | undefined {
  const text = ("note" in asked && asked.note?.trim()) || null;
  const decisions = holding(rows, now);
  const ended = (some: Opening[]) => some.map((r) => ({ id: r.id, until: now }));
  if (asked.to === "hours") return { change: ended(decisions) };
  if (asked.to === "unplan") {
    // Ended as it would begin: it never holds, and its history stays.
    const plan = rows.find((r) => r.id === asked.id && r.state !== null && r.from > now);
    return plan && { change: [{ id: plan.id, until: plan.from }] };
  }
  if (asked.to === "plan")
    return asked.from > now && asked.until > asked.from
      ? {
          change: [],
          add: { state: "closed", from: asked.from, until: asked.until, note: text },
        }
      : undefined;
  if (asked.to === "message") {
    if (text === ordering(rows, hours, now, zone).menu(false).note) return { change: [] };
    // Customers read the winning decision's own text first, so that is the one to change.
    const own = decisions[0]?.note?.trim()
      ? [{ id: (decisions[0] as Opening).id, note: text }]
      : [];
    if (text && own.length) return { change: own };
    const change = [...own, ...ended(rows.filter((r) => r.state === null && running(r, now)))];
    return text ? { change, add: { state: null, from: now, until: null, note: text } } : { change };
  }
  const until = end(rows, hours, now, asked.length, zone);
  if (until === undefined) return undefined;
  return {
    change: ended(until ? decisions.filter((r) => r.until) : decisions),
    add: { state: asked.to, from: now, until, note: text },
  };
}

/** The records after a press, before it is made: what the sign's dialog says will follow. */
const after = (rows: Opening[], { change, add }: Written): Opening[] => [
  ...rows.map((r) => ({ ...r, ...change.find((c) => c.id === r.id) })),
  ...(add ? [{ ...add, id: Number.MAX_SAFE_INTEGER }] : []),
];

/** What the sign shows staff: the state, until when, what decides it, and what a press would give. */
export function sign(rows: Opening[], hours: Hours | undefined, now: Date, zone?: string) {
  const menu = (some: Opening[]) => ordering(some, hours, now, zone).menu(false);
  const { open, until, note: text, asOf } = menu(rows);
  const winner = holding(rows, now)[0];
  const to = open ? "closed" : "open";
  /** When orders change again after the other side is pressed, by length; null when nothing says. */
  const next: Partial<Record<Length, string | null>> = {};
  for (const length of LENGTHS) {
    const written = press(rows, hours, now, { to, length }, zone);
    if (written) next[length] = menu(after(rows, written)).until;
  }
  return {
    asOf,
    open,
    until,
    note: text,
    next,
    /** The decision that holds now; without one the weekly hours decide, or nothing does. */
    decision: winner
      ? { id: winner.id, from: winner.from.toISOString(), until: winner.until?.toISOString() }
      : null,
    hand: byHand(rows, now),
    /** The message that stands beside the decisions: what customers read when a closing has none. */
    standing: menu(rows.filter((r) => r.state === null)).note,
    /** When the weekly hours next begin, while they are shut. */
    begins:
      hours && !openAt(hours, now, zone) ? hoursChange(hours, now, zone)?.toISOString() : undefined,
    plans: rows
      .filter((r) => r.state === "closed" && r.from > now && r.until && r.until > r.from)
      .sort((a, b) => +a.from - +b.from || a.id - b.id)
      .map((r) => ({
        id: r.id,
        from: r.from.toISOString(),
        until: (r.until as Date).toISOString(),
        note: r.note,
      })),
  };
}
