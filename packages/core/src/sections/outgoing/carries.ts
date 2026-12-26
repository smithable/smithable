// What an outgoing entry sends of its record, field by field (../outgoing.ts): one answer for
// `validate --explain`, the app card and a change's consequences.
import type { FieldIR, ModelIR, OutgoingIR, SpecIR } from "../../ir.js";
import { channelsOf } from "../../ir.js";
import { humanize } from "../../naming.js";
import type { Effect } from "../../operation.js";
import { notSendable } from "./body.js";
import { andList } from "./shared.js";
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
export function carriedBy(o: OutgoingIR, models: readonly ModelIR[]): Carried | undefined {
  if ("custom" in o.when) return undefined;
  if (o.list) return { model: o.list.model, fields: o.list.columns, by: "columns" };
  const model = o.when.model;
  const channels = channelsOf(o);
  if (channels && !channels.includes("mail")) return { model, fields: [], by: "subject" };
  if (o.show) return { model, fields: o.show === "none" ? [] : o.show, by: "show" };
  const of = models.find((m) => m.name === model);
  return { model, fields: of ? sendable(of).map((f) => f.name) : [], by: "rule" };
}

const SETTLED: Record<Carried["by"], string> = {
  show: "show",
  columns: "columns",
  rule: "by rule: every field that may leave the app, one added later too; show names them instead",
  subject: "a push and a text carry no fields",
};

/** One line per entry for `validate --explain`: whom it tells and which fields go. */
export function carriesExplained(ir: SpecIR): string[] {
  return ir.outgoing.map((o) => {
    const c = carriedBy(o, ir.models);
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

/**
 * What a change alters in what the entries send, though it may touch no entry: a new field an
 * entry without `show` takes along, a renamed one, one whose type changed, one that goes.
 */
export function carriesChanged(
  before: SpecIR,
  after: SpecIR,
  effects: Effect[],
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
  return after.outgoing.flatMap((o) => {
    const now = carriedBy(o, after.models);
    if (!now) return [];
    const old = before.outgoing.find((x) => x.name === o.name);
    const was = old && carriedBy(old, before.models);
    // Another model's record altogether is another mail: nothing of the old one is compared.
    const kept = was && nowModel(was.model) === now.model ? was : undefined;
    const field = (ir: SpecIR, model: string, name: string) =>
      ir.models.find((m) => m.name === model)?.fields.find((f) => f.name === name);
    const sent = new Map((kept?.fields ?? []).map((f) => [nowField(kept?.model ?? "", f), f]));
    const more = now.fields.flatMap((name) => {
      const from = sent.get(name);
      if (from === undefined) return [humanize(name)];
      if (from !== name) return [`${humanize(from)} as ${humanize(name)}`];
      const [a, b] = [field(before, kept?.model ?? "", from), field(after, now.model, name)];
      const kind = b && kindOf(b, (m) => m);
      return a && kind && kindOf(a, nowModel) !== kind ? [`${humanize(name)} (now ${kind})`] : [];
    });
    const gone = [...sent]
      .filter(([name]) => !now.fields.includes(name))
      .map(([, f]) => humanize(f));
    if (!more.length && !gone.length) return [];
    const verb = channelsOf(o) ? "list" : "send";
    const what = [
      more.length ? `will ${verb} ${andList(more)}` : "",
      gone.length ? `will no longer ${verb} ${andList(gone)}` : "",
    ].filter(Boolean);
    const says = `The ${channelsOf(o) ? "mail" : "call"} ${o.name} to ${whomText(o, "the record's owner")} ${what.join(" and ")}.`;
    return [{ says, model: now.model }];
  });
}
