import type { At, ParseContext } from "../context.js";
import {
  checkFormula,
  type Expr,
  FormulaError,
  fitsType,
  parseFormula,
  valueTypeOf,
} from "../formula.js";
import {
  type FieldIR,
  type FieldType,
  type FieldValue,
  type ModelIR,
  SCALAR_TYPES,
  type ScalarType,
} from "../ir.js";
import { plainly, plainNoChoice } from "../plain.js";
import { didYouMean } from "../suggest.js";
import { FIELD_NAME_PATTERN, nameRule } from "./names.js";

export type Result<T> =
  | { ok: true; value: T }
  | { ok: false; code: string; message: string; hint?: string; plain?: string };

export interface FieldShorthand {
  type: FieldType;
  required: boolean;
  unique: boolean | "owner" | "app";
  /** Raw text after "=", not yet converted to the field's type. */
  defaultText?: string;
}

const MODIFIERS = ["unique"] as const;

/**
 * Parses the field shorthand, e.g. `string!`, `email unique`, `int! = 60` or `draft | sent | paid`.
 * The whole grammar is: `<type>[!] [unique] [= <default>]`, or choices separated by `|`.
 */
export function parseFieldShorthand(text: string): Result<FieldShorthand> {
  const source = text.trim();
  if (source.includes("|")) return parseChoice(source);

  const eq = source.indexOf("=");
  const head = (eq === -1 ? source : source.slice(0, eq)).trim();
  const defaultText = eq === -1 ? undefined : source.slice(eq + 1).trim();
  const [typeToken = "", ...modifiers] = head.split(/\s+/);

  const required = typeToken.endsWith("!");
  const typeName = required ? typeToken.slice(0, -1) : typeToken;
  const type = parseTypeName(typeName);
  if (!type.ok) return type;
  if (type.value.kind === "relation" && type.value.many) {
    const extra = required
      ? `"!"`
      : modifiers.length
        ? `"${modifiers.join(" ")}"`
        : eq !== -1
          ? "a default"
          : "";
    if (extra) {
      return fail(
        "invalid-field",
        `A list of related records (${typeName}) cannot have ${extra}: it is always the records that refer to this one.`,
      );
    }
  }

  let unique = false;
  for (const modifier of modifiers) {
    if (modifier === "unique") {
      unique = true;
    } else if (modifier === "required") {
      return fail("invalid-field", `Write "required" as "!" after the type, like "${typeName}!".`);
    } else {
      return fail(
        "invalid-field",
        `Unknown word "${modifier}" in a field definition.`,
        didYouMean(modifier, MODIFIERS) ??
          `After the type, only "unique" and "= <default>" may follow.`,
      );
    }
  }
  if (defaultText === "") return fail("invalid-default", `A default is missing after "=".`);
  return {
    ok: true,
    value: {
      type: type.value,
      required,
      unique,
      ...(defaultText === undefined ? {} : { defaultText }),
    },
  };
}

function parseChoice(source: string): Result<FieldShorthand> {
  if (source.includes("=")) {
    return fail(
      "invalid-choice",
      `A choice field's default is its first value, so "=" is not used here.`,
      `Put the default first, or use the long form with "default:".`,
    );
  }
  const values = source.split("|").map((v) => v.trim());
  const seen = new Set<string>();
  for (const value of values) {
    if (!FIELD_NAME_PATTERN.test(value)) {
      return fail(
        "invalid-choice",
        value === "" ? `A choice between "|" signs is empty.` : nameRule("choice", value),
        value.includes("!")
          ? `Choice fields always have a value (the first one by default), so "!" is not needed.`
          : undefined,
      );
    }
    if (seen.has(value)) return fail("invalid-choice", `Choice value "${value}" appears twice.`);
    seen.add(value);
  }
  return { ok: true, value: { type: { kind: "choice", values }, required: true, unique: false } };
}

