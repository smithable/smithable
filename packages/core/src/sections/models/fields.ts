// A model's fields (../models.ts): a field read from its shorthand or its long form, with its
// bounds, its default and its rules on the record.

import { isMap, isScalar, type ParsedNode } from "yaml";
import { readCondition } from "../../condition.js";
import {
  checkKeys,
  type Entry,
  mapEntries,
  type ParseContext,
  readBoolean,
  readNumber,
  readString,
} from "../../context.js";
import { FormulaError, parseFormula } from "../../formula.js";
import {
  type FieldIR,
  type FieldType,
  type FieldValue,
  isUpload,
  type ModelIR,
  type SpecIR,
} from "../../ir.js";
import { capitalize } from "../../naming.js";
import { called, plainly } from "../../plain.js";
import {
  type FieldShorthand,
  formulaHint,
  isFormula,
  needsType,
  parseDefault,
  parseFieldShorthand,
  typeMeant,
} from "../field-type.js";
import { FIELD_NAME_PATTERN, nameRule } from "../names.js";
import { isNumberFormat, NUMBER_FORMAT_SCHEMA, supportsNumberFormat } from "../number-format.js";
import { readSemanticText, TEXT_KEYS } from "../text.js";
import { readExamples, readFormula } from "./formulas.js";
import { readUniqueScope } from "./unique.js";

/** Fields every model gets automatically. */
export const RESERVED_FIELDS = ["id", "owner", "createdAt", "updatedAt"];

const NUMERIC_TYPES = ["int", "decimal", "money"];
const TEXT_TYPES = ["string", "text"];

/** The field as written, or undefined, reported, when its name or its type cannot be read. */
export function readField(
  ctx: ParseContext,
  model: string,
  { key: name, keyNode, value }: Entry,
  /** Reads to do once the model's fields are all in (a condition names its other fields). */
  pending: ((model: ModelIR) => void)[] = [],
): FieldIR | undefined {
  const where = `field "${model}.${name}"`;
  if (!FIELD_NAME_PATTERN.test(name)) {
    ctx.error(keyNode, "invalid-name", nameRule("field", name));
    return undefined;
  }
  if (RESERVED_FIELDS.includes(name)) {
    ctx.error(
      keyNode,
      "reserved-name",
      `"${name}" is added to every model automatically, so it cannot be declared.`,
      name === "owner"
        ? `Every record already has an owner: whoever created it. To make someone else the owner, add a user field (like "lender: User") and "ownedBy: lender".`
        : undefined,
    );
    return undefined;
  }
  if (isScalar(value) && typeof value.value === "string" && value.value.trim() !== "") {
    const shorthand = parseFieldShorthand(value.value);
    if (!shorthand.ok) {
      ctx.error(
        value,
        shorthand.code,
        `${capitalize(where)}: ${shorthand.message}`,
        shorthand.hint,
      );
      return undefined;
    }
    // The model a relation names, at the type itself, for a rename to follow.
    if (shorthand.value.type.kind === "relation")
      ctx.reference("model", shorthand.value.type.model, value, typeMeant(shorthand.value.type));
    return buildField(ctx, name, shorthand.value, value, where);
  }
  if (isMap(value)) return readLongField(ctx, name, value, where, pending);
  ctx.error(value ?? keyNode, "invalid-field", needsType(capitalize(where)));
  return undefined;
}

