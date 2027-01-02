// Smithable app kit: what the staff's sign and its dialogs say of the opening for orders
// (docs/design/order-opening.md), each time in the zone the person sees.
import type { Hours } from "./hours";
import type { Length, sign } from "./opening-staff";
import { clockText, dateText, orderTime, timeBeside, whenAt } from "./time-text";
import { w } from "./words";

/** What the server says of the opening to somebody who may read its records. */
export type Opened = ReturnType<typeof sign> & {
  /** Who made the decision that holds. */
  who?: string;
  /** Whether they may press: the server asks again at each press. */
  may: boolean;
};

/** The sentences beside the sign: until when, why, and what customers read. */
export function signText(now: Opened, hours: boolean, timeZone?: string): string[] {
  const { asOf, open, until, decision, note, plans } = now;
  const words = w.opening;
  const lines: string[] = [];
  // A time only when one is known. That it ends by a closing ahead is no doing of the hours.
  if (until) {
    const { time, day } = timeBeside(until, asOf, timeZone);
    const byHours = hours && !decision && !plans.some((p) => p.from === until);
    const when =
      day === "today"
        ? open
          ? time
          : words.timeToday(time)
        : day === "tomorrow"
          ? words.timeTomorrow(time)
          : orderTime(until, asOf, timeZone);
    lines.push((open ? words.openUntil : words.closedUntil)(when, byHours));
    if (byHours) return note ? [...lines, words.customersSee(note)] : lines;
  }
  if (decision && !(open && !decision.until)) {
    const made = orderTime(decision.from, asOf, timeZone);
    lines.push((open ? words.openedBy : words.closedBy)(made, now.who));
  } else if (!until || decision) {
    lines.push(!hours ? words.noHours : decision ? words.notActive : words.byTheHours);
  }
  return note ? [lines.join(" "), words.customersSee(note)] : [lines.join(" ")];
}

/** What follows from a length of the press on the sign's other side, as its choice says it. */
export function lengthText(now: Opened, length: Length, timeZone?: string): string | undefined {
  const words = w.opening;
  const change = now.next[length];
  if (length === "always") return words.byHandAfter;
  if (!change) return now.open ? undefined : words.openFromNow;
  const { when, time, day } = timeBeside(change, now.asOf, timeZone);
  const midnight = day === "tomorrow" && !when.hour && !when.minute;
  const at = orderTime(change, now.asOf, timeZone);
  if (now.open) return words.openAgain(midnight ? words.atMidnight : at);
  const till = midnight ? words.midnight : day === "today" ? time : at;
  return (length === "hours" && now.begins ? words.openTillHours : words.openTill)(till);
}

/** "Monday to Thursday 11:00 to 20:00, Friday and Saturday 11:00 to 22:00". */
export function hoursText(hours: Hours): string {
  const clock = (m: number) => clockText(Math.floor(m / 60) % 24, m % 60);
  const spans = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) =>
    (hours[day] ?? []).map(([a, b]) => w.opening.span(clock(a), clock(b))).join(", "),
  );
  return spans
    .flatMap((text, first) => {
      if (!text || spans[first - 1] === text) return [];
      let last = first;
      while (spans[last + 1] === text) last++;
      const [from, until] = [w.weekdays[first] as string, w.weekdays[last] as string];
      return `${last > first ? w.opening.days(from, until, last === first + 1) : from} ${text}`;
    })
    .join(", ");
}

/** "Monday 11 January, 15:00 to 18:00", or both days when it ends on another. */
export function planText({ from, until }: { from: string; until: string }, zone?: string): string {
  const [a, b] = [whenAt(from, zone), whenAt(until, zone)];
  const long = { weekday: "long", month: "long", time: true } as const;
  const oneDay = a.day === b.day && a.month === b.month && a.year === b.year;
  return w.opening.span(
    dateText(a, long),
    oneDay ? clockText(b.hour, b.minute) : dateText(b, long),
  );
}