function parseTypeName(name: string): Result<FieldType> {
  if ((SCALAR_TYPES as readonly string[]).includes(name)) {
    return { ok: true, value: { kind: "scalar", name: name as ScalarType } };
  }
  const relation = /^([A-Z][A-Za-z0-9]*)(\[\])?$/.exec(name);
  if (relation?.[1]) {
    return {
      ok: true,
      value: { kind: "relation", model: relation[1], many: relation[2] === "[]" },
    };
  }
  if (name === "") return fail("invalid-field", needsType("A field"));
  // "file[]" and "picture[]" read like lists of related records; the list types are files and pictures.
  const list = /^(file|picture)\[\]$/.exec(name);
  const meant = OTHER_NAMES.get(name);
  const available = `Available types: ${SCALAR_TYPES.join(", ")}. Choices are written like "a | b | c".`;
  return fail(
    "unknown-type",
    `Unknown field type "${name}".`,
    (list ? `Did you mean "${list[1]}s"?` : undefined) ??
      (meant ? `${meant} ${available}` : (didYouMean(name, SCALAR_TYPES) ?? available)),
  );
}

/** A field left without a type, said alike in the file and in an operation. */
export const needsType = (field: string): string =>
  `${field} needs a type, like "string" or "int!".`;

/** The types under the names other languages give them. */
const OTHER_NAMES: ReadonlyMap<string, string> = new Map([
  ["number", `Did you mean "int" (whole numbers) or "decimal"?`],
  ["integer", `Did you mean "int"?`],
  ["boolean", `Did you mean "bool"?`],
]);

/**
 * The type meant by a capitalized name that no model has, as in "String": a capital letter makes
 * it a reference to a model. Undefined when it is no type's name.
 */
export function typeMeant({ model, many }: { model: string; many: boolean }): string | undefined {
  const name = model.toLowerCase();
  if (many) return name === "file" || name === "picture" ? `Did you mean "${name}s"?` : undefined;
  if ((SCALAR_TYPES as readonly string[]).includes(name)) return `Did you mean "${name}"?`;
  return OTHER_NAMES.get(name);
}

/**
 * Whether a default or a set value is a formula: any with a bracket is, and a text that has one is
 * the formula that is only a text, in double quotes. So a mistyped formula is never taken for a text.
 */
export const isFormula = (raw: FieldValue | undefined): raw is string =>
  typeof raw === "string" && raw.includes("(");

/** The hint of a refused formula, and for a field of text how a text with a bracket is written. */
export function formulaHint(field: FieldIR, hint: string | undefined): string | undefined {
  if (field.type.kind !== "scalar" || !["string", "text"].includes(field.type.name)) return hint;
  const text = `A value with a bracket is a formula. Write a text that has one in double quotes inside the value, like '"Call back (mobile)"'.`;
  return hint ? `${hint} ${text}` : text;
}

/**
 * A value set on a field, as a default is read: a formula on `model` (one that gives the field's
 * type), else a literal of the field's type. Undefined, reported, when it is neither.
 */
export function readSetValue(
  ctx: ParseContext,
  at: At,
  where: string,
  field: FieldIR,
  raw: FieldValue,
  model: ModelIR,
  models: ModelIR[],
):
  | { field: string; formula: Expr; text: string }
  | { field: string; value: FieldValue }
  | undefined {
  const key = field.name;
  if (isFormula(raw)) {
    try {
      const formula = parseFormula(raw);
      const actual = checkFormula(formula, model, models);
      const expected = valueTypeOf(field);
      if (!fitsType(actual, expected))
        throw new FormulaError(`The formula gives a ${actual}, but ${key} is a ${expected}.`, 0);
      return { field: key, formula, text: raw };
    } catch (error) {
      if (!(error instanceof FormulaError)) throw error;
      ctx.error(
        at,
        "invalid-formula",
        `${where}, ${key}: ${error.message}`,
        formulaHint(field, error.hint),
      );
      return undefined;
    }
  }
  const converted = parseDefault(field.type, raw, "");
  if (!converted.ok) {
    const { code, message, hint, plain } = converted;
    ctx.error(at, code, `${where}, ${key}: ${message}`, hint, plain ? plainly(plain) : undefined);
    return undefined;
  }
  return { field: key, value: converted.value };
}

