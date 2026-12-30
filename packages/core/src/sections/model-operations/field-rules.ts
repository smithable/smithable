// The operations on a field's rules, default and bounds (../model-operations.ts), which write the
// field's long form and back to the shorthand when they can.
import { conditionArgs, conditionText } from "../../condition.js";
import type { YamlEditor, YamlValue } from "../../edit.js";
import { isUpload } from "../../ir.js";
import { type Operation, OperationError, refTo } from "../../operation.js";
import { FIELD_NAME_PATTERN } from "../names.js";
import { DECIMAL_PLACES, NUMBER_FORMAT_SCHEMA, supportsNumberFormat } from "../number-format.js";
import { field, fieldPath, name } from "./shared.js";

/** A condition argument as setAction's --when takes one: field=value, a list as "a | b". */
const CONDITION_ARG = {
  type: "object",
  propertyNames: { pattern: FIELD_NAME_PATTERN.source },
  additionalProperties: { type: ["string", "boolean", "array"], items: { type: "string" } },
};

export const setFieldRules: Operation<{
  model: string;
  field: string;
  by?: "app" | "person" | "";
  locked?: Record<string, string | boolean | string[]>;
  once?: boolean;
  required?: Record<string, string | boolean | string[]>;
  unique?: "true" | "false" | "owner" | "app";
  sequence?: boolean;
}> = {
  name: "setFieldRules",
  sets: [
    "smithable.yml:models.*.fields.*.by",
    "smithable.yml:models.*.fields.*.locked",
    "smithable.yml:models.*.fields.*.required",
    "smithable.yml:models.*.fields.*.unique",
    "smithable.yml:models.*.fields.*.sequence",
    "smithable.yml:models.*.fields.*.locked.*",
    "smithable.yml:models.*.fields.*.locked.*.*",
    "smithable.yml:models.*.fields.*.required.*",
    "smithable.yml:models.*.fields.*.required.*.*",
  ],
  summary:
    "Set who fills a field and when it may change: by app (the form never shows it), locked (after it is made, or while a condition holds), required while a condition holds; and whether it is unique, and where (owner or app).",
  schema: {
    type: "object",
    required: ["model", "field"],
    additionalProperties: false,
    properties: {
      model: refTo({ ref: "model", label: "Kind of record" }, name),
      field: refTo({ ref: "field", model: "model", label: "Field" }, name),
      by: {
        enum: ["app", "person", ""],
        description:
          'app: the form never shows it; its default, an action or code fills it. person: the one who adds the record picks it, kept so though others read it. "" removes it.',
      },
      locked: {
        ...CONDITION_ARG,
        description:
          "Read-only while the record fits the condition, e.g. { status: closed }; {} removes it. On a list: no record is added to it, changed, moved or deleted meanwhile.",
      },
      once: {
        type: "boolean",
        description:
          "Locked once made: set when the record is made, never changed after; false removes it.",
      },
      required: {
        ...CONDITION_ARG,
        description:
          'Required while the record fits the condition, e.g. { status: "inProgress | closed" }; {} removes it. Always required is "!" in the type (changeField).',
      },
      sequence: {
        type: "boolean",
        description:
          "On an int!: the app gives each new record the next number after the highest (an order or invoice number), and the form never shows it; false removes it.",
      },
      unique: {
        enum: ["true", "false", "owner", "app"],
        description:
          "No two records hold the same value: true (per owner or in the app as the access says), owner (among one owner's records), app (in the whole app); false removes it.",
      },
    },
  },
  positional: ["model", "field"],
  describe: ({ model, field, by, locked, once, required, unique, sequence }) =>
    `Set ${model}.${field}'s rules: ${[
      sequence !== undefined && (sequence ? "numbered in turn" : "not numbered in turn"),
      unique !== undefined &&
        {
          true: "unique",
          false: "not unique",
          owner: "unique per owner",
          app: "unique in the whole app",
        }[unique],
      by !== undefined &&
        (by === "app"
          ? "filled by the app"
          : by
            ? "picked by the one who adds it"
            : "filled in the form"),
      once !== undefined && (once ? "locked once made" : "not locked once made"),
      locked !== undefined &&
        (Object.keys(locked).length
          ? `locked when ${conditionText(conditionArgs(locked))}`
          : "not locked"),
      required !== undefined &&
        (Object.keys(required).length
          ? `required when ${conditionText(conditionArgs(required))}`
          : "required only as its type says"),
    ]
      .filter(Boolean)
      .join(", ")}`,
  destructive: () => false,
  apply({ spec }, { model: m, field: f, by, locked, once, required, unique, sequence }, ir) {
    const found = field(ir, m, f);
    if (found.formula)
      throw new OperationError(`${m}.${f} is computed by its formula: nobody fills it in.`);
    if (
      by === undefined &&
      locked === undefined &&
      once === undefined &&
      required === undefined &&
      unique === undefined &&
      sequence === undefined
    )
      throw new OperationError(
        "Say what to set: --by, --locked, --once, --required, --unique or --sequence.",
      );
    if (unique !== undefined && unique !== "false" && isUpload(found))
      throw new OperationError(
        `${m}.${f} is a ${found.type.kind === "scalar" ? found.type.name : "file"}: it cannot be unique.`,
      );
    if (
      unique !== undefined &&
      unique !== "false" &&
      found.type.kind === "relation" &&
      found.type.many
    )
      throw new OperationError(`${m}.${f} is a list of records: it cannot be unique.`);
    if (unique === "false" && found.sequence)
      throw new OperationError(`${m}.${f} is a number counting up, unique by its nature.`);
    const inRule = ir.models.find((x) => x.name === m)?.unique?.find((u) => u.fields.includes(f));
    if (unique !== undefined && unique !== "false" && inRule)
      throw new OperationError(
        `${m}.${f} is unique together with ${inRule.fields.filter((x) => x !== f).join(" and ")}; remove that rule first (setUnique --remove).`,
      );
    if (once && found.type.kind === "relation" && found.type.many)
      throw new OperationError(
        `${m}.${f} is a list: closed from the start, nothing could be added to it. Say the condition it is closed in (--locked status=sent).`,
      );
    if (once && locked && Object.keys(locked).length)
      throw new OperationError("A field is locked once made or while a condition holds, not both.");
    const path = fieldPath(m, f, ir);
    const current = spec.get(path);
    // The long form, from the shorthand when the field has none yet ("int! = 3" gives its default its own key).
    const long: Record<string, YamlValue> =
      typeof current === "object" && current !== null
        ? { ...(current as Record<string, YamlValue>) }
        : longForm(String(current));
    const keep = (key: string, value: YamlValue | undefined) => {
      if (value === undefined) delete long[key];
      else long[key] = value;
    };
    if (by !== undefined) keep("by", by || undefined);
    if (sequence !== undefined) keep("sequence", sequence || undefined);
    if (unique !== undefined) {
      // The shorthand's "unique" moves to the key, which says where.
      long.type = String(long.type).replace(/\s+unique\b/, "");
      keep("unique", unique === "false" ? undefined : unique === "true" ? true : unique);
    }
    if (once !== undefined) keep("locked", once || undefined);
    if (locked !== undefined)
      keep("locked", Object.keys(locked).length ? (conditionArgs(locked) as YamlValue) : undefined);
    if (required !== undefined)
      keep(
        "required",
        Object.keys(required).length ? (conditionArgs(required) as YamlValue) : undefined,
      );
    // Back to the shorthand when nothing but the type (and a default, and a plain unique) is left.
    if (
      long.unique === true &&
      Object.keys(long).every((k) => ["type", "default", "unique"].includes(k))
    ) {
      long.type = `${String(long.type)} unique`;
      delete long.unique;
    }
    // A choice's default stays its own key: "=" on a choice is refused.
    const choice = found.type.kind === "choice";
    const keys = Object.keys(long).filter((k) => k !== "type" && (choice || k !== "default"));
    spec.set(
      path,
      keys.length
        ? long
        : long.default === undefined
          ? String(long.type)
          : `${String(long.type)} = ${String(long.default)}`,
    );
    return [];
  },
};