function readLongField(
  ctx: ParseContext,
  name: string,
  node: ParsedNode,
  where: string,
  pending: ((model: ModelIR) => void)[] = [],
): FieldIR | undefined {
  const entries = mapEntries(ctx, node, where) ?? [];
  const known = checkKeys(ctx, entries, where, {
    allowed: [
      "type",
      "required",
      "unique",
      "default",
      "min",
      "max",
      "numberFormat",
      "formula",
      "examples",
      "by",
      "locked",
      "sequence",
      ...TEXT_KEYS,
    ],
    content: ["label", "help", "placeholder"],
  });
  const byKey = new Map(known.map((e) => [e.key, e]));
  const typeEntry = byKey.get("type");
  if (!typeEntry) {
    ctx.error(node, "missing-key", `${capitalize(where)} needs a "type".`);
    return undefined;
  }
  const typeText = readString(ctx, typeEntry.value, `The type of ${where}`);
  if (typeText === undefined) return undefined;
  const parsed = parseFieldShorthand(typeText);
  if (!parsed.ok) {
    ctx.error(typeEntry.value, parsed.code, `${capitalize(where)}: ${parsed.message}`, parsed.hint);
    return undefined;
  }
  if (parsed.value.type.kind === "relation")
    ctx.reference("model", parsed.value.type.model, typeEntry.value, typeMeant(parsed.value.type));
  if (parsed.value.defaultText !== undefined) {
    ctx.error(
      typeEntry.value,
      "invalid-field",
      `In the long form, write the default as a separate "default:" key.`,
    );
  }
  const shorthand: FieldShorthand = { ...parsed.value };
  const requiredEntry = byKey.get("required");
  const uniqueEntry = byKey.get("unique");
  // "required" is true or false, or a condition (record-rules.md §3), read once the fields are in.
  const requiredWhen = requiredEntry && isMap(requiredEntry.value) ? requiredEntry : undefined;
  const required =
    requiredEntry && !requiredWhen
      ? readBoolean(ctx, requiredEntry.value, `"required"`)
      : undefined;
  const unique = uniqueEntry && readUniqueScope(ctx, uniqueEntry.value, `"unique" of ${where}`);
  if (unique !== undefined) shorthand.unique = unique;

  const field = buildField(ctx, name, shorthand, typeEntry.value, where, byKey.get("default"));
  const format = byKey.get("numberFormat");
  if (format) {
    const value = isScalar(format.value) ? format.value.value : undefined;
    if (!supportsNumberFormat(field.type) || !isNumberFormat(value))
      ctx.error(format.value, "invalid-number-format", NUMBER_FORMAT_SCHEMA.description);
    else field.numberFormat = value;
  }
  if (field.type.kind === "choice") {
    // A choice with a default always has a value; without one, only "required: true" makes it required.
    field.required = field.default !== undefined || required === true;
  } else {
    if (shorthand.required && required === false) {
      ctx.error(
        requiredEntry?.value,
        "conflict",
        `${capitalize(where)}: the type says "!" (required), but "required" is false.`,
      );
    }
    field.required = shorthand.required || required === true;
  }

  for (const bound of ["min", "max"] as const) {
    const entry = byKey.get(bound);
    if (!entry) continue;
    const n = readNumber(ctx, entry.value, `"${bound}"`);
    if (n === undefined) continue;
    // Numbers are bounded in value, texts in length.
    if (
      field.type.kind !== "scalar" ||
      ![...NUMERIC_TYPES, ...TEXT_TYPES].includes(field.type.name)
    ) {
      ctx.error(
        entry.keyNode,
        "invalid-field",
        `${capitalize(where)}: "${bound}" only applies to numbers (int, decimal, money) and texts (string, text: a length).`,
        undefined,
        plainly(
          `Only a number or a text can have a ${bound === "min" ? "least" : "greatest"} value or length. Take it away from ${called(name)} first.`,
        ),
      );
      continue;
    }
    field[bound] = n;
  }
  if (field.min !== undefined && field.max !== undefined && field.min > field.max) {
    ctx.error(
      byKey.get("min")?.value,
      "invalid-field",
      `${capitalize(where)}: "min" (${field.min}) is larger than "max" (${field.max}).`,
    );
  }
  if (typeof field.default === "number") {
    if (
      (field.min !== undefined && field.default < field.min) ||
      (field.max !== undefined && field.default > field.max)
    ) {
      ctx.error(
        byKey.get("default")?.value,
        "invalid-default",
        `${capitalize(where)}: the default ${field.default} is outside min/max.`,
      );
    }
  }
  const formulaEntry = byKey.get("formula");
  if (formulaEntry) {
    const formula = readFormula(ctx, formulaEntry.value, where);
    if (formula) field.formula = formula;
    ctx.mark(`formula:${where}`, formulaEntry.value);
    for (const key of ["required", "unique", "default", "min", "max"] as const) {
      const entry = byKey.get(key);
      if (entry) {
        ctx.error(
          entry.keyNode,
          "invalid-field",
          `${capitalize(where)} is computed by its formula, so "${key}" does not apply.`,
        );
      }
    }
    if (field.required) {
      ctx.error(
        typeEntry.value,
        "invalid-field",
        `${capitalize(where)} is computed by its formula, so it cannot be required ("!").`,
      );
    }
  }
  readRules(ctx, field, byKey, where, pending, requiredWhen);
  const examplesEntry = byKey.get("examples");
  if (examplesEntry) {
    if (!formulaEntry) {
      ctx.error(
        examplesEntry.keyNode,
        "invalid-field",
        `Examples on ${where} need a formula to check.`,
      );
    } else {
      field.examples = readExamples(ctx, examplesEntry.value, where);
      ctx.mark(`examples:${where}`, examplesEntry.value);
    }
  }
  Object.assign(field, readSemanticText(ctx, known));
  return field;
}

