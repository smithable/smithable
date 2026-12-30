// A `where` condition: field values a record must have. Public reads, dashboard tiles, capacities
// and landing records sections all take one, so they read, check, follow and describe it alike.

import { isScalar, isSeq, type ParsedNode } from "yaml";
import { type At, mapEntries, type ParseContext } from "./context.js";
import type { YamlEditor } from "./edit.js";
import { valueTypeOf } from "./formula.js";
import { type Condition, conditionFits, type FieldIR, type ModelIR, referenceWant } from "./ir.js";
import { article, humanize } from "./naming.js";
import { plainly, plainMissingIn } from "./plain.js";
import { didYouMean } from "./suggest.js";

/**
 * Reads a `where` map: a choice field's value (or a list of them), or a yes/no field's true or
 * false. With a model, each field and value is checked and a wrong one is said with a hint.
 */
export function readCondition(
  ctx: ParseContext,
  node: At,
  what: string,
  model?: ModelIR,
  /** A computed field may be named (a condition read on the loaded record, not in a query). */
  computed = false,
  /**
   * A reference field may be named (an action's `when`): `none` (empty), `any` (set), and for
   * a field that refers to User `ME()` (the person signed in) or `not ME()`.
   */
  reference = false,
): Condition | undefined {
  const condition: Condition = {};
  for (const { key, keyNode, value } of mapEntries(ctx, node, what) ?? []) {
    const wanted = wantedOf(value);
    if (wanted === undefined) {
      const field = model?.fields.find((f) => f.name === key);
      const message = field
        ? unfit(field, what, written(value), computed, reference)
        : `"${key}" in ${what} is one value, a list of values, or true or false, not ${written(value)}.`;
      ctx.error(value, "invalid-value", message);
      continue;
    }
    if (model && !conditionFits(model, key, wanted, computed, reference)) {
      const wrong = conditionProblem(model, key, wanted, what, computed, reference);
      ctx.error(
        wrong.code === "unknown-field" ? keyNode : value,
        wrong.code,
        wrong.message,
        wrong.hint,
        wrong.plain ? plainly(wrong.plain) : undefined,
      );
      continue;
    }
    const field = model?.fields.find((f) => f.name === key);
    condition[key] =
      field?.type.kind === "relation" && typeof wanted === "string"
        ? (referenceWant(wanted) ?? wanted)
        : wanted;
  }
  return Object.keys(condition).length ? condition : undefined;
}

/**
 * Why a condition does not fit its model (`conditionFits` says it does not): which field, and which
 * value of it. One wording for every place that takes a condition, whatever its own code is.
 */
export function conditionProblem(
  model: ModelIR,
  key: string,
  wanted: Condition[string],
  what: string,
  computed = false,
  reference = false,
): {
  code: "unknown-field" | "unknown-value" | "invalid-where";
  message: string;
  hint?: string;
  plain?: string;
} {
  const field = model.fields.find((f) => f.name === key);
  if (!field) {
    const names = model.fields.map((f) => f.name);
    const hint = didYouMean(key, names);
    return {
      code: "unknown-field",
      message: `${model.name} has no field named "${key}".`,
      ...(hint ? { hint } : {}),
      plain: plainMissingIn(model.name, "field", key, names),
    };
  }
  if (field.type.kind === "choice" && typeof wanted !== "boolean") {
    const { values } = field.type;
    const named = Array.isArray(wanted) ? wanted : [wanted];
    const missing = named.find((v) => !values.includes(v));
    if (missing === undefined) {
      const twice = named.find((v, i) => named.indexOf(v) !== i);
      return { code: "unknown-value", message: `"${key}" in ${what} names "${twice}" twice.` };
    }
    const hint = didYouMean(missing, values);
    return {
      code: "unknown-value",
      message: `${model.name}.${key} has no value "${missing}".`,
      ...(hint ? { hint } : {}),
      plain: plainMissingIn(key, "choice", missing, values),
    };
  }
  const said = Array.isArray(wanted) ? "a list" : JSON.stringify(wanted);
  const hint = computed ? compareHint(field) : undefined;
  return {
    code: "invalid-where",
    message: unfit(field, what, said, computed, reference),
    ...(hint ? { hint } : {}),
  };
}

/** For a number or a date, where a computed field may be named: the yes/no field that compares it. */
function compareHint(field: FieldIR): string | undefined {
  const { name } = field;
  const type = valueTypeOf(field);
  const test =
    type === "number"
      ? `${name} > 100`
      : type === "date"
        ? `${name} < TODAY()`
        : type === "datetime"
          ? `${name} < NOW()`
          : undefined;
  return test
    ? `To compare it, add a computed yes/no field, like large: { type: bool, formula: ${test} }, and write { large: true } here.`
    : undefined;
}

/** What a condition on this field takes, and what was written instead (`said`). */
function unfit(
  field: FieldIR,
  what: string,
  said: string,
  computed: boolean,
  reference: boolean,
): string {
  const { type } = field;
  const at = `"${field.name}" in ${what}`;
  if (type.kind === "relation" && reference && !type.many)
    return type.model === "User"
      ? `${at} is a reference: it is none (empty), any (set), ME() (the person signed in) or not ME(). It says ${said}.`
      : `${at} is a reference to ${type.model}, not to User: it is none (empty) or any (set); ME() names nobody there. It says ${said}.`;
  const takes = "a condition compares a choice field or a yes/no field";
  if (type.kind === "relation")
    return `${at} is a ${type.many ? "list of records" : "reference"}: ${takes}.`;
  if (field.formula && !computed) return `${at} is a computed field, not stored: ${takes}.`;
  if (type.kind === "choice")
    return `${at} is a choice field: it is one of its values (${type.values.join(", ")}) or a list of them, not ${said}.`;
  if (type.name === "bool") return `${at} is a yes/no field: it is true or false, not ${said}.`;
  if (field.formula && (type.name === "string" || type.name === "text"))
    return `${at} is a computed text: it is one text or a list of them, not ${said}.`;
  return `${at} is ${article(type.name)} field: ${takes}.`;
}