/** A field in its long form, from the shorthand when it has none yet; written back short when it can be. */
function withLong(
  spec: YamlEditor,
  path: ReturnType<typeof fieldPath>,
  change: (long: Record<string, YamlValue>) => void,
  /** A choice's default is never written "= value" (the shorthand reads that as its first value). */
  choice = false,
): void {
  const current = spec.get(path);
  const long: Record<string, YamlValue> =
    typeof current === "object" && current !== null
      ? { ...(current as Record<string, YamlValue>) }
      : longForm(String(current));
  change(long);
  const keys = Object.keys(long).filter((k) => k !== "type" && (choice || k !== "default"));
  spec.set(
    path,
    keys.length
      ? long
      : long.default === undefined
        ? String(long.type)
        : `${String(long.type)} = ${String(long.default)}`,
  );
}

export const setNumberFormat: Operation<{
  model: string;
  field: string;
  format?: "plain" | "percent" | "default";
  decimals?: number;
}> = {
  name: "setNumberFormat",
  sets: [
    "smithable.yml:models.*.fields.*.numberFormat",
    "smithable.yml:pages.*.calculator.fields.*.numberFormat",
  ],
  summary:
    "Show an int or decimal field without grouping, as percent without scaling, or with an exact number of decimal places. Default removes the display choice.",
  schema: {
    type: "object",
    required: ["model", "field"],
    additionalProperties: false,
    properties: {
      model: refTo({ ref: "model", label: "Kind of record" }),
      field: refTo({ ref: "field", model: "model", label: "Field" }),
      format: {
        enum: ["plain", "percent", "default"],
        description:
          'Use "plain" for years and other numbers without grouping, "percent" to show 25 as 25 %, or "default" to restore the app format.',
      },
      decimals: { ...DECIMAL_PLACES, description: "Exact number of decimal places to show." },
    },
  },
  positional: ["model", "field", "format"],
  describe: ({ model, field, format, decimals }) =>
    `Set the number display for ${model}.${field} to ${format ?? `${decimals} decimal places`}`,
  destructive: () => false,
  apply({ spec }, { model: m, field: f, format, decimals }, ir) {
    const found = field(ir, m, f);
    if (!supportsNumberFormat(found.type))
      throw new OperationError(NUMBER_FORMAT_SCHEMA.description);
    const setting = format ?? decimals;
    if (setting === undefined || (format !== undefined && decimals !== undefined))
      throw new OperationError("Say either plain, percent or default, or use --decimals.");
    withLong(spec, fieldPath(m, f, ir), (long) => {
      if (setting === "default") delete long.numberFormat;
      else long.numberFormat = setting;
    });
    return [];
  },
};

