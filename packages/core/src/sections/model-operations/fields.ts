// The operations on a model and its fields (../model-operations.ts): adding a model or a field,
// changing, renaming or removing a field, and renaming a model; with the field as they take it.

import { defaultColumns } from "../../columns.js";
import { LANGUAGES } from "../../content.js";
import {
  type FieldIR,
  type FieldValue,
  isLongText,
  isUpload,
  type ModelIR,
  type NumberFormat,
  storageOf,
  typeKey,
  USER_MODEL,
} from "../../ir.js";
import { article } from "../../naming.js";
import { type Editors, type Operation, OperationError, refTo } from "../../operation.js";
import { orderOf } from "../../order-lines.js";
import { pageModel } from "../../patterns.js";
import { plainMissingIn, plainNoChoice, taken, takenIn } from "../../plain.js";
import { convertValue } from "../../values.js";
import { needsType, parseFieldShorthand } from "../field-type.js";
import { isOwnColumn, MODEL_NAME_PATTERN, nameRule } from "../names.js";
import { NUMBER_FORMAT_SCHEMA, supportsNumberFormat } from "../number-format.js";
import { renameInCalculator } from "./formulas.js";
import {
  checkFieldName,
  checkType,
  field,
  fieldPath,
  isCalculator,
  model,
  name,
} from "./shared.js";

/** A field as an operation is given it: the shorthand, or the long form of a computed field. */
/** A field as the operations take it: the shorthand, or the long form for what it cannot say (a
 *  computed field's formula, a number's or a text's bounds; the default then as its own key). */
export type FieldArg =
  | string
  | {
      type: string;
      formula?: string;
      min?: number;
      max?: number;
      default?: FieldValue;
      numberFormat?: NumberFormat;
      /** Its rules on the record (record-rules.md), as the long form writes them. */
      by?: "app";
      locked?: true | Record<string, string | boolean | string[]>;
      required?: boolean | Record<string, string | boolean | string[]>;
    };

/** The bounds and the default of a field's long form, for the operations that take them. */
export const FIELD_BOUNDS = {
  min: {
    type: "number",
    description: "The least value (int, decimal, money) or the shortest length (string, text).",
  },
  max: {
    type: "number",
    description: "The greatest value (int, decimal, money) or the longest length (string, text).",
  },
  default: {
    type: ["string", "number", "boolean"],
    description: 'With "min" or "max": the default, as its own value (never "=" in "type").',
  },
};

/** The JSON Schema of a FieldArg, for addModel's and addCalculatorPage's fields. */
export const FIELD_ARG = {
  anyOf: [
    { type: "string" },
    {
      type: "object",
      required: ["type"],
      additionalProperties: false,
      properties: {
        type: { type: "string" },
        formula: { type: "string", minLength: 1 },
        ...FIELD_BOUNDS,
        numberFormat: NUMBER_FORMAT_SCHEMA,
        by: { enum: ["app"] },
        locked: { anyOf: [{ const: true }, { type: "object" }] },
        required: { anyOf: [{ type: "boolean" }, { type: "object" }] },
      },
    },
  ],
  description:
    'Field shorthand, e.g. "string!", or the long form for a computed field, e.g. { "type": "money", "formula": "quantity * unitPrice" }, for a number within bounds, e.g. { "type": "int!", "min": 1, "max": 5, "default": 3 }, for numeric display, e.g. { "type": "int", "numberFormat": "plain" } for a year, or with its rules on the record, e.g. { "type": "User", "by": "app", "default": "ME()" }, { "type": "int!", "locked": { "status": "closed" } }, { "type": "User", "required": { "status": "inProgress" } }.',
};

/** Checks a field given to an operation; a computed one's formula is checked with the spec. */
export function checkFieldArg(name: string, value: FieldArg): void {
  checkFieldName(name);
  const type = typeof value === "string" ? value : value.type;
  if (type.trim() === "")
    throw new OperationError(
      `${needsType(`Field "${name}"`)} On the command line: ${name}=string.`,
    );
  checkType(type);
  if (typeof value === "string") return;
  const ruled =
    value.by !== undefined || value.locked !== undefined || value.required !== undefined;
  if (
    value.formula === undefined &&
    value.min === undefined &&
    value.max === undefined &&
    value.numberFormat === undefined &&
    !ruled
  )
    throw new OperationError(
      `Field "${name}": the long form is for a formula, bounds (min, max), numberFormat or rules (by, locked, required); otherwise write the shorthand, like "int! = 3".`,
    );
  if (value.formula !== undefined && (value.min !== undefined || value.max !== undefined))
    throw new OperationError(
      `Field "${name}": a computed field has no bounds; leave out "min" and "max".`,
    );
}

