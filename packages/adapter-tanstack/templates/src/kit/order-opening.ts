// Smithable app kit: staff decisions take precedence over weekly hours. A message on
// its own never opens or closes the shop. Only the current message goes to the menu.
import { type Hours, openAt, wantedOpen } from "./hours";
import { dayAfter, instantOf, wallTime } from "./zoned";

interface Opening {
  id: number;
  state: string | null;
  from: Date;
  until: Date | null;
  note: string | null;
}

/** Find an actual change, skipping adjoining spans and checking both sides of a clock change. */
export function hoursChange(hours: Hours, now: Date, zone?: string): Date | undefined {
  const today = wallTime(now, zone).slice(0, 10);
  const open = openAt(hours, now, zone);
  // An entire span may be skipped on the day clocks go forward. Try the following week too.
  for (let d = 0; d <= 14; d++) {
    const date = dayAfter(today, d);
    const day = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][
      new Date(date).getUTCDay()
    ] as string;
    const spans = hours[day];
    if (!spans?.length) continue;
    const start = +instantOf(`${date}T00:00`, zone);
    const end = +instantOf(`${dayAfter(date, 1)}T00:00`, zone);
    const candidates = spans.flat().map((minute) => start + minute * 60_000);
    if (end - start !== 86_400_000) {
      // A boundary in a repeated hour happens twice. A jump across one may itself change state.
      candidates.push(...spans.flat().map((minute) => end - (1440 - minute) * 60_000));
      let low = 0;
      let high = (end - start) / 60_000;
      while (high - low > 1) {
        const mid = Math.floor((high + low) / 2);
        const wall = wallTime(new Date(start + mid * 60_000), zone);
        if (Date.parse(`${wall}Z`) === Date.parse(date) + mid * 60_000) low = mid;
        else high = mid;
      }
      candidates.push(start + high * 60_000);
    }
    for (const time of candidates.sort((a, b) => a - b)) {
      if (
        time > +now &&
        time >= start &&
        time <= end &&
        openAt(hours, new Date(time), zone) !== open
      )
        return new Date(time);
    }
  }
  return undefined;
}

export function ordering(
  rows: Opening[],
  hours: Hours | undefined,
  now: Date,
  zone?: string,
  lead = 0,
) {
  const latest = [...rows].sort((a, b) => +b.from - +a.from || b.id - a.id);
  const active = (at: Date, message = false) =>
    latest.find(
      (r) => (r.state === null) === message && r.from <= at && (!r.until || r.until > at),
    );
  const open = (at: Date) => {
    const decision = active(at);
    return decision ? decision.state === "open" : !hours || openAt(hours, at, zone);
  };
  // Between two decision boundaries the winner cannot change. Jump over a long holiday in one step.
  function change(at: Date): Date | undefined {
    const before = open(at);
    const edges = latest
      .flatMap((r) => (r.state ? [r.from, ...(r.until ? [r.until] : [])] : []))
      .filter((time) => time > at)
      .sort((a, b) => +a - +b);
    let cursor = at;
    for (const edge of edges) {
      if (edge <= cursor) continue;
      const weekly = hours && !active(cursor) && hoursChange(hours, cursor, zone);
      if (weekly && weekly < edge) return weekly;
      if (open(edge) !== before) return edge;
      cursor = edge;
    }
    return hours && !active(cursor) ? hoursChange(hours, cursor, zone) : undefined;
  }
  const decision = active(now);
  const limit =
    decision?.state === "open" && hours && !openAt(hours, now, zone) ? decision.until : null;
  const minimum = +now + lead * 60_000;
  function pickup(at: Date) {
    if (limit && at > limit) return false;
    const then = active(at);
    if (then) return then.state === "open";
    return (
      !hours ||
      wantedOpen(hours, at, zone) ||
      (decision?.state === "open" && Number(decision.until) === +at)
    );
  }
  function earliest(at: Date) {
    if (pickup(at)) return at;
    const next = !open(at) && change(at);
    return next && pickup(next) ? next : undefined;
  }
  return {
    menu(wanted: boolean) {
      const until = change(now)?.toISOString() ?? null;
      const taking = open(now);
      return {
        asOf: now.toISOString(),
        open: taking,
        opens: taking ? null : until,
        until,
        note: decision?.note?.trim() || active(now, true)?.note?.trim() || null,
        ...(wanted
          ? {
              earliest:
                earliest(new Date(Math.ceil(minimum / 300_000) * 300_000))?.toISOString() ?? null,
            }
          : {}),
      };
    },
    refusal(field?: string, at?: Date | null) {
      if (!open(now)) return "order-closed";
      if (!field || !at || (+at >= minimum && pickup(at))) return undefined;
      const early = +at < minimum;
      const next = earliest(early ? new Date(Math.ceil(minimum / 300_000) * 300_000) : at);
      return next
        ? `${early ? "too-early" : "outside-hours"}:${field}:${next.toISOString()}`
        : `outside-hours:${field}`;
    },
  };
}

