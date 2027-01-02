// The placeholders of the content file's texts (../content.ts): an action's question before it
// runs, and an outgoing entry's subject and text.
import { isScalar } from "yaml";
import { modelAccess } from "../access.js";
import type { AuthIR } from "../auth.js";
import { confirmPlaceholderProblem } from "../confirm-text.js";
import type { Entry, ParseContext } from "../context.js";
import {
  channelsOf,
  type ModelIR,
  type OutgoingIR,
  type SpecIR,
  titleField,
  USER_MODEL,
} from "../ir.js";
import { linesMailed, readsLines } from "../order-lines.js";
import { notSendable, workedOutFrom, workedOutRefused } from "../sections/outgoing.js";
import { didYouMean } from "../suggest.js";
import { placeholdersOf } from "../template.js";

/**
 * An action's question before it runs (record-documents.md §6): only for one that asks
 * (`confirm: true`), with placeholders of the record it runs on.
 */
export function checkConfirmText(
  ctx: ParseContext,
  texts: Entry[],
  name: string,
  ir: SpecIR,
): void {
  const entry = texts.find((t) => t.key === "confirm");
  if (!entry || !isScalar(entry.value) || typeof entry.value.value !== "string") return;
  const action = ir.actions.find((a) => a.name === name);
  if (!action || action.custom || !action.confirm) {
    ctx.error(
      entry.keyNode,
      "invalid-confirm",
      `"confirm" of action "${name}" is the question its button asks first, and the action does not ask.`,
      action && !action.custom
        ? `Add "confirm: true" to action ${name} in smithable.yml.`
        : undefined,
    );
    return;
  }
  for (const path of new Set(placeholdersOf(entry.value.value))) {
    const problem = confirmPlaceholderProblem(path, action, ir);
    if (problem)
      ctx.error(
        entry.value,
        "invalid-placeholder",
        `"confirm" of action "${name}": ${problem.message}`,
        problem.hint,
      );
  }
}

/**
 * The placeholders of an outgoing entry's subject and text (docs/design/outgoing-templates.md
 * §3 and §4): each a path the entry can fill, and none the recipient may not read.
 */
export function checkOutgoingTexts(
  ctx: ParseContext,
  texts: Entry[],
  name: string,
  ir: SpecIR,
  auth?: AuthIR,
): void {
  const entry = ir.outgoing.find((o) => o.name === name);
  if (!entry) return;
  let any = false;
  for (const { key, value } of texts) {
    if (!isScalar(value) || typeof value.value !== "string") continue;
    const where = `"${key}" of outgoing "${name}"`;
    for (const path of new Set(placeholdersOf(value.value))) {
      // A link or a name reveals nothing of the record, nor do a list mail's count and day; the rest
      // does, {view} too: its link opens the record's document.
      const quiet = entry.list ? ["link", "by", "count", "date"] : ["link", "by", "pay"];
      if (!quiet.includes(path)) any = true;
      // The link is the recipient's alone: a subject is shown in lists and notices, the text is not.
      if ((path === "view" || path === "pay") && key === "subject") {
        ctx.error(
          value,
          `${path}-in-subject`,
          `${where}: "{${path}}" is a link for the mail's text, not its subject.`,
          `Move {${path}} into the text.`,
        );
        continue;
      }
      const problem = placeholderProblem(path, entry, ir, auth);
      if (!problem) continue;
      if (problem.warning)
        ctx.warning(value, problem.code, `${where}: ${problem.message}`, problem.hint);
      else ctx.error(value, problem.code, `${where}: ${problem.message}`, problem.hint);
    }
  }
  // A role that may not read the record is warned about for the default body (auth.ts); a text
  // written for them with the record's values in it is a mistake, not an oversight.
  const r = entry.recipient;
  const when = entry.when;
  const model = "model" in when ? ir.models.find((m) => m.name === when.model) : undefined;
  // A push or a text shows its subject on a locked screen (notifications.md §6): a placeholder
  // that reaches a field about a person is said. One that looks sensitive (`sensitiveKind`) is
  // refused in every text already (`notSendable`).
  const subject = texts.find((t) => t.key === "subject")?.value;
  if (model && channelsOf(entry)?.some((c) => c !== "mail") && isScalar(subject))
    for (const path of new Set(placeholdersOf(String(subject.value)))) {
      const why = aboutAPerson(path, model, ir);
      // A placeholder refused already is said once.
      const refused = placeholderProblem(path, entry, ir, auth);
      if (why && (!refused || refused.warning))
        ctx.warning(
          subject,
          "subject-on-locked-screen",
          `"subject" of outgoing "${name}": {${path}} ${why}, and a push or a text shows its subject on a locked screen, to whoever holds the phone.`,
          "Leave it out of the subject, or tell by mail alone; {number} or a time is fine.",
        );
    }
  if (any && auth && model && channelsOf(entry) && r?.kind === "role") {
    const read = modelAccess(model, auth).read;
    if (!read.public && !read.roles.includes(r.role)) {
      const at = texts.find((t) => isScalar(t.value))?.value;
      if (at)
        ctx.error(
          at,
          "recipient-cannot-read",
          `Outgoing "${name}" ${channelsOf(entry)?.includes("mail") ? "mails" : "tells"} every ${r.role} the ${model.name}'s values, which ${r.role} may not read.`,
          `Let ${r.role} read ${model.name} (read: [${model.name}] under roles.${r.role} in smithable.auth.yml), or ${channelsOf(entry)?.includes("mail") ? "mail" : "tell"} another role.`,
        );
    }
  }
}