/** The base type of a field, ignoring "!", "unique" and defaults: changing it can lose data. */
function baseType(type: string): string {
  const parsed = parseFieldShorthand(type);
  return parsed.ok ? typeKey(parsed.value.type) : type;
}

export const addModel: Operation<{ model: string; fields: Record<string, FieldArg> }> = {
  name: "addModel",
  sets: ["smithable.yml:models.*"],
  summary: "Add a model with its fields.",
  schema: {
    type: "object",
    required: ["model", "fields"],
    additionalProperties: false,
    properties: {
      model: { ...name, description: "PascalCase name, e.g. Invoice." },
      fields: { type: "object", minProperties: 1, additionalProperties: FIELD_ARG },
    },
  },
  positional: ["model", "...fields"],
  describe: ({ model, fields }) => `Add model ${model} with ${Object.keys(fields).join(", ")}`,
  destructive: () => false,
  apply({ spec }, { model: name, fields }, ir) {
    if (!MODEL_NAME_PATTERN.test(name)) {
      throw new OperationError(nameRule("model", name));
    }
    if (ir.models.some((m) => m.name === name)) throw taken("model", name);
    for (const [f, value] of Object.entries(fields)) checkFieldArg(f, value);
    spec.add(["models"], name, { fields });
    return [];
  },
};

/** The shorthand of a list of related records ("InvoiceLine[]"). */
const isMany = (type: string) => /\[\]\s*$/.test(type);

export const addField: Operation<{
  model: string;
  field: string;
  type: string;
  formula?: string;
  min?: number;
  max?: number;
  default?: FieldValue;
  list?: boolean;
}> = {
  name: "addField",
  sets: [
    "smithable.yml:models.*.fields.*",
    "smithable.yml:models.*.fields.*.type",
    "smithable.yml:models.*.fields.*.formula",
  ],
  summary:
    "Add a NEW field to a model. To rename an existing field while keeping its data, use renameField instead.",
  schema: {
    type: "object",
    required: ["model", "field", "type"],
    additionalProperties: false,
    properties: {
      model: refTo({ ref: "model", label: "Kind of record" }, name),
      field: { ...name, description: "camelCase name, e.g. phone." },
      type: { ...name, description: 'Field shorthand, e.g. "phone", "string!", "draft | sent".' },
      formula: {
        ...name,
        description:
          'A computed field: worked out from the record\'s other fields, never entered, e.g. "quantity * unitPrice" (the type is then its kind only, e.g. "money").',
      },
      ...FIELD_BOUNDS,
      list: {
        type: "boolean",
        description: "Also show it as a column of its list page's table, in the same change.",
      },
    },
  },
  positional: ["model", "field", "...type"],
  describe: ({ model, field, type, formula, min, max, list }) =>
    `Add field ${field} (${type}${formula ? ` = ${formula}` : ""}${min !== undefined || max !== undefined ? `, ${min ?? "…"} to ${max ?? "…"}` : ""}) to ${model}${list && !isMany(type) ? ", shown in its list" : ""}`,
  destructive: () => false,
  apply({ spec, ux }, { model: m, field: f, type, formula, min, max, default: given, list }, ir) {
    // The long form when the shorthand cannot say it; the default then as its own key.
    const long = formula !== undefined || min !== undefined || max !== undefined;
    const value: FieldArg = long
      ? {
          type,
          ...(formula !== undefined ? { formula } : {}),
          ...(min !== undefined ? { min } : {}),
          ...(max !== undefined ? { max } : {}),
          ...(given !== undefined ? { default: given } : {}),
        }
      : type;
    checkFieldArg(f, value);
    if (model(ir, m).fields.some((x) => x.name === f)) throw takenIn(m, "field", f);
    spec.add(fieldPath(m, f, ir).slice(0, -1), f, value);
    // A list of related records is never a column (the record's page shows them), so "list" is
    // ignored for one rather than refused: a draft asks for every field in its list.
    if (!list || isMany(type)) return [];
    // Shown in its list (the model's first list page), in the same change: added to the columns
    // the page names, or, where the app picks them and would not pick it, to the ones it picks.
    const page = ir.pages.find((p) => p.pattern.kind === "crud" && pageModel(p) === m);
    if (!page) throw new OperationError(`${m} has no list page to show it in.`);
    const path = ["pages", page.id, "table", "columns"];
    const named = ux.get(path);
    if (Array.isArray(named)) ux.put(path, [...named.map(String), f], { prune: 0 });
    else {
      const parsed = parseFieldShorthand(type);
      const before = model(ir, m);
      const lines = orderOf(ir, m)?.lines;
      const fields = [...before.fields, ...(parsed.ok ? [{ name: f, ...parsed.value }] : [])];
      const added = parsed.ok ? defaultColumns({ ...before, fields }, lines) : [];
      if (!added.includes(f)) ux.put(path, [...defaultColumns(before, lines), f], { prune: 0 });
    }
    return [];
  },
};

