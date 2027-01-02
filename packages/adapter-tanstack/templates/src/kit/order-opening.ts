// Smithable app kit: staff decisions take precedence over weekly hours. A message on
// its own never opens or closes the shop. Only the current message goes to the menu.
import { type Hours, openAt, wantedOpen } from "./hours";
import { dayAfter, instantOf, wallTime } from "./zoned";

/** A staff record: a decision to open or close, or without a state a message alone. */
export interface Opening {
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
        byHand: (decision && (!decision.until || !!limit)) || undefined,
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
      if (limit && at > limit && +limit >= minimum && pickup(limit))
        return `too-late:${field}:${limit.toISOString()}`;
      const next = earliest(early ? new Date(Math.ceil(minimum / 300_000) * 300_000) : at);
      return next
        ? `${early ? "too-early" : "outside-hours"}:${field}:${next.toISOString()}`
        : `outside-hours:${field}`;
    },
  };
}
