// What a field's values go through when the field changes type (T5411): which fields do, the SQL the
// migration has for each, and how many values the new type cannot hold. One rule for all of it
// (the adapter's convertedValue), so the question before a change says what the migration does.
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import {
  type ColumnConversion,
  type ColumnFill,
  columnOf,
  convertedValue,
  emptyValue,
  plural,
  valueCheck,
} from "@smithable/adapter-tanstack";
import { type FieldIR, type SpecIR, storageOf } from "@smithable/core";
import { asProject } from "./as-project.js";
import { BUSY_MS, countValues, databasePath } from "./database.js";

interface Names {
  models?: { from: string; to: string }[];
  renames?: { model: string; from: string; to: string }[];
}

interface Converted {
  model: string;
  was: { model: string; field: FieldIR };
  field: FieldIR;
}

/** A field of the app after a change, in the app before it, whatever its model and it were called. */
export function fieldBefore(before: SpecIR, names: Names, model: string, field: string) {
  const wasModel = names.models?.find((m) => m.to === model)?.from ?? model;
  const wasName = names.renames?.find((r) => r.model === model && r.to === field)?.from ?? field;
  const old = before.models.find((m) => m.name === wasModel);
  return { wasModel, old, was: old?.fields.find((f) => f.name === wasName) };
}

/** The stored fields that change type between two apps. */
function converted(before: SpecIR, after: SpecIR, names: Names): Converted[] {
  return after.models.flatMap((model) => {
    return model.fields.flatMap((field) => {
      const { wasModel, was } = fieldBefore(before, names, model.name, field.name);
      // A reference has a column of its own: the old one goes, as a removed field's does.
      if (!was || storageOf(was) !== "value" || storageOf(field) !== "value") return [];
      return convertedValue(was, field, "x") === undefined
        ? []
        : [{ model: model.name, was: { model: wasModel, field: was }, field }];
    });
  });
}

/** The rule as SQL on a column; of a field no two records may share, only the first keeps a value. */
function ruleFor({ was, field }: Converted, column: string): string {
  const rule = convertedValue(was.field, field, column) ?? column;
  return field.unique
    ? `CASE WHEN row_number() OVER (PARTITION BY ${rule} ORDER BY "id") = 1 THEN ${rule} END`
    : rule;
}

/** The conversions of a change, for its migration, by the names after it. */
export function conversions(before: SpecIR, after: SpecIR, names: Names): ColumnConversion[] {
  return converted(before, after, names).map((c) => {
    const { table, column } = columnOf(c.model, c.field.name);
    const value = ruleFor(c, `"${column}"`);
    return {
      table,
      column,
      value,
      check: valueCheck(c.was.field, c.field),
      ...(c.field.unique ? { unique: true as const, required: c.field.required } : {}),
    };
  });
}

/** Whether the field's default can stand in for a value: not where no two records may share one. */
const hasFill = (field: FieldIR) => field.default !== undefined && !field.unique && !field.sequence;

/**
 * What a record gets in a required field when its value does not fit: the field's default. Without
 * one the change is refused here, but a published app may hold values this project never saw, and
 * must start: such a record is without (a fill with no value), or keeps what it has where the column
 * stays (convertColumns). An undo asks nobody, and takes what stands for "empty" first (emptyValue).
 */
export function conversionFills(
  before: SpecIR,
  after: SpecIR,
  names: Names,
  undo = false,
): ColumnFill[] {
  return converted(before, after, names).flatMap(({ model, field }) => {
    if (!field.required) return [];
    const value = undo || hasFill(field) ? emptyValue(field, after.app.timezone) : undefined;
    return [{ ...columnOf(model, field.name), ...(value === undefined ? {} : { value }) }];
  });
}

/**
 * What the records without a value get in a field that is new and required, or is made required:
 * its default (T5414). The database's own default is not enough: a date and time has none (the
 * app's code gives it), and one made required copies the empty values as they are. Without a
 * default the change is refused here while a record would be without; a published app may have such
 * records all the same, and must start: they stay without (T5415, T5420).
 */