/** What the sample records without a value get, as a sample file writes it; refused where it does not fit. */
function sampleValue(on: ModelIR, f: string, type: string, text: string) {
  const parsed = parseFieldShorthand(type);
  // A type that does not parse is refused with the spec.
  if (!parsed.ok) return text;
  const as = { name: f, ...parsed.value } as FieldIR;
  if (
    isUpload(as) ||
    (as.type.kind === "relation" && (as.type.many || as.type.model === USER_MODEL))
  )
    throw new OperationError(
      `${on.name}.${f} is ${article(typeKey(as.type))}, which cannot be given to every sample record at once.`,
    );
  const value = text.trim();
  if (!value) throw new OperationError("Say what the sample records get: --samples <value>.");
  // Another record, by its title or its number: the host has the samples to look in.
  if (as.type.kind === "relation") return /^[1-9]\d*$/.test(value) ? Number(value) : value;
  const fits = convertValue(on, as, value);
  if ("expected" in fits)
    throw new OperationError(
      `The sample records cannot get "${value}" in ${on.name}.${f}: it takes ${fits.expected}.`,
    );
  if (as.type.kind === "scalar" && ["int", "decimal", "money"].includes(as.type.name))
    return Number.isNaN(Number(value)) ? value : Number(value);
  return typeof fits.value === "boolean" ? fits.value : value;
}

