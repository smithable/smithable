// A field's value from what a person wrote, in a sample file (YAML) or a spreadsheet (CSV, where
// every value is text): money in cents, a choice by its value or label, a date as YYYY-MM-DD.
// One set of rules, so a value that seeds also imports. References and pictures are the callers'.
import type { ContentIR } from "./content.js";
import type { FieldIR, ModelIR } from "./ir.js";
import { humanize } from "./naming.js";
import { isDate, isDateTime } from "./sections/field-type.js";

/** A day and a time of it, to the minute; whether the day exists is isDateTime's question. */
const DATETIME = /^\d{4}-\d{2}-\d{2}[T ]([01]\d|2[0-3]):\d{2}$/;

/** A number from a value, or a text as people write it ("12.50", "12,50", "1 200"). */
function numberOf(value: unknown): number | undefined {
  if (typeof value === "number") return value;
  if (typeof value !== "string") return undefined;
  const text = value.trim().replace(/[\s ]/g, "");
  // A decimal comma ("12,50") when there is no point; thousands separators are not guessed.
  const normal = /^-?\d+,\d+$/.test(text) ? text.replace(",", ".") : text;
  return /^-?\d+(\.\d+)?$/.test(normal) ? Number(normal) : undefined;
}

// Yes and no in the kit's languages too: an app's export writes them in its own.
const TRUE = ["true", "yes", "1", "ja"];
const FALSE = ["false", "no", "0", "nej"];

/**
 * The value of a field's kind, or what it should have been ("an amount, like 12.50"). Null
 * stays null; a reference, a picture or a list of records is not a scalar and is refused.
 */
export function convertValue(
  model: ModelIR,
  field: FieldIR,
  value: unknown,
  content?: ContentIR,
): { value: string | number | boolean | null } | { expected: string } {
  if (value === null || value === undefined) return { value: null };
  if (field.type.kind === "relation") return { expected: "a reference" };
  if (field.type.kind === "choice") {
    const labels = content?.models?.[model.name]?.fields?.[field.name]?.values ?? {};
    const text = typeof value === "string" ? value.trim() : value;
    const choice = field.type.values.find(
      (v) => v === text || labels[v] === text || humanize(v) === text,
    );
    return choice ? { value: choice } : { expected: `one of ${field.type.values.join(", ")}` };
  }
  const n = numberOf(value);
  const text = typeof value === "string" ? value.trim() : undefined;
  switch (field.type.name) {
    case "int":
      return n !== undefined && Number.isInteger(n) ? { value: n } : { expected: "a whole number" };
    case "decimal":
      return n !== undefined ? { value: n } : { expected: "a number" };
    case "money":
      return n !== undefined
        ? { value: Math.round(n * 100) }
        : { expected: "an amount, like 12.50" };
    case "bool":
      if (typeof value === "boolean") return { value };
      if (text !== undefined && TRUE.includes(text.toLowerCase())) return { value: true };
      if (text !== undefined && FALSE.includes(text.toLowerCase())) return { value: false };
      return { expected: "true or false" };
    case "date":
      return text && isDate(text) ? { value: text } : { expected: "a date, like 2026-10-05" };
    case "datetime":
      return text && DATETIME.test(text) && isDateTime(text.replace(" ", "T"))
        ? { value: text.replace(" ", "T") }
        : { expected: "a date and time, like 2026-10-05 08:00" };
    case "picture":
    case "pictures":
      return { expected: "a picture" };
    case "file":
    case "files":
      return { expected: "a document" };
    case "sound":
      return { expected: "a sound" };
    default:
      return typeof value === "string" || typeof value === "number"
        ? { value: String(value) }
        : { expected: "a text" };
  }
}

/**
 * Longest texts by default, unless the spec gives a `max`: a line, and a longer text; shorter
 * where visitors write it (a contact form's message).
 */
export const TEXT_MAX = { string: 200, text: 10_000, markdown: 50_000, publicText: 2_000 };

/** How many characters a text field takes, by its kind and its own `min` and `max`. */
export function textLimits(field: FieldIR, visitors = false): { min: number; max: number } {
  const name = field.type.kind === "scalar" ? field.type.name : "string";
  const long = name === "text" || name === "markdown" ? TEXT_MAX[name] : undefined;
  return {
    min: field.min ?? (field.required ? 1 : 0),
    max:
      field.max ?? (long === undefined ? TEXT_MAX.string : visitors ? TEXT_MAX.publicText : long),
  };
}

/** A phone number as an app takes it. */
export const PHONE = /^\+?[0-9 ()-]{5,20}$/;
/** An email address as an app takes it: zod's own rule, as z.email reads one. */
const EMAIL =
  /^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;
/** A web address: only http and https, with a host. */
const WEB = /^https?:\/\/[^\s/?#]+([/?#]|$)/i;

/**
 * What an app's own form would say against a converted value of this field: its bounds, its length
 * or its form ("must be at most 100"). Nothing for a value it takes, and for no value.
 */
export function valueFault(
  field: FieldIR,
  value: string | number | boolean | null | undefined,
): string | undefined {
  if (value === null || value === undefined || field.type.kind !== "scalar") return undefined;
  if (typeof value === "number") {
    // An amount is kept in cents, and its bounds are written in whole units.
    const n = field.type.name === "money" ? value / 100 : value;
    if (field.min !== undefined && n < field.min) return `must be at least ${field.min}`;
    if (field.max !== undefined && n > field.max) return `must be at most ${field.max}`;
    return undefined;
  }
  if (typeof value !== "string") return undefined;
  switch (field.type.name) {
    case "email":
      return EMAIL.test(value) ? undefined : "is not an email address";
    case "url":
      return WEB.test(value) ? undefined : "is not a web address, like https://example.com";
    case "phone":
      return PHONE.test(value) ? undefined : "is not a phone number";
    case "string":
    case "text":
    case "markdown": {
      const { min, max } = textLimits(field);
      const { length } = field.required ? value.trim() : value;
      if (length < min) return `must have at least ${min} characters`;
      return length > max ? `must have at most ${max} characters` : undefined;
    }
    default:
      return undefined;
  }
}
