// The mails and notices of a draft that were refused and are not in the app (T4806). The description
// asked for each, so none goes missing without a word: a later step settles one only when it is
// plainly the same notice, and what is uncertain stays named.
import { type OutgoingIR, recipientText, type SpecIR } from "@smithable/core";
import type { Step } from "./draft-access.js";

export interface Refusal {
  step: Step;
  message: string;
  /** What is wrong alone, without what the model is told to write instead. */
  why?: string;
  /** How many steps were applied before it. */
  at?: number;
}

export const isNotice = (step: Step) => step.op === "addOutgoing";
const nameOf = ({ args }: Step) => String(args.outgoing);
const triggerOf = ({ args }: Step) => String(args.when).trim().replace(/\s+/g, " ");
const channelsIn = ({ args }: Step) => String(args.to ?? "mail").split(/[\s,]+/);

/** Whether a trigger names something the app has. */
function known(trigger: string, ir: SpecIR | undefined): boolean {
  const [name, ...rest] = trigger.split(" ");
  if (ir?.models.some((m) => m.name === name))
    return /^(?:created|changed|deleted)$/.test(rest.join(" "));
  return [ir?.actions, ir?.timers, ir?.payments].some((list) => list?.some((x) => x.name === name));
}

/**
 * Whether `step` is the refused notice put right: on its trigger and over a channel of its own. One
 * of the same name may also mend a trigger the app does not have, or a target given a recipient.
 */
function mends(step: Step, refused: Step, ir: SpecIR | undefined): boolean {
  const same = nameOf(step) === nameOf(refused);
  const channels = channelsIn(refused);
  const misnamed =
    refused.args.recipient !== undefined && !channels.some((c) => /^(?:mail|push|sms)$/.test(c));
  return (
    (triggerOf(step) === triggerOf(refused) || (same && !known(triggerOf(refused), ir))) &&
    (channels.some((c) => channelsIn(step).includes(c)) || (same && misnamed))
  );
}

/** The same values, whatever their order. */
const alike = (a: object, b: object) => {
  const sorted = (o: object) =>
    JSON.stringify(Array.isArray(o) ? [...o].sort() : Object.entries(o).sort());
  return sorted(a) === sorted(b);
};

/** An entry's trigger, as a step writes it. */
function triggerIn({ when }: OutgoingIR): string {
  if ("custom" in when) return when.custom;
  if ("event" in when) return `${when.model} ${when.event}`;
  return "action" in when ? when.action : "timer" in when ? when.timer : when.payment;
}

/**
 * Whether the app has the refused notice already, a starter's own too: its name, trigger, channels,
 * recipient, and which records and changes it is for. One to someone else is not it.
 */
function present({ step }: Refusal, ir: SpecIR | undefined): boolean {
  const entry = ir?.outgoing.find((o) => o.name === nameOf(step));
  if (!entry || triggerIn(entry) !== triggerOf(step)) return false;
  const has: string[] = entry.channels ?? [entry.to];
  const whom = entry.recipient && recipientText(entry.recipient);
  const { recipient, where, fields } = step.args;
  return (
    channelsIn(step).every((c) => has.includes(c)) &&
    recipient === whom &&
    alike(where ?? {}, entry.where ?? {}) &&
    alike(fields ?? [], entry.fields ?? [])
  );
}

/**
 * The notices still missing after a round: those of before that no step of the round mends, and
 * those it had refused. `done`: every applied step, the round's own from `before` on.
 */
export function missingNotices(
  missing: Refusal[],
  done: Step[],
  before: number,
  refused: Refusal[],
  ir: SpecIR | undefined,
): Refusal[] {
  const left = [...missing];
  const again = refused.filter((r) => isNotice(r.step));
  const mend = (step: Step, named: boolean) => {
    const i = left.findIndex(
      (r) => (!named || nameOf(r.step) === nameOf(step)) && mends(step, r.step, ir),
    );
    if (i >= 0) left.splice(i, 1);
    return i >= 0;
  };
  // Each mends one at most, its own name's first, so their order does not matter.
  const steps = [...done.slice(before).filter(isNotice), ...again.map((r) => r.step)];
  for (const step of steps.filter((s) => !mend(s, true))) mend(step, false);
  return [...left, ...again.filter((r) => !present(r, ir))];
}