const changeField: Operation<{
  model: string;
  field: string;
  type: string;
  renames?: string[];
  samples?: string;
}> = {
  name: "changeField",
  sets: ["smithable.yml:models.*.fields.*", "smithable.yml:models.*.fields.*.type"],
  summary:
    "Change an EXISTING field's type, choice values, required flag, uniqueness or default using its full shorthand. Preserve the other flags and choices. For only the initial value of new records, setFieldDefault is also available; it does not change the choices or existing records.",
  schema: {
    type: "object",
    required: ["model", "field", "type"],
    additionalProperties: false,
    properties: {
      model: refTo({ ref: "model", label: "Kind of record" }, name),
      field: refTo({ ref: "field", model: "model", label: "Field" }, name),
      type: { ...name, description: 'Field shorthand, e.g. "email! unique".' },
      renames: {
        type: "array",
        items: { type: "string" },
        description:
          'For a choice field: what records holding a value that goes get instead, as "old=new" (e.g. doing=inProgress); "old=" leaves them empty.',
      },
      samples: {
        type: "string",
        description:
          "For a field made required: what the sample records (samples/<Model>.yml) without a value get.",
      },
    },
  },
  positional: ["model", "field", "...type"],
  describe: ({ model, field, type, renames = [], samples }) =>
    `Change ${model}.${field} to ${type}${renames.length ? `, records with ${renames.map((r) => r.replace("=", " becoming ").replace(/ becoming $/, " left empty")).join(", ")}` : ""}${samples ? `, samples without a value getting ${samples}` : ""}`,
  destructive: ({ model: m, field: f, type }, ir) => {
    // A document and a sound are stored alike: neither change loses one.
    const stored = (key: string) => (key === "sound" ? "file" : key);
    return stored(typeKey(field(ir, m, f).type)) !== stored(baseType(type));
  },
  apply({ spec }, { model: m, field: f, type, renames = [], samples }, ir) {
    checkType(type);
    const before = field(ir, m, f);
    const parsed = parseFieldShorthand(type);
    // A field unique together with others (docs/design/uniqueness.md) stays one stored value.
    const rule = ir.models.find((x) => x.name === m)?.unique?.find((u) => u.fields.includes(f));
    if (rule && parsed.ok) {
      const t = parsed.value.type;
      const why = parsed.value.unique
        ? "unique by itself"
        : t.kind === "relation" && t.many
          ? "a list of records"
          : t.kind === "scalar" && isUpload(parsed.value)
            ? `a ${t.name}`
            : undefined;
      if (why)
        throw new OperationError(
          `${m}.${f} is unique together with ${rule.fields.filter((x) => x !== f).join(" and ")}, so it cannot become ${why}; remove that rule first (setUnique --remove).`,
        );
    }
    // The field that names the model's records (namedBy) stays a text.
    if (ir.models.find((x) => x.name === m)?.namedBy === f && parsed.ok) {
      const t = parsed.value.type;
      if (!(t.kind === "scalar" && ["string", "text", "markdown"].includes(t.name)))
        throw new OperationError(
          `${m}.${f} names ${article(m.toLowerCase())} (namedBy), so it stays a string, text or markdown field; name another field first (setNamedBy).`,
        );
    }
    const choices =
      parsed.ok && parsed.value.type.kind === "choice" ? parsed.value.type.values : [];
    // A choice value that goes: what the records holding it get instead.
    const renamed: Record<string, string> = {};
    const path = fieldPath(m, f, ir);
    const current = spec.get(path);
    const long =
      typeof current === "object" && current !== null
        ? (current as { default?: unknown; required?: unknown })
        : undefined;
    // A field that must have a value (required, or with a default) cannot be left empty. The long form
    // keeps its own keys; a choice starts at its first value unless they say "default: none".
    const start = (parsed.ok ? parsed.value.defaultText : undefined) ?? long?.default;
    const mustHave =
      long?.required === true ||
      (parsed.ok &&
        (parsed.value.type.kind === "choice"
          ? start !== "none"
          : parsed.value.required || (start !== undefined && start !== "none")));
    for (const pair of renames) {
      if (!pair.includes("="))
        throw new OperationError(
          `"${pair}" says no new value: write it as old=new, e.g. ${pair}=${choices[0] ?? "…"}, or ${pair}= to leave the records empty.`,
        );
      const [from = "", to = ""] = pair.split("=").map((s) => s.trim());
      const old = before.type.kind === "choice" ? before.type.values : [];
      if (choices.includes(from))
        throw new OperationError(
          `"${from}" stays one of ${m}.${f}'s values, so its records keep it; name only values that go.`,
        );
      if (!old.includes(from))
        throw new OperationError(
          `${m}.${f} has no value "${from}" to replace. Values: ${old.join(", ")}.`,
          { plain: plainMissingIn(f, "choice", from, old) },
        );
      if (!to && mustHave)
        throw new OperationError(
          `${m}.${f} must have a value, so records holding "${from}" cannot be left empty: name one of ${choices.join(", ")}.`,
        );
      if (to && !choices.includes(to))
        throw new OperationError(`"${to}" is not one of the new values: ${choices.join(", ")}.`, {
          plain: plainNoChoice(to, choices),
        });
      renamed[from] = to;
    }
    if (samples !== undefined && isCalculator(ir, m))
      throw new OperationError(`${m} is a calculator page, which has no sample records.`);
    const forSamples =
      samples === undefined ? undefined : sampleValue(model(ir, m), f, type, samples);
    if (long) {
      // Long form: replace only the type and keep description, bounds and the rest.
      if (parsed.ok && parsed.value.defaultText !== undefined) {
        throw new OperationError(
          `${m}.${f} uses the long form; set its default with the "default:" key instead of "=".`,
        );
      }
      spec.set([...path, "type"], type);
      if (
        before.numberFormat !== undefined &&
        parsed.ok &&
        !supportsNumberFormat(parsed.value.type)
      )
        spec.remove([...path, "numberFormat"]);
      // Its default follows a renamed value.
      const byDefault = renamed[String(long.default)];
      if (byDefault) spec.set([...path, "default"], byDefault);
    } else {
      spec.set(path, type);
    }
    return [
      {
        kind: "change-field",
        model: m,
        field: f,
        choices,
        ...(Object.keys(renamed).length ? { renamed } : {}),
        ...(forSamples !== undefined ? { samples: forSamples } : {}),
        picture:
          parsed.ok &&
          parsed.value.type.kind === "scalar" &&
          (parsed.value.type.name === "picture" || parsed.value.type.name === "pictures"),
        ...(parsed.ok && isLongText(parsed.value) ? { longText: true as const } : {}),
      },
    ];
  },
};