/** A value as the file has it, for a message. */
function written(node: ParsedNode | null): string {
  if (node === null || (isScalar(node) && node.value === null)) return "empty";
  if (isScalar(node)) return JSON.stringify(node.value);
  if (isSeq(node))
    return node.items.length ? "a list of something other than texts" : "an empty list";
  return "a mapping";
}

function wantedOf(node: ParsedNode | null): string | boolean | string[] | undefined {
  if (isScalar(node) && (typeof node.value === "string" || typeof node.value === "boolean"))
    return node.value;
  if (isSeq(node)) {
    const items = node.items.map((i) => (isScalar(i) ? i.value : undefined));
    if (items.length && items.every((i) => typeof i === "string")) return items as string[];
  }
  return undefined;
}

/**
 * An operation's `where` arguments as a condition: "true"/"false" become yes/no, and a list of
 * choice values is written as the choices are, `investigating | identified`.
 */
export function conditionArgs(where: Record<string, string | boolean | string[]>): Condition {
  return Object.fromEntries(
    Object.entries(where).map(([k, v]) => {
      if (typeof v !== "string") return [k, v];
      if (v === "true" || v === "false") return [k, v === "true"];
      const list = v.split("|").map((x) => x.trim());
      return [k, list.length > 1 ? list : v];
    }),
  );
}

/** The values a changed choice field no longer has, among those a condition wants. */
export function lostValues(wanted: Condition[string], choices: string[]): string[] {
  if (typeof wanted === "boolean") return [];
  return (Array.isArray(wanted) ? wanted : [wanted]).filter((v) => !choices.includes(v));
}

/** What a condition wants of a choice field, as a list. */
export const wantedValues = (wanted: Condition[string] | undefined): string[] =>
  Array.isArray(wanted) ? wanted : typeof wanted === "string" ? [wanted] : [];

/**
 * The values of `values` a condition did not fit and would fit by following a renamed value: the
 * records of the value it names and theirs hold the same one afterwards.
 */
export function foldedWith(
  wanted: Condition[string],
  renamed: Record<string, string> = {},
  values: string[],
): string[] {
  const named = wantedValues(wanted);
  return values.filter(
    (v) => !named.includes(v) && named.some((w) => renamed[w] && renamed[w] === (renamed[v] ?? v)),
  );
}

/**
 * Follows a choice field's renamed values in a condition stored at `path` (its "where" and the
 * field), and returns what it wants now. A value whose records were left empty ("" in `renamed`)
 * cannot be followed: it stays, for the caller to refuse as lost.
 */
export function followRenamed(
  editor: YamlEditor,
  path: string[],
  wanted: Condition[string],
  renamed: Record<string, string> = {},
): Condition[string] {
  if (typeof wanted === "boolean") return wanted;
  const before = Array.isArray(wanted) ? wanted : [wanted];
  const after = [...new Set(before.map((v) => renamed[v] || v))];
  if (after.join("\n") === before.join("\n")) return wanted;
  const next = Array.isArray(wanted) ? after : (after[0] as string);
  editor.set(path, next);
  return next;
}

/** "status is published", "status is investigating or identified", "pinned is true", "assignee is not you". */
export function conditionText(where: Condition): string {
  // none and any read as written ("assignee is none"); a choice may have such a value too.
  const said = (v: Condition[string]) => {
    if (Array.isArray(v)) return v.join(" or ");
    if (v === "ME()") return "you";
    if (v === "not ME()") return "not you";
    return String(v);
  };
  return Object.entries(where)
    .map(([k, v]) => `${k} is ${said(v)}`)
    .join(" and ");
}

/** The word "none", or an empty mapping, for a part that is taken away. */
export const isNone = (v: unknown) =>
  v === "none" ||
  (Array.isArray(v) && v.length === 1 && v[0] === "none") ||
  (typeof v === "object" &&
    v !== null &&
    !Array.isArray(v) &&
    (!Object.keys(v).length ||
      (Object.keys(v).length === 1 && "none" in v && !(v as Record<string, unknown>).none)));

/**
 * A model's fields, values and conditions as the app names them: the summary passes the content
 * file's labels; without it they are said by their names.
 */
export interface Said {
  condition(model: string, where: Condition): string;
  field(model: string, path: string[]): string;
  /** The same as a thing inside a sentence: "start time" for a date and time "starts at". */
  thing?(model: string, path: string[]): string;
  /** The same with the last field as its name, quoted: "session's “Starts at”". */
  name?(model: string, path: string[]): string;
  value(model: string, field: string, value: string): string;
  /** The records' plural, where the app has one of its own. */
  many?(model: string): string;
}

/** "a booking's session"; a quoted label takes no "'s": "the “Datum” of a “Bokning”". */
export const belonging = (one: string, field: string) =>
  one.startsWith("“") ? `the ${field} of ${article(one)}` : `${article(one)}'s ${field}`;

export const PLAIN_SAID: Said = {
  condition: (_, where) => conditionText(where),
  field: (_, path) => path.map((p) => humanize(p).toLowerCase()).join("'s "),
  value: (_, __, value) => humanize(value).toLowerCase(),
};
