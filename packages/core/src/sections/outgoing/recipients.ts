// Whom an outgoing entry tells and how (../outgoing.ts): its recipient, its channels or target,
// and whether the channels reach the recipient.

import { isSeq } from "yaml";
import { type Entry, type ParseContext, readNameList, readString } from "../../context.js";
import type { YamlValue } from "../../edit.js";
import type { Channel, ModelIR, RecipientIR } from "../../ir.js";
import { listed } from "../../naming.js";
import { FIELD_NAME_PATTERN, nameRule } from "../names.js";
import { capital } from "./shared.js";

/**
 * The recipient: owner, a role, an address on the record (an email or phone field, or a field that
 * refers to User; one reference away at most), or the records of a list field and then the owner
 * or an address of each (`bookings.owner`). Whether the entry's channels reach it is
 * `reachProblem`'s.
 */
export function readRecipient(
  text: string,
  model: ModelIR,
  models: ModelIR[],
): { recipient: RecipientIR; role?: string } | { problem: string } {
  if (text === "owner") return { recipient: { kind: "owner" } };
  const path = text.split(".");
  const addressOf = (of: ModelIR, name: string): "email" | "phone" | "user" | undefined => {
    const f = of.fields.find((x) => x.name === name);
    if (!f) return undefined;
    if (f.type.kind === "scalar" && (f.type.name === "email" || f.type.name === "phone"))
      return f.type.name;
    if (f.type.kind === "relation" && !f.type.many && f.type.model === "User") return "user";
    return undefined;
  };
  if (path.length === 1) {
    const via = addressOf(model, text);
    if (via) return { recipient: { kind: "field", path, via } };
    if (model.fields.some((f) => f.name === text))
      return {
        problem: `${model.name}.${text} is not an email field, a phone field or a field that refers to User, so it holds no address.`,
      };
    if (!FIELD_NAME_PATTERN.test(text))
      return {
        problem: `"recipient" is owner, a role, or a field with an address; "${text}" is none.`,
      };
    // A role, checked once every section is parsed.
    return { recipient: { kind: "role", role: text }, role: text };
  }
  if (path.length === 2) {
    const [first = "", second = ""] = path;
    const ref = model.fields.find((f) => f.name === first);
    const type = ref?.type;
    if (!ref || type?.kind !== "relation")
      return {
        problem: `${model.name}.${first} is not a reference to one record or a list of them, so "${text}" leads nowhere.`,
      };
    const other = models.find((m) => m.name === type.model);
    if (type.many) {
      // Every record of the list: its owner, or an address on it.
      if (second === "owner")
        return {
          recipient: { kind: "list", list: first, model: type.model, each: { kind: "owner" } },
        };
      const via = other ? addressOf(other, second) : undefined;
      if (!via)
        return {
          problem: `${type.model}.${second} is not owner, an email field, a phone field or a field that refers to User, so "${text}" tells nobody.`,
        };
      return {
        recipient: {
          kind: "list",
          list: first,
          model: type.model,
          each: { kind: "field", field: second, via },
        },
      };
    }
    const via = other ? addressOf(other, second) : undefined;
    if (!via)
      return {
        problem: `${type.model}.${second} is not an email field, a phone field or a field that refers to User, so "${text}" holds no address.`,
      };
    return { recipient: { kind: "field", path, via } };
  }
  return { problem: `"recipient" goes one reference away at most: "${text}" goes further.` };
}

/** A recipient as the spec writes it. */
export function recipientText(r: RecipientIR): string {
  return r.kind === "owner"
    ? "owner"
    : r.kind === "role"
      ? r.role
      : r.kind === "field"
        ? r.path.join(".")
        : `${r.list}.${r.each.kind === "owner" ? "owner" : r.each.field}`;
}

/** The built-in channels (notifications.md §4), in the order an entry's `channels` keeps them. */
export const CHANNELS: readonly Channel[] = ["mail", "push", "sms"];
const isChannel = (s: string): s is Channel => (CHANNELS as readonly string[]).includes(s);

/**
 * `to`: a channel, a list of channels, or a target's name, which stands alone; says what is wrong
 * otherwise.
 */