/**
 * A field's default (T727): the value a new record starts with. Written as the spec writes it: a
 * number for a number field, true or false for yes/no, a text otherwise ("none" on a choice means
 * no default at all); remove takes the default away.
 */
export const setFieldDefault: Operation<{
  model: string;
  field: string;
  value?: string;
  remove?: boolean;
}> = {
  name: "setFieldDefault",
  sets: ["smithable.yml:models.*.fields.*.default"],
  summary:
    'Set ONLY the value a new record starts with in an existing field, e.g. 60 for minutes or "open" for a status ("none" on a choice: no default, not its first value); remove takes the default away. Does not change existing records, field type, required flag or allowed choices: use changeField for those.',
  schema: {
    type: "object",
    required: ["model", "field"],
    additionalProperties: false,
    properties: {
      model: refTo({ ref: "model", label: "Kind of record" }),
      field: refTo({ ref: "field", model: "model", label: "Field" }),
      value: {
        type: "string",
        description: "The default, as written in the spec: 60, true, open, TODAY().",
      },
      remove: { type: "boolean", description: "true takes the default away." },
    },
  },
  positional: ["model", "field", "value"],
  describe: ({ model, field, value, remove }) =>
    remove ? `Take away ${model}.${field}'s default` : `Start ${model}.${field} at ${value}`,
  destructive: () => false,
  apply({ spec }, { model: m, field: f, value, remove }, ir) {
    const found = field(ir, m, f);
    if (found.formula)
      throw new OperationError(`${m}.${f} is computed by its formula: it has no default.`);
    if (!remove && (value === undefined || value.trim() === ""))
      throw new OperationError("Say the default, or remove: true to take it away.");
    const numeric =
      found.type.kind === "scalar" && ["int", "decimal", "money"].includes(found.type.name);
    const yesNo = found.type.kind === "scalar" && found.type.name === "bool";
    const text = value?.trim() ?? "";
    const written: YamlValue | undefined = remove
      ? undefined
      : numeric && /^-?\d+(\.\d+)?$/.test(text)
        ? Number(text)
        : yesNo && (text === "true" || text === "false")
          ? text === "true"
          : text;
    withLong(
      spec,
      fieldPath(m, f, ir),
      (long) => {
        // The shorthand's "= value" goes with the key, which says it now.
        long.type = String(long.type).replace(/\s*=.*$/, "");
        if (written === undefined) delete long.default;
        else long.default = written;
      },
      found.type.kind === "choice",
    );
    return [];
  },
};