/** The conditions of a model's fields' locks and requirements, each with where it is written. */
export function ruleConditions(ir: SpecIR, model: string) {
  return (ir.models.find((m) => m.name === model)?.fields ?? []).flatMap((f) => [
    ...(f.locked && f.locked !== true
      ? [{ field: f.name, key: "locked", rule: "locked", condition: f.locked }]
      : []),
    ...(f.requiredWhen
      ? [{ field: f.name, key: "required", rule: "required", condition: f.requiredWhen }]
      : []),
  ]);
}

/**
 * A field's rules on the record (record-rules.md §1–3): `by: app`, `locked` (true, or a
 * condition as an action's `when` writes it) and `required` as a condition. A computed field
 * has none of them: nobody fills it in. On a list, `locked` closes the records in it, by a
 * condition only (closed-lines.md).
 */
function readRules(
  ctx: ParseContext,
  field: FieldIR,
  byKey: Map<string, Entry>,
  where: string,
  pending: ((model: ModelIR) => void)[],
  requiredWhen: Entry | undefined,
): void {
  const by = byKey.get("by");
  const locked = byKey.get("locked");
  const sequence = byKey.get("sequence");
  for (const entry of [by, locked, requiredWhen, sequence]) {
    if (entry && field.formula) {
      ctx.error(
        entry.keyNode,
        "invalid-field",
        `${capitalize(where)} is computed by its formula, so "${entry.key}" does not apply.`,
      );
      return;
    }
  }
  if (by) {
    const who = readString(ctx, by.value, `"by" of ${where}`);
    if (who === "app") {
      field.byApp = true;
      ctx.mark(`by:${where}`, by.keyNode);
    } else if (who === "person") field.byPerson = true;
    else
      ctx.error(
        by.value,
        "invalid-value",
        `"by" of ${where} is "app" (the app fills it, and the form never shows it) or "person" (the one who adds the record picks it).`,
      );
  }
  if (sequence && readBoolean(ctx, sequence.value, `"sequence" of ${where}`)) {
    if (
      field.type.kind !== "scalar" ||
      field.type.name !== "int" ||
      !field.required ||
      field.default !== undefined ||
      field.defaultFormula
    )
      ctx.error(
        sequence.keyNode,
        "invalid-field",
        `${capitalize(where)} counts up only as a required whole number with no default: its type is "int!".`,
      );
    else {
      field.sequence = true;
      field.byApp = true;
    }
  }
  if (locked && !isMap(locked.value)) {
    if (readBoolean(ctx, locked.value, `"locked" of ${where}`)) {
      // A list closed from the start could never be filled (closed-lines.md §4).
      if (field.type.kind === "relation" && field.type.many)
        ctx.error(
          locked.value,
          "invalid-value",
          `${capitalize(where)} would be closed from the start, so nothing could be added to it: write the condition it is closed in, e.g. locked: { status: sent }.`,
        );
      else field.locked = true;
    }
  } else if (locked)
    pending.push((model) => {
      const condition = readCondition(ctx, locked.value, `"locked" of ${where}`, model, true);
      if (condition) field.locked = condition;
    });
  if (requiredWhen && field.required)
    ctx.error(
      requiredWhen.keyNode,
      "conflict",
      `${capitalize(where)} is always required (its type says "!", or a choice has a default), so a condition on "required" adds nothing.`,
    );
  else if (requiredWhen)
    pending.push((model) => {
      const condition = readCondition(
        ctx,
        requiredWhen.value,
        `"required" of ${where}`,
        model,
        true,
      );
      if (condition) field.requiredWhen = condition;
    });
}