/**
 * What a placeholder reveals about a person, by the field's type (an email, a phone, a user) or
 * by being the name of whoever made the change; undefined for anything else. A title ({title},
 * or a reference's {customer}) is checked by the fields that name the record.
 */
function aboutAPerson(path: string, model: ModelIR, ir: SpecIR, depth = 0): string | undefined {
  if (path === "by") return "names the person whose change it is";
  const [first = "", second] = path.split(".");
  const fieldOf = (m: ModelIR, name: string | undefined) => m.fields.find((x) => x.name === name);
  const named = (m: ModelIR): string | undefined =>
    depth > 1
      ? undefined
      : (
          m.nameParts?.map((p) => (p.through ? `${p.through}.${p.field}` : p.field)) ?? [
            titleField(m),
          ]
        )
          .map((p) => aboutAPerson(p, m, ir, depth + 1))
          .find(Boolean);
  if (first === "title" && second === undefined) return named(model);
  let f = fieldOf(model, first === "before" ? second : first);
  if (f?.type.kind === "relation" && first !== "before") {
    if (f.type.model === USER_MODEL) return "names a user";
    const target = f.type.model;
    const other = ir.models.find((m) => m.name === target);
    if (!other) return undefined;
    if (second === undefined) return named(other);
    f = fieldOf(other, second);
  } else if (second !== undefined && first !== "before") return undefined;
  if (!f) return undefined;
  if (f.type.kind === "scalar" && f.type.name === "email") return "is an email address";
  if (f.type.kind === "scalar" && f.type.name === "phone") return "is a phone number";
  return f.type.kind === "relation" && f.type.model === USER_MODEL ? "names a user" : undefined;
}

type PlaceholderProblem = { code: string; message: string; hint?: string; warning?: true };

/**
 * What is wrong with one placeholder of an outgoing text, if anything: the paths of
 * outgoing-templates.md §3 and, with the auth rules, the recipient's view of §4.
 */