/**
 * A field's bounds (T727): the smallest and largest number, or a text's shortest and longest
 * length. Each given is set; none takes both away.
 */
export const setFieldRange: Operation<{
  model: string;
  field: string;
  min?: number;
  max?: number;
  none?: boolean;
}> = {
  name: "setFieldRange",
  sets: ["smithable.yml:models.*.fields.*.min", "smithable.yml:models.*.fields.*.max"],
  summary:
    "Set a number field's smallest and largest value, or a text field's shortest and longest length (none takes both away).",
  schema: {
    type: "object",
    required: ["model", "field"],
    additionalProperties: false,
    properties: {
      model: refTo({ ref: "model", label: "Kind of record" }),
      field: refTo({ ref: "field", model: "model", label: "Field" }),
      min: { type: "number", description: "The smallest number, or a text's shortest length." },
      max: { type: "number", description: "The largest number, or a text's longest length." },
      none: { type: "boolean", description: "true takes both bounds away." },
    },
  },
  positional: ["model", "field", "min", "max"],
  describe: ({ model, field, min, max, none }) =>
    none
      ? `Take away ${model}.${field}'s bounds`
      : `Keep ${model}.${field} ${[min !== undefined && `from ${min}`, max !== undefined && `up to ${max}`].filter(Boolean).join(" ")}`,
  destructive: () => false,
  apply({ spec }, { model: m, field: f, min, max, none }, ir) {
    const found = field(ir, m, f);
    if (found.formula)
      throw new OperationError(`${m}.${f} is computed by its formula: nobody fills it in.`);
    if (!none && min === undefined && max === undefined)
      throw new OperationError("Say min, max or both (or none: true to take them away).");
    if (min !== undefined && max !== undefined && min > max)
      throw new OperationError(`The smallest (${min}) is above the largest (${max}).`);
    // A text's length counts characters: a whole number, 0 or more.
    const number =
      found.type.kind === "scalar" && ["int", "decimal", "money"].includes(found.type.name);
    for (const bound of [min, max])
      if (!number && bound !== undefined && !(Number.isInteger(bound) && bound >= 0))
        throw new OperationError(
          `${m}.${f} is not a number, so its bounds are its length: a whole number, 0 or more (not ${bound}).`,
        );
    withLong(
      spec,
      fieldPath(m, f, ir),
      (long) => {
        if (none) {
          delete long.min;
          delete long.max;
        }
        if (min !== undefined) long.min = min;
        if (max !== undefined) long.max = max;
      },
      found.type.kind === "choice",
    );
    return [];
  },
};

/** A field's shorthand as the long form: its type, and its default as its own key. */
export function longForm(shorthand: string): Record<string, YamlValue> {
  const at = shorthand.indexOf("=");
  if (at < 0) return { type: shorthand.trim() };
  const raw = shorthand.slice(at + 1).trim();
  const value: YamlValue =
    raw === "true" || raw === "false"
      ? raw === "true"
      : /^-?\d+(\.\d+)?$/.test(raw)
        ? Number(raw)
        : raw;
  return { type: shorthand.slice(0, at).trim(), default: value };
}