/**
 * A default that reads like an expression (an operator between names, e.g. quantity * unitPrice)
 * was meant as a computed field: say how one is written.
 */
function computedHint(where: string, type: FieldType, raw: FieldValue): string | undefined {
  const names = /"(\w+)\.(\w+)"/.exec(where);
  if (!names || type.kind !== "scalar" || typeof raw !== "string") return undefined;
  if (!/[A-Za-z]\w*\s*[-+*/]\s*\S|\S\s*[-+*/]\s*[A-Za-z]/.test(raw)) return undefined;
  return `A computed field is written with a formula: \`addField ${names[1]} ${names[2]} ${type.name} --formula "${raw}"\`.`;
}

/**
 * Builds a field from its shorthand, converting the default from shorthand text or a long-form
 * value. A default that is refused stays as its text, so nothing says that the field has none.
 */
function buildField(
  ctx: ParseContext,
  name: string,
  shorthand: FieldShorthand,
  at: ParsedNode | null,
  where: string,
  defaultEntry?: Entry,
): FieldIR {
  const field: FieldIR = {
    name,
    type: shorthand.type,
    required: shorthand.required,
    unique: shorthand.unique,
  };
  let raw: FieldValue | undefined = shorthand.defaultText;
  let rawAt: ParsedNode | null = at;
  // A picture or a document is a stored file: nothing to compare or default to.
  if (field.type.kind === "scalar" && isUpload(field)) {
    if (field.unique || raw !== undefined || defaultEntry) {
      ctx.error(
        at,
        "invalid-field",
        `${capitalize(where)}: ${field.type.name} cannot be unique or have a default.`,
      );
      field.unique = false;
      return field;
    }
  }
  if (field.unique && field.type.kind === "relation" && field.type.many) {
    ctx.error(at, "invalid-field", `${capitalize(where)}: a list of records cannot be unique.`);
    field.unique = false;
  }
  if (defaultEntry) {
    rawAt = defaultEntry.value;
    const v = isScalar(defaultEntry.value) ? defaultEntry.value.value : undefined;
    if (typeof v !== "string" && typeof v !== "number" && typeof v !== "boolean") {
      ctx.error(
        defaultEntry.value,
        "invalid-default",
        `The default of ${where} must be a single value.`,
      );
      field.default = "";
      return field;
    }
    raw = v;
  }
  if (shorthand.type.kind === "choice") {
    if (raw === "none") return field;
    raw ??= shorthand.type.values[0];
  }
  if (raw === undefined) return field;
  // ME(): who makes the record, for a field that refers to a person (record-rules.md §1).
  if (typeof raw === "string" && raw.replace(/\s/g, "") === "ME()") {
    if (field.type.kind === "relation" && field.type.model === "User" && !field.type.many) {
      field.defaultMe = true;
      return field;
    }
    ctx.error(
      rawAt,
      "invalid-default",
      `The default of ${where} is ME(), a person: the field must refer to User.`,
    );
    field.default = raw;
    return field;
  }
  if (isFormula(raw)) {
    try {
      field.defaultFormula = parseFormula(raw);
      ctx.mark(`default:${where}`, rawAt);
    } catch (error) {
      if (!(error instanceof FormulaError)) throw error;
      ctx.error(
        rawAt,
        "invalid-formula",
        `The default of ${where}: ${error.message}`,
        formulaHint(field, error.hint),
      );
      field.default = raw;
    }
    return field;
  }
  const converted = parseDefault(shorthand.type, raw);
  if (!converted.ok) {
    ctx.error(
      rawAt,
      converted.code,
      `${capitalize(where)}: ${converted.message}`,
      computedHint(where, shorthand.type, raw) ?? converted.hint,
      converted.plain ? plainly(converted.plain) : undefined,
    );
  }
  field.default = converted.ok ? converted.value : String(raw);
  return field;
}
