// Smithable app kit: staff decisions take precedence over weekly hours. A message on
// its own never opens or closes the shop. Only the current message goes to the menu.
import { type Hours, hoursChange, openAt, wantedOpen } from "./hours";

/** A staff record: a decision to open or close, or without a state a message alone. */
export interface Opening {
  id: number;
  state: string | null;
  from: Date;
  until: Date | null;
  note: string | null;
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
    if (open(at)) return true;
    // A closing time may be wanted too, unless the staff have closed up to it.
    const closing =
      (!!hours && wantedOpen(hours, at, zone)) ||
      (decision?.state === "open" && Number(decision.until) === +at);
    return closing && open(new Date(+at - 60_000));
  }
  /** The last time up to `end` that can be had: `end`, or the last five minutes before a closing. */
  function last(end: Date): Date | undefined {
    if (+end < minimum) return undefined;
    if (pickup(end)) return end;
    const then = active(new Date(+end - 60_000));
    const shut = then?.state === "closed" ? then.from : end;
    return last(new Date(Math.ceil(+shut / 300_000 - 1) * 300_000));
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
        byHand: !!decision || undefined,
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
      const end = limit && at > limit && last(limit);
      if (end) return `too-late:${field}:${end.toISOString()}`;
      const next = earliest(early ? new Date(Math.ceil(minimum / 300_000) * 300_000) : at);
      return next
        ? `${early ? "too-early" : "outside-hours"}:${field}:${next.toISOString()}`
        : `outside-hours:${field}`;
    },
  };
}
