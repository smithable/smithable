// When an outgoing entry tells (../outgoing.ts): a model's event, an action, a timer or a
// payment, and what an entry on a custom action may say.

import type { ActionIR, ModelIR, OutgoingIR, PaymentIR, TimerIR } from "../../ir.js";
import { called, plainMissing } from "../../plain.js";
import { didYouMean } from "../../suggest.js";

const EVENTS = ["created", "changed", "deleted"] as const;

/** `Booking created`, or an action's name. */
const WHEN = /^([A-Z][A-Za-z0-9]*)\s+(created|changed|deleted)$/;

export type When = OutgoingIR["when"];

/**
 * Reads `when`: a model's event, an action (standard or custom) or a timer; says what is wrong
 * otherwise.
 */
export function readWhen(
  text: string,
  models: ModelIR[],
  actions: ActionIR[],
  timers: TimerIR[] = [],
  payments: PaymentIR[] = [],
): { when: When } | { clock: string } | { problem: string; hint?: string; plain?: string } {
  const event = WHEN.exec(text.trim());
  if (event) {
    const [, model = "", kind = ""] = event;
    if (!models.some((m) => m.name === model))
      return {
        problem: `There is no model named "${model}".`,
        hint: didYouMean(
          model,
          models.map((m) => m.name),
        ),
        plain: plainMissing(
          "model",
          model,
          models.map((m) => m.name),
        ),
      };
    return { when: { model, event: kind as (typeof EVENTS)[number] } };
  }
  const action = actions.find((a) => a.name === text.trim());
  const timer = timers.find((t) => t.name === text.trim());
  // A timer may run an action of the same name (the design's own example); "when" then cannot
  // tell them apart, so it asks for one of them to be renamed.
  if (action && timer)
    return {
      problem: `"${text.trim()}" is both an action and a timer, so "when" cannot tell which; rename one of them.`,
    };
  // A custom action has no record: the call carries its input and output (integrations.md §4.3).
  if (action)
    return {
      when: action.custom ? { custom: action.name } : { model: action.on, action: action.name },
    };
  if (timer) {
    // A timer's event comes per record; one on a clock with no records makes the entry a list
    // mail (reports.md §2.2), whose model is its list's.
    if (!timer.on) return { clock: timer.name };
    return { when: { model: timer.on, timer: timer.name } };
  }
  // A payments entry (payments.md §4.3): a payment of it succeeded, on the paid record. Its name
  // cannot be an action's or a timer's (the payments section refuses that).
  const payment = payments.find((p) => p.name === text.trim());
  if (payment) return { when: { model: payment.on, payment: payment.name } };
  return {
    problem: `"when" is "<Model> created", "<Model> changed", "<Model> deleted", the name of an action, a timer or a payment; "${text}" is none of them.`,
    hint: didYouMean(text.trim(), [
      ...actions.map((a) => a.name),
      ...timers.map((t) => t.name),
      ...payments.map((p) => p.name),
    ]),
    plain: `The message is sent when ${called(text.trim())} happens, but there is no action, timer or payment called that. Choose when it is sent.`,
  };
}

/**
 * What a custom action's entry may say: it has no record, so no `where` or `fields`, and a mail
 * goes to a role (an owner or an address field would be a record's). Returns what is wrong.
 */
export function readCustom(
  action: string,
  o: {
    where?: object;
    fields?: string[];
    show?: unknown;
    previous?: unknown;
    /** The entry goes by built-in channels (to a role), not to a target. */
    channels?: boolean;
    recipient?: string;
  },
): string | undefined {
  if (o.where !== undefined || o.fields !== undefined)
    return `the custom action "${action}" has no record, so "where" and "fields" say nothing; leave them out.`;
  if (o.show !== undefined || o.previous !== undefined)
    return `the custom action "${action}" has no record, so "show" and "previous" say nothing; leave them out.`;
  if (o.channels && o.recipient !== undefined && !/^[a-z][A-Za-z0-9]*$/.test(o.recipient))
    return `the custom action "${action}" has no record, so its mail goes to a role; "${o.recipient}" is not one.`;
  if (o.channels && o.recipient === "owner")
    return `the custom action "${action}" has no record and so no owner; mail a role instead.`;
  return undefined;
}