export function placeholderProblem(
  path: string,
  entry: OutgoingIR,
  ir: SpecIR,
  auth?: AuthIR,
): PlaceholderProblem | undefined {
  const bad = (message: string, hint?: string, code = "invalid-placeholder") => ({
    code,
    message,
    ...(hint ? { hint } : {}),
  });
  if ("custom" in entry.when)
    return bad(
      `a custom action's mail shows its input and output and takes no placeholders; "{${path}}" cannot be filled.`,
    );
  // A list mail has no record: how many it shows and the day it is for (reports.md §2.2).
  if (entry.list)
    return path === "count" || path === "date"
      ? undefined
      : bad(
          `a list mail has no record, so "{${path}}" cannot be filled; its placeholders are {count} (how many records) and {date} (the day).`,
        );
  const model = ir.models.find((m) => "model" in entry.when && m.name === entry.when.model);
  if (!model) return undefined;
  const changed = "event" in entry.when && entry.when.event === "changed";
  const parts = path.split(".");
  if (parts.length > 2 || parts.some((p) => !p))
    return bad(
      `"{${path}}" is not a field, or a reference's field one hop away, like {number} or {customer.name}.`,
    );
  const [first = "", second] = parts;
  // A worked-out field of the record itself, worked out when the mail is written (record-documents.md §3).
  const worked = workedOutRefused(Boolean(channelsOf(entry)), entry.when);
  // An order's lines, in short, in its mail (order-lines.ts): as if the entry listed what it may.
  const order = linesMailed({ ...entry, show: undefined }, ir);
  const offered = () => [
    ...(order ? [order.lines] : []),
    ...model.fields
      .filter(
        (f) =>
          (f.formula ? !worked && !workedOutFrom(f, model, ir.models) : true) && !notSendable(f),
      )
      .map((f) => f.name),
    "title",
    "link",
    "by",
    ...(!entry.list && documentOf(model.name, ir) ? ["view"] : []),
    ...(changed ? ["before.<field>"] : []),
  ];
  const unknown = (of: { name: string; fields: { name: string }[] }, name: string) =>
    bad(
      `${of.name} has no field named "${name}".`,
      didYouMean(name, of === model ? offered() : of.fields.map((f) => f.name)) ??
        `The placeholders here: ${offered().join(", ")}.`,
      "unknown-placeholder",
    );
  const cannot = (
    of: string,
    f: { name: string; formula?: unknown; type: OutgoingFieldType },
    formula = worked,
  ) => {
    const field = f as Parameters<typeof notSendable>[0];
    const why =
      (f.formula ? (formula ?? workedOutFrom(field, model, ir.models)) : undefined) ??
      notSendable(field);
    return why ? bad(`${of}.${f.name} ${why}, so it cannot fill a placeholder.`) : undefined;
  };
  if (second === undefined) {
    if (first === "title" || first === "link") return undefined;
    // The pay link (payments.md §4.1): one record's page where someone without an account pays it,
    // by the model's payments entry (a model has one), when it pays an existing record.
    if (first === "pay") {
      const paying = ir.payments.find((p) => p.on === model.name);
      if (!paying || paying.when === "created")
        return bad(
          `"{pay}" links to the page where a ${model.name} is paid, and no payments entry pays an existing ${model.name}.`,
        );
      if (entry.list)
        return bad(`"{pay}" links to one record's payment, and this mail lists several.`);
      if ("event" in entry.when && entry.when.event === "deleted")
        return bad(`"{pay}" links to a ${model.name}'s payment, and a deleted one is not paid.`);
      return entry.to === "mail"
        ? undefined
        : bad(`"{pay}" is a link for a mail's recipients, and this entry sends no mail.`);
    }
    // The link to a copy of what was sent (record-documents.md §5), for one record's mail.
    if (first === "view") {
      if (!documentOf(model.name, ir))
        return bad(
          `"{view}" links to a copy of the ${model.name}'s document as sent, and no crud page of ${model.name} has a "document".`,
        );
      if (entry.list)
        return bad(`"{view}" links to one record's copy, and this mail lists several.`);
      // The copy is read when the mail is queued: a deleted record has none to send.
      if ("event" in entry.when && entry.when.event === "deleted")
        return bad(
          `"{view}" links to a copy of the ${model.name} as sent, and a deleted one has none to send.`,
        );
      return entry.to === "mail"
        ? undefined
        : bad(`"{view}" is a link for a mail's recipients, and this entry sends no mail.`);
    }
    if (first === "by") {
      const r = entry.recipient;
      if (r && (r.kind === "field" || (r.kind === "list" && r.each.kind === "field")))
        return {
          code: "by-to-address",
          message: `"{by}" tells the address on the record the name of the person whose change it is.`,
          hint: "Leave it out if the people who get this mail should not see who in the app made the change.",
          warning: true,
        };
      return undefined;
    }
    if (first === "before")
      return bad(`"{before}" needs a field: "{before.status}" says what the status was.`);
    const f = model.fields.find((x) => x.name === first);
    if (!f) return unknown(model, first);
    if (order?.lines !== first) return cannot(model.name, f);
    const role = entry.recipient?.kind === "role" ? entry.recipient.role : undefined;
    return !auth || !role || readsLines(order, role, ir, auth)
      ? undefined
      : bad(
          `"{${first}}" would tell ${role} what was ordered, and ${role} may not read ${order.line} and ${order.from} both.`,
        );
  }
  if (first === "before") {
    if (!changed)
      return bad(
        `"{${path}}" says what a field was before a change, so it goes with "${model.name} changed" only.`,
      );
    const f = model.fields.find((x) => x.name === second);
    if (!f) return unknown(model, second);
    return cannot(model.name, f, "is worked out when the record is read, and not kept from before");
  }
  const ref = model.fields.find((x) => x.name === first);
  if (!ref) return unknown(model, first);
  if (ref.type.kind !== "relation" || ref.type.many)
    return bad(
      `${model.name}.${first} is not a reference to one record, so "{${path}}" leads nowhere.`,
    );
  const otherName = ref.type.model;
  const other = ir.models.find((m) => m.name === otherName);
  if (!other) return undefined;
  const f = other.fields.find((x) => x.name === second);
  if (!f) return unknown(other, second);
  const why = cannot(
    other.name,
    f,
    "is worked out on its own record, one hop away, which a mail does not read",
  );
  if (why) return why;
  // The recipient's view (§4): the referenced record's title is in every mail already; another
  // of its fields only for a role that may read the other model.
  if (second === titleField(other) || other.nameParts?.some((p) => p.field === second))
    return undefined;
  if (!auth || !channelsOf(entry)) return undefined;
  const r = entry.recipient;
  const read = modelAccess(other, auth).read;
  if (read.public) return undefined;
  if (r?.kind === "role" && read.roles.includes(r.role)) return undefined;
  // An owner has some role; when every role that is not admin may read the other model, so may they.
  if (
    r?.kind === "owner" &&
    auth.roles
      .filter((role) => role.name !== "admin")
      .every((role) => read.roles.includes(role.name))
  )
    return undefined;
  const who = !r
    ? "the recipient"
    : r.kind === "role"
      ? r.role
      : r.kind === "owner"
        ? `a ${model.name}'s owner`
        : `the address in ${r.kind === "field" ? r.path.join(".") : `${r.list}.${r.each.kind === "owner" ? "owner" : r.each.field}`}`;
  return {
    code: "placeholder-not-readable",
    message: `"{${path}}" would tell ${who} what ${other.name}.${second} holds, which ${who} may not read.`,
    hint: `Use {${first}} (its title)${r?.kind === "role" ? `, or let ${r.role} read ${other.name}` : ""}.`,
  };
}

type OutgoingFieldType = SpecIR["models"][number]["fields"][number]["type"];

/** The document a crud page of the model has, if any (record-documents.md §4). */
function documentOf(model: string, ir: SpecIR) {
  return ir.pages?.find((p) => p.pattern.kind === "crud" && p.pattern.model === model && p.document)
    ?.document;
}