export function requiredFills(before: SpecIR, after: SpecIR, names: Names): ColumnFill[] {
  return after.models.flatMap((model) =>
    model.fields.flatMap((field) => {
      const storage = storageOf(field);
      const { old, was } = fieldBefore(before, names, model.name, field.name);
      if (!old || !field.required || storage === "none") return [];
      const stays = was !== undefined && storageOf(was) === storage;
      if (stays && was.required) return [];
      const column = columnOf(model.name, field.name, storage === "reference");
      if (storage === "value" && hasFill(field))
        return [{ ...column, value: emptyValue(field, after.app.timezone) }];
      return [column];
    }),
  );
}

export interface Misfits {
  model: string;
  field: FieldIR;
  /** The records that have a value, and those of them the new type cannot hold. */
  filled: number;
  lost: number;
  /** The records whose text is empty, which only a text can be: they count where a value is required. */
  blank: number;
}

function countRule(
  dir: string,
  table: string,
  column: string,
  rule: string,
): Pick<Misfits, "filled" | "lost" | "blank"> | undefined {
  if (!existsSync(databasePath(dir))) return undefined;
  const db = new DatabaseSync(databasePath(dir), { readOnly: true, timeout: BUSY_MS });
  try {
    const row = db
      .prepare(
        `SELECT sum("was" <> '') AS filled, sum("now" IS NULL AND "was" <> '') AS lost, sum("now" IS NULL AND "was" = '') AS blank FROM (SELECT "${column}" AS "was", ${rule} AS "now" FROM "${table}") WHERE "was" IS NOT NULL`,
      )
      .get() as Record<"filled" | "lost" | "blank", number | null>;
    return {
      filled: Number(row.filled ?? 0),
      lost: Number(row.lost ?? 0),
      blank: Number(row.blank ?? 0),
    };
  } catch {
    return undefined;
  } finally {
    db.close();
  }
}
const countMisfits = asProject("countMisfits", countRule);

/** For each field that changes type, how many of the development records' values do not fit. */
export function misfits(dir: string, before: SpecIR, after: SpecIR, names: Names): Misfits[] {
  return converted(before, after, names).flatMap((c) => {
    const { table, column } = columnOf(c.was.model, c.was.field.name);
    const counts = countMisfits(dir, table, column, ruleFor(c, `"${column}"`));
    return counts ? [{ model: c.model, field: c.field, ...counts }] : [];
  });
}

/**
 * Stops a change of type that would leave a required field without a value: records whose value
 * does not fit, unless the field's default says what they get.
 */
export function requiredMisfits(
  dir: string,
  before: SpecIR,
  after: SpecIR,
  names: Names,
): string | undefined {
  for (const { model, field, ...counts } of misfits(dir, before, after, names)) {
    if (!field.required || hasFill(field)) continue;
    const lost = counts.lost + counts.blank;
    const { table } = columnOf(model, "id");
    const total = countValues(dir, table, "id")?.total ?? 0;
    if (!lost || !total) continue;
    const noun = lost === 1 ? model.toLowerCase() : plural(model).toLowerCase();
    return `${lost} ${noun} ${lost === 1 ? "has a value" : "have values"} in ${field.name} that ${lost === 1 ? "does" : "do"} not fit the new type, and ${field.name} is required. Correct ${lost === 1 ? "it" : "them"} first, give the field a default for ${lost === 1 ? "it" : "them"}, or make it optional (without "!").`;
  }
  return undefined;
}

/** What a change of type does to the values, in words: how many are cleared, and what Undo does. */
export function saysMisfits({ model, field, filled, lost }: Misfits): string {
  const start = `this converts ${model}.${field.name} to a different type`;
  if (!filled) return `${start}; no ${model.toLowerCase()} has a value in it.`;
  const all = filled === 1 ? "the one value in it" : `all ${filled} values in it`;
  if (!lost) return `${start}; ${all} ${filled === 1 ? "fits and is" : "fit and are"} kept.`;
  const which = lost === filled ? all : `${lost} of the ${filled} values in it`;
  const gets = field.required && hasFill(field) ? "replaced by its default" : "cleared";
  return `${start}; ${which} ${lost === 1 ? "does not fit and is" : "do not fit and are"} ${gets}. Undo brings ${lost === 1 ? "it" : "them"} back here, but not in an app that is already published.`;
}
