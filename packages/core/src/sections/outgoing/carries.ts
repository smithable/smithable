// What an outgoing entry sends of its record, field by field (../outgoing.ts): one answer for
// `validate --explain`, the app card and a change's consequences.
import type { AuthIR } from "../../auth.js";
import type { ContentIR } from "../../content.js";
import type { FieldIR, ModelIR, OutgoingIR, SpecIR } from "../../ir.js";
import { channelsOf, titleField, USER_MODEL } from "../../ir.js";
import { humanize, listed } from "../../naming.js";
import type { Effect } from "../../operation.js";
import { linesMailed } from "../../order-lines.js";
import { placeholdersOf } from "../../template.js";
import { notSendable } from "./body.js";
import { tellsText, whomText } from "./text.js";

/** The fields an entry sends when it names none: each that may leave the app, not worked out. */
export const sendable = (model: ModelIR): FieldIR[] =>
  model.fields.filter((f) => !f.formula && !notSendable(f));

/** What an entry sends: field names of `model`, and what settled them. */
export interface Carried {
  model: string;
  fields: string[];
  /** `rule`: no `show`, so every field that may go. `subject`: a push or a text lists no fields. */
  by: "show" | "columns" | "rule" | "subject";
}

/**
 * What a call says of the record beside its fields: its id always, and without `show` when it was
 * made and changed. A mail names neither.
 */
export const carriedBeside = (o: OutgoingIR): ("id" | "createdAt" | "updatedAt")[] =>
  channelsOf(o) || "custom" in o.when ? [] : o.show ? ["id"] : ["id", "createdAt", "updatedAt"];

/** Undefined for a custom action's entry: it has no record, and sends the input and output. */
export function carriedBy(
  o: OutgoingIR,
  { models, pages }: Pick<SpecIR, "models" | "pages">,
  auth?: AuthIR,
): Carried | undefined {
  if ("custom" in o.when) return undefined;
  if (o.list) return { model: o.list.model, fields: o.list.columns, by: "columns" };
  const model = o.when.model;
  const channels = channelsOf(o);
  if (channels && !channels.includes("mail")) return { model, fields: [], by: "subject" };
  if (o.show) return { model, fields: o.show === "none" ? [] : o.show, by: "show" };
  const of = models.find((m) => m.name === model);
  const order = linesMailed(o, { models, pages }, auth);
  return {
    model,
    fields: of ? [...sendable(of).map((f) => f.name), ...(order ? [order.lines] : [])] : [],
    by: "rule",
  };
}

const SETTLED: Record<Carried["by"], string> = {
  show: "show",
  columns: "columns",
  rule: "by rule: every field that may leave the app, one added later too; show names them instead",
  subject: "a push and a text carry no fields",
};

/** One line per entry for `validate --explain`: whom it tells and which fields go. */
export function carriesExplained(ir: SpecIR, auth?: AuthIR): string[] {
  return ir.outgoing.map((o) => {
    const c = carriedBy(o, ir, auth);
    const beside = carriedBeside(o);
    const fields = [...(beside.length ? ["its id"] : []), ...(c?.fields ?? [])].join(", ");
    const times = beside.includes("createdAt") ? ", and when it was created and updated" : "";
    const before = o.previous ? ", and what the changed ones were before" : "";
    const what =
      !c && "custom" in o.when
        ? `with what the action ${o.when.custom} was given and returned`
        : c?.by === "subject"
          ? `with its subject alone (${SETTLED.subject})`
          : c?.fields.length
            ? `with ${fields}${times}${before} (${SETTLED[c.by]})`
            : `with ${beside.length ? "its id" : "the text"} alone (show: none)`;
    return `outgoing ${o.name}: ${tellsText(o)}, ${what}`;
  });
}

/** What a field is, in a word, for whether a mail shows it another way: not a choice's values. */
const kindOf = ({ type }: FieldIR, now: (model: string) => string) =>
  type.kind === "scalar"
    ? type.name
    : type.kind === "relation"
      ? `a ${humanize(now(type.model)).toLowerCase()}`
      : "a choice";

const modelOf = (ir: SpecIR, name: string) => ir.models.find((m) => m.name === name);

/** The model a field of `model` refers to, when it is one record of the app's own. */
function referred(ir: SpecIR, model: ModelIR, name: string): ModelIR | undefined {
  const type = model.fields.find((f) => f.name === name)?.type;
  return type?.kind === "relation" && !type.many && type.model !== USER_MODEL
    ? modelOf(ir, type.model)
    : undefined;
}

/** The model the field a path leads to refers to. */
function fieldTarget(ir: SpecIR, model: string, path: string): ModelIR | undefined {
  const type = fieldAt(ir, model, path)?.type;
  return type?.kind === "relation" && !type.many && type.model !== USER_MODEL
    ? modelOf(ir, type.model)
    : undefined;
}

/** The field a path leads to ("customer.name"), if there is one. */
function fieldAt(ir: SpecIR, model: string, path: string): FieldIR | undefined {
  const [first = "", ...rest] = path.split(".");
  const of = modelOf(ir, model);
  if (!of) return undefined;
  if (!rest.length) return of.fields.find((f) => f.name === first);
  const next = referred(ir, of, first);
  return next && fieldAt(ir, next.name, rest.join("."));
}

/** The paths that make up a record's name: its title, or its parts, a reference by its own name. */
function namePaths(ir: SpecIR, model: ModelIR, depth = 0): string[] {
  const along = (of: ModelIR, field: string): string[] => {
    const next = depth < 2 ? referred(ir, of, field) : undefined;
    return next ? namePaths(ir, next, depth + 1).map((p) => `${field}.${p}`) : [field];
  };
  return (model.nameParts ?? [{ field: titleField(model) }]).flatMap((part) => {
    if (!("through" in part) || !part.through) return along(model, part.field);
    const next = referred(ir, model, part.through);
    return next ? along(next, part.field).map((p) => `${part.through}.${p}`) : [];
  });
}