export const renameField: Operation<{ model: string; from: string; to: string }> = {
  name: "renameField",
  summary:
    "Rename an EXISTING field from its old name to a new name, keeping its data and references. Do not add a second field for a rename.",
  schema: {
    type: "object",
    required: ["model", "from", "to"],
    additionalProperties: false,
    properties: {
      model: refTo({ ref: "model", label: "Kind of record" }, name),
      from: refTo({ ref: "field", model: "model", label: "Field" }, name),
      to: name,
    },
  },
  positional: ["model", "from", "to"],
  describe: ({ model, from, to }) => `Rename ${model}.${from} to ${to}`,
  destructive: () => false,
  apply(editors, { model: m, from, to }, ir) {
    const { spec, auth } = editors;
    field(ir, m, from);
    checkFieldName(to);
    if (model(ir, m).fields.some((x) => x.name === to)) throw takenIn(m, "field", to);
    spec.renameKey(fieldPath(m, from, ir), to);
    if (isCalculator(ir, m)) {
      // A calculator's formulas and examples name its fields, and its texts.
      renameInCalculator(spec, ir, m, from, to);
      for (const [texts, at] of calculatorTexts(editors, m, from)) texts.renameKey(at, to);
      return [];
    }
    const renamed = { kind: "rename-field", model: m, from, to } as const;
    // A value named as a column of the app's own (refused now, names.ts) shares it: the name goes,
    // the column stays, or every record would lose its owner, or come back out of the trash. A
    // reference has a column of its own (deleted_with_id), which goes with its name.
    const storage = storageOf(field(ir, m, from));
    const signIn = auth !== undefined && auth.get(["signIn"]) !== "none";
    if (storage === "value" && isOwnColumn(from, model(ir, m), signIn))
      return [
        { ...renamed, storage: "none" },
        { note: `${from} stays the app's own, so ${to} starts empty` },
      ];
    return [{ ...renamed, storage }];
  },
};

export const renameModel: Operation<{ from: string; to: string }> = {
  name: "renameModel",
  summary:
    "Rename a kind of record, keeping its records. Every field, page, action, rule and grant that names it follows.",
  schema: {
    type: "object",
    required: ["from", "to"],
    additionalProperties: false,
    properties: {
      from: refTo({ ref: "model", label: "Kind of record" }, name),
      to: { ...name, description: "The new name, like Customer." },
    },
  },
  positional: ["from", "to"],
  describe: ({ from, to }) => `Rename ${from} to ${to}`,
  destructive: () => false,
  apply(_editors, { from, to }, ir) {
    if (isCalculator(ir, from))
      throw new OperationError(`${from} is a calculator page, not a kind of record.`);
    model(ir, from);
    if (!MODEL_NAME_PATTERN.test(to)) throw new OperationError(nameRule("model", to));
    if (to === from) throw new OperationError(`${from} is already called that.`);
    if (ir.models.some((m) => m.name === to) || isCalculator(ir, to))
      throw taken("model", to, `There is a kind of record named "${to}" already.`);
    // The key and every place the spec names the model are rewritten by applyOperation from the
    // effect, and the companions follow it (companion.ts).
    return [{ kind: "rename-model", from, to }];
  },
};

/** Where the content file and each language's have texts of a calculator page's field. */
function calculatorTexts({ content, translations }: Editors, page: string, f: string) {
  const at = ["pages", page, "fields", f];
  return [content, ...LANGUAGES.map((l) => translations.get(l))].flatMap((texts) =>
    texts?.has(at) ? [[texts, at] as const] : [],
  );
}

export const removeField: Operation<{ model: string; field: string }> = {
  name: "removeField",
  sets: ["smithable.yml:models.*.fields.*"],
  summary: "Remove a field and its data.",
  schema: {
    type: "object",
    required: ["model", "field"],
    additionalProperties: false,
    properties: {
      model: refTo({ ref: "model", label: "Kind of record" }, name),
      field: refTo({ ref: "field", model: "model", label: "Field" }, name),
    },
  },
  positional: ["model", "field"],
  describe: ({ model, field }) => `Remove field ${field} from ${model}`,
  destructive: ({ model: m, field: f }, ir) =>
    !isCalculator(ir, m) && storageOf(field(ir, m, f)) !== "none",
  apply(editors: Editors, { model: m, field: f }, ir) {
    field(ir, m, f);
    if (model(ir, m).fields.length === 1)
      throw new OperationError(`${f} is the only field of ${m}; a model needs at least one.`);
    editors.spec.remove(fieldPath(m, f, ir));
    if (isCalculator(ir, m)) {
      for (const [texts, at] of calculatorTexts(editors, m, f)) texts.removeAndPrune(at, 0);
      return [];
    }
    return [{ kind: "remove-field", model: m, field: f, storage: storageOf(field(ir, m, f)) }];
  },
};

export { changeField };
