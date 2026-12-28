// An outgoing entry in words (../outgoing.ts): "When a booking is added: mails its owner."
import { conditionText } from "../../condition.js";
import type { Channel, Condition, OutgoingIR, OutgoingListIR, TimerIR } from "../../ir.js";
import { channelsOf, DUE_WITHIN } from "../../ir.js";
import { article, capitalize, humanize, listed, plural } from "../../naming.js";
import { clockText } from "../timers.js";
import { withinText } from "./list.js";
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
  const many = plural(one);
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
          : `the ${many} whose ${list.when.path.map((p) => humanize(p).toLowerCase()).join("'s ")} is due within ${withinText(within)}, or earlier`;
  const only = list.where ? `${span ? "," : ""} where ${conditionText(list.where)}` : "";
  const first = list.limit ? `, the first ${list.limit}` : "";
  const columns = list.columns.map((c) => humanize(c).toLowerCase()).join(", ");
  const role = o.recipient?.kind === "role" ? o.recipient.role : "";
  const to = role === "admin" ? "the administrators" : `every ${role}`;
  const empty =
    o.empty === "send" ? "with nothing to send, a mail says so" : "nothing to send is skipped";
  return `${clock}: ${what}${only}${first} (${columns}) to ${to} by mail; ${empty}.`;
}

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
 * Whom an entry tells and how, in words: "mails its owner", "mails and pushes to every staff",
 * "texts phone", "tells statusfeed".
 */
export function tellsText(o: OutgoingIR, label?: (model: string) => string): string {
  const channels = channelsOf(o);
  const verb = channels ? listed(channels.map((c) => VERBS[c])) : "tells";
  const whom = whomText(o, "its owner", label);
  return whom ? `${verb} ${whom}` : verb;
}

/** Whom an entry tells: "every staff", "customer's email", the target of a call; `owner` as given. */
export function whomText(o: OutgoingIR, owner: string, label?: (model: string) => string): string {
  if (!channelsOf(o)) return humanize(o.to).toLowerCase();
  const r = o.recipient;
  return !r
    ? ""
    : r.kind === "owner"
      ? owner
      : r.kind === "role"
        ? `every ${r.role}`
        : r.kind === "list"
          ? `every ${(label ?? ((m: string) => humanize(m).toLowerCase()))(r.model)}'s ${r.each.kind === "owner" ? "owner" : humanize(r.each.field).toLowerCase()}`
          : r.path.map((p) => humanize(p).toLowerCase()).join("'s ");
}

/** An operation's `--to` and `--recipient` in words: "mail and push staff", "tell kitchen". */
export function howText(to: string, recipient: string | undefined): string {
  const t = readTo(toArg(to));
  return "channels" in t ? `${listed([...t.channels])} ${recipient ?? "someone"}` : `tell ${to}`;
}