/** What a mail's subject and text pull in of its record by their placeholders. */
function pulled(ir: SpecIR, model: ModelIR, words: ContentIR["outgoing"][string]): string[] {
  const own = (name: string) => model.fields.some((f) => f.name === name);
  return placeholdersOf(`${words.subject ?? ""} ${words.text ?? ""}`).flatMap((path) => {
    const [first = "", second] = path.split(".");
    if (first === "title") return namePaths(ir, model);
    // The mail's own words, which no field is reached by (outgoing-templates.md §3).
    if (["link", "by", "view", "pay"].includes(first)) return [];
    if (first === "before") return second && own(second) ? [second] : [];
    if (second === undefined) return own(first) ? [first] : [];
    return fieldAt(ir, model.name, path) ? [path] : [];
  });
}

/** "Phone", "Customer's name": a path as the sentence names it. */
const said = (path: string) =>
  path
    .split(".")
    .map((part, i) => {
      const word = part === "id" ? "number" : humanize(part);
      return i ? word.toLowerCase() : humanize(word);
    })
    .join("'s ");

/**
 * What a change alters in what the entries send, though it may touch no entry: a new field an
 * entry without `show` takes along, a renamed one, one whose type changed, one that goes. A mail
 * also carries what its text's placeholders pull in, and a referenced record by its name.
 */
export function carriesChanged(
  before: SpecIR,
  after: SpecIR,
  effects: Effect[],
  texts: { before?: ContentIR["outgoing"]; after?: ContentIR["outgoing"] } = {},
): { says: string; model: string }[] {
  // Names before the change as they are after it, renames followed in their order.
  const nowModel = (model: string) =>
    effects.reduce((m, e) => (e.kind === "rename-model" && e.from === m ? e.to : m), model);
  const nowField = (model: string, field: string) =>
    effects.reduce(
      (f, e) =>
        e.kind === "rename-field" && nowModel(e.model) === nowModel(model) && e.from === f
          ? e.to
          : f,
      field,
    );
  // A path before the change by the names after it.
  const nowPath = (model: string, path: string): string => {
    const [first = "", ...rest] = path.split(".");
    const of = modelOf(before, model);
    const next = of && referred(before, of, first);
    return [
      nowField(model, first),
      ...(rest.length && next ? [nowPath(next.name, rest.join("."))] : rest),
    ].join(".");
  };
  const carried = (ir: SpecIR, o: OutgoingIR, words?: ContentIR["outgoing"][string]) => {
    const c = carriedBy(o, ir);
    const of = c && modelOf(ir, c.model);
    if (!c || !of || !words || o.list || !channelsOf(o)?.includes("mail")) return c;
    return { ...c, fields: [...new Set([...c.fields, ...pulled(ir, of, words)])] };
  };
  return after.outgoing.flatMap((o) => {
    const now = carried(after, o, texts.after?.[o.name]);
    if (!now) return [];
    const old = before.outgoing.find((x) => x.name === o.name);
    const was = old && carried(before, old, texts.before?.[old.name]);
    // Another model's record altogether is another mail: nothing of the old one is compared.
    const kept = was && nowModel(was.model) === now.model ? was : undefined;
    const sent = new Map((kept?.fields ?? []).map((f) => [nowPath(kept?.model ?? "", f), f]));
    const more = now.fields.flatMap((name) => {
      const from = sent.get(name);
      if (from === undefined) return [said(name)];
      if (from !== name) return [`${said(from)} as ${said(name)}`];
      const [a, b] = [fieldAt(before, kept?.model ?? "", from), fieldAt(after, now.model, name)];
      const kind = b && kindOf(b, (m) => m);
      return a && kind && kindOf(a, nowModel) !== kind ? [`${said(name)} (now ${kind})`] : [];
    });
    const gone = [...sent].filter(([name]) => !now.fields.includes(name)).map(([, f]) => said(f));
    // A reference goes by its record's name: another field naming that record is other words.
    for (const name of channelsOf(o)?.includes("mail") ? now.fields : []) {
      const from = sent.get(name);
      if (from === undefined || !kept) continue;
      const [oldOf, newOf] = [
        fieldTarget(before, kept.model, from),
        fieldTarget(after, now.model, name),
      ];
      if (!oldOf || !newOf || nowModel(oldOf.name) !== newOf.name) continue;
      const olds = namePaths(before, oldOf).map((p) => [nowPath(oldOf.name, p), p] as const);
      const news = namePaths(after, newOf);
      // A field a placeholder names itself is said above.
      const named = (p: string) =>
        !now.fields.includes(`${name}.${p}`) && !sent.has(`${name}.${p}`);
      more.push(
        ...news
          .filter((p) => !olds.some(([x]) => x === p) && named(p))
          .map((p) => said(`${name}.${p}`)),
      );
      gone.push(
        ...olds.filter(([p]) => !news.includes(p) && named(p)).map(([, p]) => said(`${from}.${p}`)),
      );
    }
    if (!more.length && !gone.length) return [];
    const verb = channelsOf(o) ? "list" : "send";
    const what = [
      more.length ? `will ${verb} ${listed(more)}` : "",
      gone.length ? `will no longer ${verb} ${listed(gone)}` : "",
    ].filter(Boolean);
    const says = `The ${channelsOf(o) ? "mail" : "call"} ${o.name} to ${whomText(o, "the record's owner")} ${what.join(" and ")}.`;
    return [{ says, model: now.model }];
  });
}
