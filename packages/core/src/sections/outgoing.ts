import { isScalar, isSeq } from "yaml";
import { listed } from "../naming.js";
import { plainly } from "../plain.js";
import "../access.js";
import "../auth.js";
import { followRenamed, lostValues, readCondition } from "../condition.js";
import {
  type At,
  checkKeys,
  mapEntries,
  type ParseContext,
  readBoolean,
  readNameList,
  readNumber,
  readString,
} from "../context.js";
import "../ir.js";
import type { Channel, ModelIR, OutgoingIR, RecipientIR, SpecIR, TimerIR } from "../ir.js";
import { channelsOf } from "../ir.js";
import "../naming.js";
import "../operation.js";
import type { AnyOperation } from "../operation.js";
import { orderOf } from "../order-lines.js";
import type { SpecSection } from "../section.js";
import "../sensitive.js";
import "../suggest.js";
import { FIELD_NAME_PATTERN, nameRule } from "./names.js";
import "./timers.js";

export { notSendable, workedOutFrom, workedOutRefused } from "./outgoing/body.js";
export {
  carriedBeside,
  carriedBy,
  carriesChanged,
  carriesExplained,
  sendable,
} from "./outgoing/carries.js";
export { outgoingText } from "./outgoing/text.js";

// The parts load after the modules above, which load in the order they always have: core's
// modules import one another, and a part loaded first would reach them in another order.
import { readBody, readFields } from "./outgoing/body.js";
import { DATE_PATH, EMPTY, followList, notAListMail, readListMail } from "./outgoing/list.js";
import {
  addOutgoing,
  removeOutgoing,
  setOutgoingBody,
  setOutgoingList,
  setOutgoingTo,
} from "./outgoing/operations.js";
import {
  CHANNELS,
  reachProblem,
  readRecipient,
  readToNode,
  recipientText,
  renameHint,
  replyToProblem,
} from "./outgoing/recipients.js";
import {
  fieldsSchema,
  previousSchema,
  showSchema,
  whenSchema,
  whereSchema,
} from "./outgoing/schemas.js";
import { capital } from "./outgoing/shared.js";
import { readCustom, readWhen } from "./outgoing/when.js";

/**
 * Outgoing: something happens to a record and the app tells someone (docs/design/integrations.md
 * §4). A mail, a browser push or a text to the record's owner, a role or an address on the record
 * (docs/design/notifications.md), or a signed call to a named target. The spec says when and
 * whom; the adapter writes the call in the change's transaction and sends it afterwards.
 */

