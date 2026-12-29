// An outgoing entry in words (../outgoing.ts): "When a booking is added: mails its owner."
import { conditionText } from "../../condition.js";
import type { Channel, Condition, OutgoingIR, OutgoingListIR, TimerIR } from "../../ir.js";
import { channelsOf, DUE_WITHIN } from "../../ir.js";
import { article, capitalize, humanize, listed, several } from "../../naming.js";
import { clockText } from "../timers.js";
import { readTo, toArg } from "./recipients.js";

const EVENT_WORDS = { created: "added", changed: "changed", deleted: "deleted" } as const;

/**
 * "When a booking is added and status is confirmed: mails its owner." The model's word comes from
 * `label` when the summary has the content file's labels.
 */
export function outgoingText(
  o: OutgoingIR,
  label?: (model: string) => string,
  timers: TimerIR[] = [],
): string {
  const to = tellsText(o, label);
  if ("custom" in o.when) return `When “${humanize(o.when.custom)}” runs: ${to}.`;
  const name = (label ?? ((m: string) => humanize(m).toLowerCase()))(o.when.model);
  if (o.list && "timer" in o.when) return listText(o, o.list, o.when.timer, name, timers);
  const one = article(name);
  const changes = "event" in o.when && o.when.event === "changed" && o.where;
  const watched = o.fields?.length
    ? o.fields.map((f) => humanize(f).toLowerCase()).join(" or ")
    : undefined;
  const what = watched
    ? `When ${one}'s ${watched} changes${o.where ? ` so that ${conditionText(o.where as Condition)}` : ""}`
    : changes
      ? `When ${one} changes so that ${conditionText(o.where as Condition)}`
      : "event" in o.when
        ? `When ${one} is ${EVENT_WORDS[o.when.event]}${o.where ? ` and ${conditionText(o.where)}` : ""}`
        : "timer" in o.when
          ? `When the timer “${humanize(o.when.timer)}” comes for ${one}${o.where ? ` and ${conditionText(o.where)}` : ""}`
          : "payment" in o.when
            ? `When ${one} is paid (“${humanize(o.when.payment)}”)${o.where ? ` and ${conditionText(o.where)}` : ""}`
            : `When “${humanize(o.when.action)}” runs on ${one}${o.where ? ` and ${conditionText(o.where)}` : ""}`;
  return `${what}: ${to}${bodyText(o)}.`;
}

/**
 * "Every day at 06:30: the day's bookings (session, attendee, status) to the administrators by
 * mail; nothing to send is skipped."
 */
function listText(
  o: OutgoingIR,
  list: OutgoingListIR,
  timer: string,
  one: string,
  timers: TimerIR[],
): string {
  const schedule = timers.find((t) => t.name === timer)?.schedule;
  const clock =
    schedule && schedule.kind !== "record"
      ? capitalize(clockText(schedule))
      : `When the timer “${humanize(timer)}” comes`;
  const many = several(one);
  const within = list.within ?? DUE_WITHIN;
  // A span of days or weeks has no lower bound (today and tomorrow are that day alone).
  const span = !list.query && list.when && typeof within !== "string" ? within : undefined;
  const what = list.query
    ? `the ${many} of “${humanize(list.query)}”`
    : !list.when
      ? `the newest ${many}`
      : within === "today"
        ? `the day's ${many}`
        : within === "tomorrow"
          ? `tomorrow's ${many}`
          : dueText(many, list.when.path, within);
  const only = list.where ? `${span ? "," : ""} where ${conditionText(list.where)}` : "";
  const first = list.limit ? `, the first ${list.limit}` : "";
  const columns = list.columns.map((c) => humanize(c).toLowerCase()).join(", ");
  const role = o.recipient?.kind === "role" ? o.recipient.role : "";
  const to = role === "admin" ? "the administrators" : everyOf(role);
  const empty =
    o.empty === "send" ? "with nothing to send, a mail says so" : "nothing to send is skipped";
  return `${clock}: ${what}${only}${first} (${columns}) to ${to} by mail; ${empty}.`;
}