export function readTo(
  to: string | string[],
): { channels: Channel[] } | { target: string } | { problem: string } {
  if (!Array.isArray(to))
    return isChannel(to)
      ? { channels: [to] }
      : FIELD_NAME_PATTERN.test(to)
        ? { target: to }
        : { problem: nameRule("outgoing", to) };
  if (!to.length) return { problem: `"to" lists no channel: mail, push or sms.` };
  const other = to.find((c) => !isChannel(c));
  if (other !== undefined)
    return {
      problem: `"to" lists channels (mail, push, sms), and "${other}" is none; a target is named alone (to: ${other}).`,
    };
  const twice = to.find((c, i) => to.indexOf(c) !== i);
  if (twice) return { problem: `"to" lists ${twice} twice.` };
  return { channels: CHANNELS.filter((c) => to.includes(c)) };
}

/** An operation's `--to`: one name, or channels separated by commas (mail,push). */
export const toArg = (to: string): string | string[] =>
  to.includes(",") ? to.split(",").map((c) => c.trim()) : to.trim();

/** How the spec writes an entry's `to`: a target, one channel, or the list of them. */
export const toValue = (t: { channels: Channel[] } | { target: string }): YamlValue =>
  "target" in t ? t.target : t.channels.length === 1 ? (t.channels[0] as Channel) : [...t.channels];

/**
 * What a recipient is reached by: a person (the owner, a role's users, a field that refers to
 * User) by every channel; an email field by mail; a phone field by sms (notifications.md §2).
 */
const REACHES: Record<Channel, string> = {
  mail: "owner, a role, an email field or a field that refers to User",
  push: "a person with an account: owner, a role or a field that refers to User",
  sms: "owner, a role, a phone field or a field that refers to User",
};
/** Why a mail's `replyTo` cannot be used: it names an email field of the entry's own record. */
export function replyToProblem(
  replyTo: string,
  o: { model?: ModelIR; channels?: readonly Channel[] },
): string | undefined {
  if (!o.model) return `"replyTo" names a field of a record, and a custom action has none.`;
  if (!o.channels?.includes("mail"))
    return `"replyTo" is where a reply to a mail goes, and this goes by no mail.`;
  const field = o.model.fields.find((f) => f.name === replyTo);
  if (!field) return `"replyTo" names "${replyTo}", which ${o.model.name} does not have.`;
  if (field.type.kind !== "scalar" || field.type.name !== "email" || field.formula)
    return `"replyTo" is an email field of ${o.model.name}, and "${replyTo}" is not one.`;
  return undefined;
}

export function reachProblem(r: RecipientIR, channels: Channel[]): string | undefined {
  const via =
    r.kind === "field" ? r.via : r.kind === "list" && r.each.kind === "field" ? r.each.via : "user";
  if (via === "user") return undefined;
  const c = channels.find((x) => (via === "email" ? x !== "mail" : x !== "sms"));
  return (
    c &&
    `${c} cannot reach ${via === "email" ? "an email field" : "a phone field"}; it reaches ${REACHES[c]}.`
  );
}

/** A lone push or sms without a recipient may be a target of the old name (notifications.md §9). */
export const renameHint = (c: Channel) =>
  `If ${c} is the name of a target, rename it here and in its settings OUTGOING_${c.toUpperCase()}_URL and OUTGOING_${c.toUpperCase()}_SECRET: ${c} is a built-in channel now.`;

/** An operation's refusal of channels without a recipient; a new entry's may be an old target's. */
export const missingRecipient = (channels: Channel[], added = true) => {
  const alone = added && channels.length === 1 && channels[0] !== "mail" ? channels[0] : undefined;
  return `${capital(listed([...channels]))} ${channels.length > 1 ? "need" : "needs"} a recipient: --recipient owner, a role, or a field with an address (email, customer.email).${alone ? ` ${renameHint(alone)}` : ""}`;
};

/** A list mail goes by mail alone (reports.md §2.2, notifications.md §5). */
export const listMailOnly = (t: { channels: Channel[] } | { target: string }) =>
  "target" in t
    ? `goes by mail; a call to a target ("${t.target}") comes later.`
    : `goes by mail alone: push and sms tell a person about their own record or work, not a list.`;

/** An entry's `to` as the spec gives it, checked; said and undefined when wrong. */
export function readToNode(
  ctx: ParseContext,
  node: Entry["value"],
  where: string,
): { channels: Channel[] } | { target: string } | undefined {
  const what = `"to" of ${where}`;
  const given = isSeq(node)
    ? readNameList(ctx, node, what).map((n) => n.name)
    : readString(ctx, node, what);
  if (given === undefined) return undefined;
  const t = readTo(given);
  if (!("problem" in t)) return t;
  ctx.error(node, "invalid-outgoing", `${capital(where)}: ${t.problem}`);
  return undefined;
}