export const outgoingSection: SpecSection<"outgoing"> = {
  key: "outgoing",
  required: false,
  operations: [
    addOutgoing,
    removeOutgoing,
    setOutgoingBody,
    setOutgoingList,
    setOutgoingTo,
  ] as AnyOperation[],
  schema: {
    type: "object",
    description:
      "Who is told when something happens to a record: a mail, a browser push or a text to the owner, a role or an address on the record; or a signed call to a named target.",
    propertyNames: { pattern: FIELD_NAME_PATTERN.source },
    additionalProperties: {
      type: "object",
      required: ["when", "to"],
      additionalProperties: false,
      properties: {
        when: whenSchema,
        where: whereSchema,
        fields: fieldsSchema,
        show: showSchema,
        previous: previousSchema,
        viewDays: {
          type: "integer",
          minimum: 1,
          maximum: 365,
          description:
            "How many days the {view} link to the sent copy opens, counted from the send (1 to 365; 60 unsaid).",
        },
        replyTo: {
          type: "string",
          pattern: FIELD_NAME_PATTERN.source,
          description:
            "For a mail about a record: an email field of it, where a reply goes (the visitor who sent an enquiry). The mail is still from the app and goes to its recipient alone; empty or no single address, a reply goes to the app's own.",
        },
        to: {
          anyOf: [
            { type: "string", pattern: FIELD_NAME_PATTERN.source },
            { type: "array", items: { enum: [...CHANNELS] }, minItems: 1, uniqueItems: true },
          ],
          description:
            "A channel (mail, push or sms), a list of channels ([mail, push]) that each reach the recipient, or the name of a target whose address and secret are settings (alone; push and sms are not target names).",
        },
        recipient: {
          type: "string",
          pattern: "^[a-z][A-Za-z0-9]*(?:\\.[a-z][A-Za-z0-9]*)?$",
          description:
            "For mail, push and sms: owner, a role or a field that refers to User (every channel), an email field (mail) or a phone field (sms), one reference away (customer.email), or a list field and then the owner or an address of each of its records (bookings.owner). For a list mail, a role that reads every record of the model.",
        },
        list: {
          type: "object",
          required: ["columns"],
          additionalProperties: false,
          description:
            'When "when" names a clock timer (every or cron, no on): the records the mail shows as a table, with a dashboard list tile\'s keys, e.g. { model: Booking, when: session.startsAt, within: today, columns: [session, attendee, status] }.',
          properties: {
            model: { type: "string", description: "The model whose records the mail shows." },
            query: {
              type: "string",
              description: "A query whose records the mail shows, instead of a model's.",
            },
            where: whereSchema,
            when: {
              type: "string",
              pattern: DATE_PATH.source,
              description:
                "A stored date or date-time field of the model, or one reference away (session.startsAt): the records whose date falls within the span.",
            },
            within: {
              type: "string",
              pattern: "^(today|tomorrow|[1-9][0-9]* (day|days|week|weeks))$",
              description:
                'With "when": how far the list reaches from the timer\'s time, in the app\'s time zone: today (the day that starts when the timer fires), tomorrow, "7 days" or "2 weeks" (7 days unsaid).',
            },
            limit: { type: "integer", minimum: 1, description: "At most this many records." },
            columns: {
              type: "array",
              items: { type: "string", pattern: FIELD_NAME_PATTERN.source },
              minItems: 1,
              description:
                "The fields the mail's table shows, in this order; each one the record page could show (no files, nothing sensitive, no lists, no worked-out fields).",
            },
          },
        },
        empty: {
          enum: [...EMPTY],
          description:
            "A list mail with nothing to show: skip (no mail; unsaid) or send (a mail that says so).",
        },
      },
    },
  },
  parse(ctx, node, parsed) {
    const out: OutgoingIR[] = [];
    if (node === undefined) {
      idleClockTimers(ctx, parsed.timers ?? [], out);
      return out;
    }
    const models = parsed.models ?? [];
    const actions = parsed.actions ?? [];
    for (const { key, keyNode, value } of mapEntries(ctx, node, `"outgoing"`) ?? []) {
      if (!FIELD_NAME_PATTERN.test(key)) {
        ctx.error(keyNode, "invalid-name", nameRule("outgoing", key));
        continue;
      }
      const where = `outgoing "${key}"`;
      ctx.define("outgoing", key);
      const known = checkKeys(ctx, mapEntries(ctx, value, where) ?? [], where, {
        allowed: [
          "when",
          "where",
          "fields",
          "show",
          "previous",
          "to",
          "recipient",
          "list",
          "empty",
          "viewDays",
          "replyTo",
        ],
      });
      const byKey = new Map(known.map((e) => [e.key, e]));
      const whenEntry = byKey.get("when");
      if (!whenEntry) {
        ctx.error(keyNode, "missing-key", `${capital(where)} needs "when".`);
        continue;
      }
      const whenText = readString(ctx, whenEntry.value, `"when" of ${where}`);
      if (whenText === undefined) continue;
      const read = readWhen(whenText, models, actions, parsed.timers ?? [], parsed.payments ?? []);
      if ("problem" in read) {
        ctx.error(
          whenEntry.value,
          "invalid-outgoing",
          `${capital(where)}: ${read.problem}`,
          read.hint,
          read.plain ? plainly(read.plain) : undefined,
        );
        continue;
      }
      if ("clock" in read) {
        const entry = readListMail(
          ctx,
          key,
          keyNode,
          read.clock,
          byKey,
          models,
          parsed.queries ?? [],
        );
        if (entry) out.push(entry);
        continue;
      }
      for (const k of ["list", "empty"] as const) {
        const given = byKey.get(k);
        if (given)
          ctx.error(given.keyNode, "invalid-key", `${capital(where)}: ${notAListMail(whenText)}`);
      }
      if (byKey.has("list") || byKey.has("empty")) continue;
      const model = models.find(
        (m) => "model" in read.when && m.name === read.when.model,
      ) as ModelIR;
      // A model's event names the model in the text; a standard action names only the action.
      if ("event" in read.when) ctx.reference("model", read.when.model, whenEntry.value);
      const toEntry = byKey.get("to");
      if (!toEntry) {
        ctx.error(
          keyNode,
          "missing-key",
          `${capital(where)} needs "to": mail, push, sms, a list of them, or a target.`,
        );
        continue;
      }
      const t = readToNode(ctx, toEntry.value, where);
      if (!t) continue;
      if ("custom" in read.when) {
        const problem = readCustom(read.when.custom, {
          where: byKey.has("where") ? {} : undefined,
          fields: byKey.has("fields") ? [] : undefined,
          show: byKey.has("show") ? [] : undefined,
          previous: byKey.has("previous") ? true : undefined,
          channels: "channels" in t,
          recipient: byKey.has("recipient")
            ? readString(ctx, byKey.get("recipient")?.value, `"recipient" of ${where}`)
            : undefined,
        });
        if (problem) {
          ctx.error(whenEntry.value, "invalid-outgoing", `${capital(where)}: ${problem}`);
          continue;
        }
      }
      const entry: OutgoingIR =
        "channels" in t
          ? { name: key, when: read.when, to: t.channels[0] as Channel, channels: t.channels }
          : { name: key, when: read.when, to: t.target };
      const whereEntry = byKey.get("where");
      if (whereEntry) {
        const condition = readCondition(ctx, whereEntry.value, `"where" of ${where}`, model);
        if (condition && Object.keys(condition).length) entry.where = condition;
      }
      const fieldsEntry = byKey.get("fields");
      if (fieldsEntry) {
        const names = readNameList(ctx, fieldsEntry.value, `"fields" of ${where}`).map(
          (n) => n.name,
        );
        // Not a list: said once already.
        if (!isSeq(fieldsEntry.value)) continue;
        const f = readFields(names, read.when, model);
        if ("problem" in f) {
          ctx.error(fieldsEntry.value, "invalid-outgoing", `${capital(where)}: ${f.problem}`);
          continue;
        }
        entry.fields = f.fields;
      }
      const showEntry = byKey.get("show");
      if (showEntry) {
        let show: string[] | "none" | undefined;
        if (isScalar(showEntry.value)) {
          const text = readString(ctx, showEntry.value, `"show" of ${where}`);
          if (text === undefined) continue;
          if (text !== "none") {
            ctx.error(
              showEntry.value,
              "invalid-outgoing",
              `${capital(where)}: "show" lists the fields the mail or call carries, or is none; "${text}" is neither.`,
            );
            continue;
          }
          show = "none";
        } else {
          const names = readNameList(ctx, showEntry.value, `"show" of ${where}`).map((n) => n.name);
          if (!isSeq(showEntry.value)) continue;
          show = names;
        }
        // The pages are read later: whether a list is an order's lines is checked then (checkLines).
        const b = readBody({ show }, read.when, model, "channels" in t, models, () => true);
        if ("problem" in b) {
          ctx.error(
            showEntry.value,
            "invalid-outgoing",
            `${capital(where)}: ${b.problem}`,
            undefined,
            b.plain ? plainly(b.plain) : undefined,
          );
          continue;
        }
        entry.show = b.show;
        ctx.mark(`show:${key}`, showEntry.value);
      }
      const previousEntry = byKey.get("previous");
      if (previousEntry) {
        const previous = readBoolean(ctx, previousEntry.value, `"previous" of ${where}`);
        if (previous === undefined) continue;
        const b = readBody({ previous }, read.when, model);
        if ("problem" in b) {
          ctx.error(previousEntry.value, "invalid-outgoing", `${capital(where)}: ${b.problem}`);
          continue;
        }
        if (b.previous) entry.previous = true;
      }
      const viewDaysEntry = byKey.get("viewDays");
      if (viewDaysEntry) {
        const days = readNumber(ctx, viewDaysEntry.value, `"viewDays" of ${where}`);
        if (days === undefined) continue;
        if (!Number.isInteger(days) || days < 1 || days > 365) {
          ctx.error(
            viewDaysEntry.value,
            "invalid-outgoing",
            `${capital(where)}: "viewDays" is how many days the {view} link opens, a whole number from 1 to 365.`,
          );
          continue;
        }
        entry.viewDays = days;
      }
      const replyToEntry = byKey.get("replyTo");
      if (replyToEntry) {
        const replyTo = readString(ctx, replyToEntry.value, `"replyTo" of ${where}`);
        if (replyTo === undefined) continue;
        const problem = replyToProblem(replyTo, {
          model,
          channels: "channels" in t ? t.channels : undefined,
        });
        if (problem) {
          ctx.error(replyToEntry.value, "invalid-outgoing", `${capital(where)}: ${problem}`);
          continue;
        }
        entry.replyTo = replyTo;
      }
      const recipientEntry = byKey.get("recipient");
      const recipientText = recipientEntry
        ? readString(ctx, recipientEntry.value, `"recipient" of ${where}`)
        : undefined;
      if ("channels" in t) {
        const alone =
          t.channels.length === 1 && t.channels[0] !== "mail" ? t.channels[0] : undefined;
        if (!recipientEntry && alone) {
          // A target of that name, from before push and sms were channels (notifications.md §9).
          ctx.error(
            toEntry.value,
            "reserved-name",
            `${capital(where)} goes by ${alone}, a built-in channel, so it needs "recipient": owner, a role or a field with an address.`,
            renameHint(alone),
          );
          continue;
        }
        if (!recipientEntry) {
          ctx.error(
            keyNode,
            "missing-key",
            `${capital(where)} ${t.channels.length === 1 ? "mails" : `goes by ${listed([...t.channels])}`}, so it needs "recipient": owner, a role, or a field with an address.`,
          );
          continue;
        }
        if (recipientText === undefined) continue;
        if ("custom" in read.when) {
          ctx.reference("role", recipientText, recipientEntry.value);
          entry.recipient = { kind: "role", role: recipientText };
          out.push(entry);
          continue;
        }
        const r = readRecipient(recipientText, model, models);
        const problem = "problem" in r ? r.problem : reachProblem(r.recipient, t.channels);
        if (problem || "problem" in r) {
          ctx.error(recipientEntry.value, "invalid-outgoing", `${capital(where)}: ${problem}`);
          continue;
        }
        if (r.role) ctx.reference("role", r.role, recipientEntry.value);
        entry.recipient = r.recipient;
        ctx.mark(`recipient:${entry.name}`, recipientEntry.value);
        neverTexted(ctx, entry, r.recipient, recipientEntry.value);
      } else if (recipientEntry) {
        ctx.error(
          recipientEntry.keyNode,
          "invalid-outgoing",
          `${capital(where)} tells ${t.target}, which has its own address: "recipient" is for mail, push and sms.`,
        );
        continue;
      }
      out.push(entry);
    }
    idleClockTimers(ctx, parsed.timers ?? [], out);
    return out;
  },
  follow(spec, effect, ir) {
    for (const o of ir.outgoing) {
      const at = ["outgoing", o.name];
      const path = o.recipient?.kind === "field" ? o.recipient.path : [];
      const waits =
        "action" in o.when ? o.when.action : "custom" in o.when ? o.when.custom : undefined;
      if (effect.kind === "remove-action" && waits === effect.action)
        return {
          refusal: `"${o.name}" under outgoing waits for the action "${effect.action}"; remove it first.`,
        };
      if (effect.kind === "rename-action" && waits === effect.from)
        spec.set([...at, "when"], effect.to);
      // A custom action's entry names no field of a record.
      if ("custom" in o.when) continue;
      if (o.list) {
        const followed = followList(spec, effect, o, o.list, ir);
        if (followed) return followed;
        continue;
      }
      const on = o.when.model;
      const list = o.recipient?.kind === "list" ? o.recipient : undefined;
      if (effect.kind === "rename-field") {
        if (o.when.model === effect.model && o.where?.[effect.from] !== undefined)
          spec.renameKey([...at, "where", effect.from], effect.to);
        if (o.when.model === effect.model && o.fields?.includes(effect.from))
          spec.set(
            [...at, "fields"],
            o.fields.map((f) => (f === effect.from ? effect.to : f)),
          );
        if (o.when.model === effect.model && Array.isArray(o.show) && o.show.includes(effect.from))
          spec.set(
            [...at, "show"],
            o.show.map((f) => (f === effect.from ? effect.to : f)),
          );
        if (list && o.when.model === effect.model && list.list === effect.from)
          spec.set([...at, "recipient"], recipientText({ ...list, list: effect.to }));
        if (
          list &&
          list.model === effect.model &&
          list.each.kind === "field" &&
          list.each.field === effect.from
        )
          spec.set(
            [...at, "recipient"],
            recipientText({ ...list, each: { ...list.each, field: effect.to } }),
          );
        if (o.replyTo === effect.from && o.when.model === effect.model)
          spec.set([...at, "replyTo"], effect.to);
        if (path[0] === effect.from && o.when.model === effect.model)
          spec.set([...at, "recipient"], [effect.to, ...path.slice(1)].join("."));
        if (path.length === 2 && path[1] === effect.from) {
          const ref = ir.models.find((m) => m.name === on)?.fields.find((f) => f.name === path[0]);
          if (ref?.type.kind === "relation" && ref.type.model === effect.model)
            spec.set([...at, "recipient"], [path[0], effect.to].join("."));
        }
      }
      if (effect.kind === "remove-field" || effect.kind === "change-field") {
        const uses = (model: string, field: string) =>
          `"${o.name}" under outgoing uses ${model}.${field}; change or remove it first.`;
        const wanted = o.when.model === effect.model ? o.where?.[effect.field] : undefined;
        if (wanted !== undefined) {
          if (effect.kind === "remove-field") return { refusal: uses(effect.model, effect.field) };
          const now = followRenamed(
            spec,
            [...at, "where", effect.field],
            wanted,
            effect.renamed ?? {},
          );
          if (lostValues(now, effect.choices).length)
            return {
              refusal: `"${o.name}" under outgoing wants a value ${effect.model}.${effect.field} no longer has; change or remove it first.`,
            };
        }
        if (
          o.when.model === effect.model &&
          (path[0] === effect.field || o.replyTo === effect.field)
        )
          return { refusal: uses(effect.model, effect.field) };
        if (
          effect.kind === "remove-field" &&
          o.when.model === effect.model &&
          o.fields?.includes(effect.field)
        )
          return { refusal: uses(effect.model, effect.field) };
        if (
          effect.kind === "remove-field" &&
          o.when.model === effect.model &&
          Array.isArray(o.show) &&
          o.show.includes(effect.field)
        )
          return { refusal: uses(effect.model, effect.field) };
        if (list && o.when.model === effect.model && list.list === effect.field)
          return { refusal: uses(effect.model, effect.field) };
        if (
          list &&
          list.model === effect.model &&
          list.each.kind === "field" &&
          list.each.field === effect.field
        )
          return { refusal: uses(effect.model, effect.field) };
        if (path.length === 2 && path[1] === effect.field) {
          const ref = ir.models.find((m) => m.name === on)?.fields.find((f) => f.name === path[0]);
          if (ref?.type.kind === "relation" && ref.type.model === effect.model)
            return { refusal: uses(effect.model, effect.field) };
        }
      }
    }
    return undefined;
  },
};