/**
 * Converts a default (shorthand text or a YAML value; no formula) to the field's type. `called` is what a
 * message calls the value: nothing where it is not a default but one that is set.
 */
export function parseDefault(
  type: FieldType,
  raw: FieldValue,
  called: "Default " | "" = "Default ",
): Result<FieldValue> {
  if (type.kind === "relation") return fail("invalid-default", "Relations cannot have a default.");
  if (type.kind === "choice") {
    return typeof raw === "string" && type.values.includes(raw)
      ? { ok: true, value: raw }
      : {
          ok: false,
          code: "invalid-default",
          message: `${called}"${raw}" is not one of the choices: ${type.values.join(", ")}.`,
          plain: plainNoChoice(String(raw), type.values),
        };
  }
  const text = String(raw);
  const wrong = (text: string, expected: string) =>
    fail("invalid-default", `${called}"${text}" must be ${expected}.`);
  switch (type.name) {
    case "int":
      return /^-?\d+$/.test(text)
        ? { ok: true, value: Number(text) }
        : wrong(text, "a whole number");
    case "decimal":
    case "money":
      return /^-?\d+(\.\d+)?$/.test(text)
        ? { ok: true, value: Number(text) }
        : wrong(text, "a number");
    case "bool":
      return text === "true" || text === "false"
        ? { ok: true, value: text === "true" }
        : wrong(text, "true or false");
    case "date":
      return isDate(text) ? { ok: true, value: text } : wrong(text, "a date like 2026-09-01");
    case "datetime":
      return isDateTime(text)
        ? { ok: true, value: text }
        : wrong(text, "a date and time like 2026-09-01T09:30");
    default:
      return { ok: true, value: unquote(text) };
  }
}

/**
 * What a formula example's value for a field should have been ("a whole number"), or undefined
 * when it fits. Stricter than a default, which is read from text: the value goes into the app's
 * test as it is written, so "10" in quotes is not a number. An empty text is a blank date, choice
 * or text, as formulas give it; a computed int is whatever number its formula gives.
 */
export function exampleKind(field: FieldIR, value: FieldValue): string | undefined {
  const unless = (fits: boolean, kind: string) => (fits ? undefined : kind);
  const text = typeof value === "string" ? value : undefined;
  if (field.type.kind === "choice")
    return unless(
      text === "" || (text !== undefined && field.type.values.includes(text)),
      `one of ${field.type.values.join(", ")}`,
    );
  switch (valueTypeOf(field)) {
    case "number":
      return field.type.kind === "scalar" && field.type.name === "int" && !field.formula
        ? unless(Number.isInteger(value), "a whole number")
        : unless(Number.isFinite(value), "a number");
    case "bool":
      return unless(typeof value === "boolean", "true or false");
    case "date":
      return unless(text === "" || isDate(text ?? ""), "a date like 2026-09-01");
    case "datetime":
      // A plain date is the start of its day, as in a formula; parts of a second are the app's own.
      return unless(
        text === "" || isDate(text ?? "") || isDateTime((text ?? "").replace(/\.\d+/, "")),
        "a date and time like 2026-09-01T09:30",
      );
    case "text":
      return unless(text !== undefined, "a text, in quotes");
    default:
      return undefined;
  }
}

/** Whether a text is a day of the calendar, as YYYY-MM-DD. */
export function isDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}

/** Whether a text is a time of such a day, with a T between them. */
export function isDateTime(text: string): boolean {
  const match = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})?$/.exec(text);
  return match?.[1] !== undefined && isDate(match[1]) && !Number.isNaN(new Date(text).getTime());
}

function unquote(text: string): string {
  return /^".*"$|^'.*'$/.test(text) ? text.slice(1, -1) : text;
}

function fail(code: string, message: string, hint?: string): Result<never> {
  return hint === undefined ? { ok: false, code, message } : { ok: false, code, message, hint };
}
