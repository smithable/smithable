// What an outgoing entry carries (../outgoing.ts): the fields whose change counts, and the fields
// its mail or call shows, with why a field may not leave the app.

import type { Expr } from "../../formula.js";
import type { FieldIR, ModelIR } from "../../ir.js";
import { isUpload } from "../../ir.js";
import { plainMissingIn } from "../../plain.js";
import { SENSITIVE_REASON, sensitiveKind } from "../../sensitive.js";
import { didYouMean } from "../../suggest.js";
import type { When } from "./when.js";

/**
 * `fields`: the stored fields of the model whose change counts, only for `<Model> changed`; says
 * what is wrong otherwise.
 */
export function readFields(
  fields: string[],
  when: When,
  model: ModelIR,
): { fields: string[] } | { problem: string; plain?: string } {
  if (!("event" in when) || when.event !== "changed")
    return {
      problem: `"fields" says which fields' change counts, so it goes with "${model.name} changed" only.`,
    };
  if (!fields.length) return { problem: `"fields" names at least one field of ${model.name}.` };
  for (const name of fields) {
    const f = model.fields.find((x) => x.name === name);
    if (!f)
      return {
        problem: `${model.name} has no field named "${name}".${
          didYouMean(
            name,
            model.fields.map((x) => x.name),
          )
            ? ` ${didYouMean(
                name,
                model.fields.map((x) => x.name),
              )}`
            : ""
        }`,
        plain: plainMissingIn(
          model.name,
          "field",
          name,
          model.fields.map((x) => x.name),
        ),
      };
    if (f.formula)
      return {
        problem: `${model.name}.${name} is worked out from other fields, so it never changes by itself; name those.`,
      };
    if (f.type.kind === "relation" && f.type.many)
      return {
        problem: `${model.name}.${name} lists other records and stores nothing, so it never changes by itself.`,
      };
  }
  return { fields: [...new Set(fields)] };
}

/**
 * Why a field never goes in a mail or a call (docs/design/outgoing-templates.md §4) or on a
 * document (record-documents.md §4): it holds files, it looks sensitive, or it lists other
 * records. Undefined when it may go.
 */
export function notSendable(f: FieldIR): string | undefined {
  if (isUpload(f)) return "holds files or pictures";
  const sensitive = sensitiveKind(f);
  if (sensitive) return SENSITIVE_REASON[sensitive];
  if (f.type.kind === "relation" && f.type.many) return "lists other records";
  return undefined;
}

/**
 * Why an entry cannot name a worked-out field of its record (docs/design/record-documents.md
 * §3), or undefined when it may: a mail, push or text on a record that is still there works it
 * out in the change's own transaction; a call and a deleted record's mail do not (a list mail's
 * columns never: readList says so).
 */
export function workedOutRefused(told: boolean, when: When): string | undefined {
  if (!told) return "is worked out when the record is read, which a call does not do";
  if ("event" in when && when.event === "deleted")
    return "is worked out from the record as it is, and a deleted record is gone";
  return undefined;
}

/**
 * Why a worked-out field may not leave the app, or undefined: a field it is worked out from is
 * one notSendable refuses, on the record itself, through the record's other worked-out fields,
 * or on the records of a list it adds up (record-documents.md §3). The list itself may be read.
 */
export function workedOutFrom(
  f: FieldIR,
  model: ModelIR,
  models: readonly ModelIR[],
): string | undefined {
  const seen = new Set<string>();
  const field = (of: ModelIR, name: string): string | undefined => {
    const read = of.fields.find((x) => x.name === name);
    if (!read || seen.has(`${of.name}.${name}`)) return undefined;
    seen.add(`${of.name}.${name}`);
    if (read.formula) return walk(read.formula, of);
    const why = isUpload(read) || sensitiveKind(read) ? notSendable(read) : undefined;
    return why
      ? `is worked out from ${of === model ? name : `${of.name}.${name}`}, which ${why}`
      : undefined;
  };
  const walk = (expr: Expr, of: ModelIR): string | undefined => {
    switch (expr.kind) {
      case "field":
        return field(of, expr.name);
      case "unary":
        return walk(expr.operand, of);
      case "binary":
        return walk(expr.left, of) ?? walk(expr.right, of);
      case "call":
        for (const arg of expr.args) {
          const why = walk(arg, of);
          if (why) return why;
        }
        return undefined;
      case "aggregate": {
        const type = of.fields.find((x) => x.name === expr.list)?.type;
        const listed =
          type?.kind === "relation" ? models.find((m) => m.name === type.model) : undefined;
        if (!listed) return undefined;
        return (
          (expr.field ? field(listed, expr.field) : undefined) ??
          (expr.value ? walk(expr.value, listed) : undefined)
        );
      }
      default:
        return undefined;
    }
  };
  seen.add(`${model.name}.${f.name}`);
  return f.formula ? walk(f.formula, model) : undefined;
}

/**
 * `show` (or a list mail's `columns`): the fields the mail lists and a call carries, each one
 * the record page shows; a worked-out one where `worked` says nothing against it and nothing
 * it is worked out from may not leave the app.
 */
export function readShow(
  names: string[],
  model: ModelIR,
  key: string,
  worked: string | undefined,
  models: readonly ModelIR[],
  lines?: (name: string) => boolean,
): { show: string[] } | { problem: string; plain?: string } {
  if (!names.length)
    return {
      problem: `"${key}" names at least one field of ${model.name}${key === "show" ? ", or is none" : ""}.`,
    };
  for (const name of names) {
    const f = model.fields.find((x) => x.name === name);
    if (!f) {
      const hint = didYouMean(
        name,
        model.fields.map((x) => x.name),
      );
      return {
        problem: `${model.name} has no field named "${name}".${hint ? ` ${hint}` : ""}`,
        plain: plainMissingIn(
          model.name,
          "field",
          name,
          model.fields.map((x) => x.name),
        ),
      };
    }
    if (f.type.kind === "relation" && f.type.many && lines?.(name)) continue;
    const why =
      (f.formula ? (worked ?? workedOutFrom(f, model, models)) : undefined) ?? notSendable(f);
    if (why) return { problem: `${model.name}.${name} ${why}, so it cannot be shown.` };
  }
  return { show: [...new Set(names)] };
}

/**
 * `show` and `previous` as the spec or an operation gives them (outgoing-templates.md §2): the
 * fields in order or "none", and whether a change says what the fields were. `lines` says of a list
 * that it is an order's lines, which a mail shows in short (order-lines.ts).
 */
export function readBody(
  body: { show?: string[] | "none"; previous?: boolean },
  when: When,
  model: ModelIR,
  told = false,
  models: readonly ModelIR[] = [model],
  lines?: (name: string) => boolean,
): { show?: string[] | "none"; previous?: boolean } | { problem: string; plain?: string } {
  const out: { show?: string[] | "none"; previous?: boolean } = {};
  if (body.show !== undefined) {
    const none =
      body.show === "none" ||
      (Array.isArray(body.show) && body.show.length === 1 && body.show[0] === "none");
    if (none) out.show = "none";
    else {
      const r = readShow(
        body.show as string[],
        model,
        "show",
        workedOutRefused(told, when),
        models,
        told && !("event" in when && when.event === "deleted") ? lines : undefined,
      );
      if ("problem" in r) return r;
      out.show = r.show;
    }
  }
  if (body.previous) {
    if (!("event" in when) || when.event !== "changed")
      return {
        problem: `"previous" says what the changed fields were, so it goes with "${model.name} changed" only.`,
      };
    out.previous = true;
  }
  return out;
}