/**
 * A number on the record is texted only from a signed-in person's change (notifications.md §5),
 * and a timer's or a payment's event is never one: the entry is valid and would go quiet.
 */
function neverTexted(ctx: ParseContext, { name, when }: OutgoingIR, to: RecipientIR, at: At): void {
  const address = to.kind === "list" ? to.each : to;
  if (address.kind !== "field" || address.via !== "phone") return;
  const raisedBy =
    "timer" in when
      ? `the timer "${when.timer}"`
      : "payment" in when
        ? `the payment "${when.payment}"`
        : undefined;
  if (!raisedBy) return;
  ctx.warning(
    at,
    "text-never-sent",
    `Outgoing "${name}" never sends its text: it waits for ${raisedBy}, and a number on the record (${recipientText(to)}) is texted only when a signed-in person makes the change.`,
    "Text people who sign in and who gave their own number (owner, a role or a field that refers to User), mail an email field, or send the text from an action a signed-in person runs.",
  );
}

/**
 * A clock timer with neither "on" nor "run" is for a list mail; one no entry names does nothing,
 * which is said (a mistyped "run" would otherwise go quiet).
 */
function idleClockTimers(ctx: ParseContext, timers: TimerIR[], out: OutgoingIR[]): void {
  for (const t of timers) {
    if (t.on || t.run || t.schedule.kind === "record") continue;
    if (out.some((o) => "timer" in o.when && o.when.timer === t.name)) continue;
    ctx.warning(
      ctx.at(`timer:${t.name}`),
      "timer-does-nothing",
      `Timer "${t.name}" does nothing: it is on a clock with no records, runs no action, and no outgoing entry names it.`,
      `Give it "run" (an action), "on" (records whose event it raises), or an outgoing entry with "list" that names it (a list mail).`,
    );
  }
}

/** A list in a mail's `show` is an order's lines and nothing else, known once the pages are read. */
export function checkLines(ctx: ParseContext, parsed: Partial<SpecIR>): void {
  for (const o of parsed.outgoing ?? []) {
    if (!Array.isArray(o.show) || !("model" in o.when)) continue;
    const on = o.when.model;
    const model = parsed.models?.find((m) => m.name === on);
    for (const name of o.show) {
      const type = model?.fields.find((f) => f.name === name)?.type;
      if (type?.kind !== "relation" || !type.many) continue;
      const order = orderOf(parsed, on);
      if (order?.lines === name && channelsOf(o)?.includes("mail")) continue;
      ctx.error(
        ctx.at(`show:${o.name}`),
        "invalid-outgoing",
        `The outgoing entry "${o.name}": ${on}.${name} lists other records, so it cannot be shown.`,
        "Only the lines of an order can, in its mail: those an order page fills.",
      );
    }
  }
}