/** "the follow ups due no later than 1 week from now"; past dates are among them. */
function dueText(many: string, path: string[], within: { amount: number; unit: string }): string {
  const field = path.map((p) => humanize(p).toLowerCase()).join("'s ");
  // The timer's own day is the first of the span (withinRange), so the last one is a day short of it.
  const last = within.amount * (within.unit === "week" ? 7 : 1) - 1;
  const until = last === 0 ? "today" : last === 1 ? "tomorrow" : `${last} days from now`;
  // A date named by what happened ("detected at") is said as that: "detected up to today".
  const happened = path.length === 1 ? /^(\w+ed) (at|on)$/.exec(field)?.[1] : undefined;
  if (happened) return `the ${many} ${happened} up to ${until}`;
  if (path.length === 1 && /^due( at| on)?$/.test(field))
    return `the ${many} due no later than ${until}`;
  return `the ${many} whose ${field} is no later than ${until}`;
}

/** Everyone with a role: "every admin", "all staff". */
const everyOf = (role: string) => `${several(role) === role ? "all" : "every"} ${role}`;

/** What the mail or call carries beyond its text, in words: " with its number and date". */
function bodyText(o: OutgoingIR): string {
  const shown =
    o.show === "none"
      ? " with the text alone"
      : o.show?.length
        ? ` with its ${o.show.map((f) => humanize(f).toLowerCase()).join(", ")}`
        : "";
  return `${shown}${o.previous ? " and what the changed fields were" : ""}`;
}

const VERBS: Record<Channel, string> = { mail: "mails", push: "pushes to", sms: "texts" };

/**
 * Whom an entry tells and how, in words: "mails its owner", "mails and pushes to all staff",
 * "texts the number on the order", "tells statusfeed".
 */
export function tellsText(o: OutgoingIR, label?: (model: string) => string): string {
  const channels = channelsOf(o);
  const verb = channels ? listed(channels.map((c) => VERBS[c])) : "tells";
  const whom = whomText(o, "its owner", label);
  return whom ? `${verb} ${whom}` : verb;
}

/** Whom an entry tells: "all staff", "the client's address", the target of a call; `owner` as given. */
export function whomText(o: OutgoingIR, owner: string, label?: (model: string) => string): string {
  if (!channelsOf(o)) return humanize(o.to).toLowerCase();
  const r = o.recipient;
  const word = label ?? ((m: string) => humanize(m).toLowerCase());
  if (!r) return "";
  if (r.kind === "owner") return owner;
  if (r.kind === "role") return everyOf(r.role);
  if (r.kind === "list") {
    const each = r.each.kind === "owner" ? "owner" : humanize(r.each.field).toLowerCase();
    return BARE_ADDRESS.test(each)
      ? `the ${each === "phone" ? "number" : "address"} on every ${word(r.model)}`
      : `every ${word(r.model)}'s ${each}`;
  }
  const names = r.path.map((p) => humanize(p).toLowerCase());
  const last = names.pop() ?? "";
  const on = names.join("'s ");
  if (r.via === "user") return `the ${on ? `${on}'s ` : ""}${last}`;
  const noun = r.via === "phone" ? "number" : "address";
  // A field named only by what it holds ("email") is said by whose it is.
  if (BARE_ADDRESS.test(last)) {
    if (on) return `the ${on}'s ${noun}`;
    return `the ${noun} on the ${"custom" in o.when ? "record" : word(o.when.model)}`;
  }
  const address = last.endsWith(noun) ? last : `${last} ${noun}`;
  return `the ${address}${on ? ` on the ${on}` : ""}`;
}

/** A field's name that says nothing but what it holds. */
const BARE_ADDRESS = /^(e-?mail|email address|phone|phone number|address)$/;

/** An operation's `--to` and `--recipient` in words: "mail and push staff", "tell kitchen". */
export function howText(to: string, recipient: string | undefined): string {
  const t = readTo(toArg(to));
  return "channels" in t ? `${listed([...t.channels])} ${recipient ?? "someone"}` : `tell ${to}`;
}