/** For how long a press on the sign holds: until the hours change, midnight, this time tomorrow, or the next press. */
export type Length = "hours" | "today" | "day" | "always";

/** What staff ask for on the sign and in its dialogs. */
export type Press =
  | { to: "open" | "closed"; length: Length; note?: string }
  | { to: "hours" }
  | { to: "message"; note: string }
  | { to: "plan"; from: Date; until: Date; note?: string }
  | { to: "unplan"; id: number };

/** What a press writes: the records it ends, or whose text it changes, and the one it adds. */
export interface Pressed {
  change: { id: number; until?: Date; note?: string | null }[];
  add?: Omit<Opening, "id">;
}

const running = (r: Opening, now: Date) => r.from <= now && (!r.until || r.until > now);
/** The decisions that hold now, the one that wins first. */
const holding = (rows: Opening[], now: Date) =>
  rows
    .filter((r) => r.state !== null && running(r, now))
    .sort((a, b) => +b.from - +a.from || b.id - a.id);
/** A decision without an end: staff open and close by hand, and the weekly hours change nothing. */
const byHand = (rows: Opening[], now: Date) => holding(rows, now).some((r) => !r.until);

/** When each length ends. "hours" only where weekly hours will change, and only while they decide. */
function lengths(rows: Opening[], hours: Hours | undefined, now: Date, zone?: string) {
  const wall = wallTime(now, zone);
  const tomorrow = dayAfter(wall.slice(0, 10), 1);
  return {
    hours: hours && !byHand(rows, now) ? hoursChange(hours, now, zone) : undefined,
    today: instantOf(`${tomorrow}T00:00`, zone),
    day: instantOf(`${tomorrow}T${wall.slice(11)}`, zone),
  };
}

/**
 * What a press writes. A timed decision ends the timed ones before it and lies over one without an
 * end, which holds again after it; one without an end ends them all. What lies ahead stays.
 */
export function press(
  rows: Opening[],
  hours: Hours | undefined,
  now: Date,
  asked: Press,
  zone?: string,
): Pressed | undefined {
  const note = ("note" in asked && asked.note?.trim()) || null;
  const decisions = holding(rows, now);
  const end = (some: Opening[]) => some.map((r) => ({ id: r.id, until: now }));
  if (asked.to === "hours") return { change: end(decisions) };
  if (asked.to === "unplan") {
    // Ended as it would begin: it never holds, and its history stays.
    const plan = rows.find((r) => r.id === asked.id && r.state !== null && r.from > now);
    return plan && { change: [{ id: plan.id, until: plan.from }] };
  }
  if (asked.to === "plan")
    return asked.from > now && asked.until > asked.from
      ? { change: [], add: { state: "closed", from: asked.from, until: asked.until, note } }
      : undefined;
  if (asked.to === "message") {
    // Customers read the winning decision's own text first, so that is the one to change.
    const winner = decisions[0];
    if (winner?.note?.trim()) return { change: [{ id: winner.id, note }] };
    const change = end(rows.filter((r) => r.state === null && running(r, now)));
    return note ? { change, add: { state: null, from: now, until: null, note } } : { change };
  }
  const until = asked.length === "always" ? null : lengths(rows, hours, now, zone)[asked.length];
  if (until === undefined) return undefined;
  return {
    change: end(until ? decisions.filter((r) => r.until) : decisions),
    add: { state: asked.to, from: now, until, note },
  };
}

/** What the sign shows staff: the state, until when, and what decides it. */
export function sign(rows: Opening[], hours: Hours | undefined, now: Date, zone?: string) {
  const { open, until, note, asOf } = ordering(rows, hours, now, zone).menu(false);
  const winner = holding(rows, now)[0];
  const ends = lengths(rows, hours, now, zone);
  return {
    asOf,
    open,
    until,
    note,
    /** The decision that holds now; without one, the weekly hours or nothing decides. */
    decision: winner ? { id: winner.id, from: winner.from.toISOString() } : null,
    hours: !!hours,
    hand: byHand(rows, now),
    lengths: {
      hours: ends.hours?.toISOString() ?? null,
      today: ends.today.toISOString(),
      day: ends.day.toISOString(),
    },
    plans: rows
      .filter((r) => r.state === "closed" && r.from > now && (!r.until || r.until > r.from))
      .sort((a, b) => +a.from - +b.from || a.id - b.id)
      .map((r) => ({
        id: r.id,
        from: r.from.toISOString(),
        until: r.until?.toISOString() ?? null,
        note: r.note,
      })),
  };
}
