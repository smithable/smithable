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
import { heldColumns } from "./held-records.js";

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
  source: FieldIR;
  /** The records that have a value, and those of them that lose it or a part of it (valueCheck). */
  filled: number;
  lost: number;
  /** Of the lost: those that get `instead`, and those that keep a part. The rest are cleared. */
  replaced: number;
  cut: number;
  /** The records with no value, or an empty text, that get `instead`. */
  given: number;
  /** The records whose value, an empty text too, is none of the new type: they count where one is required. */
  without: number;
  /** Every value there can be is kept (keepsAll), so no other app loses one either. */
  always: boolean;
  /** What a required field gets where nothing fits, as SQL; none: it is left without. */
  instead?: string;
  /** Those that lose something, each with its value now, as a query for heldDigest. */
  records: string;
}

const COUNTS = ["filled", "lost", "replaced", "cut", "given", "without"] as const;
type Counts = Pick<Misfits, (typeof COUNTS)[number]>;

/** Every record's value before ("was"), what fits of it ("fit") and what it gets ("now"), judged. */
const judged = (
  table: string,
  column: string,
  rule: string,
  lost: string,
  instead: string | undefined,
) => `WITH fits AS (SELECT source."id", source."${column}" AS "was", ${rule} AS "fit" FROM "${table}" AS source),
          both AS (SELECT "id", "was", "fit", ${instead === undefined ? '"fit"' : `coalesce("fit", ${instead})`} AS "now" FROM fits),
          judged AS (SELECT *, (${lost}) AS "lost" FROM both)`;

/**
 * Counts by the condition a published app's start finds its losses with, on "was" and "now", the
 * value before and after everything (its default, and the one record that keeps a unique value). A
 * record that had a value is one that would lose it if there were none after.
 */
function countRule(
  dir: string,
  table: string,
  column: string,
  rule: string,
  lost: string,
  instead: string | undefined,
): Counts | undefined {
  if (!existsSync(databasePath(dir))) return undefined;
  const db = new DatabaseSync(databasePath(dir), { readOnly: true, timeout: BUSY_MS });
  try {
    const row = db
      .prepare(
        `${judged(table, column, rule, lost, instead)}
        SELECT (SELECT count(*) FROM (SELECT "was", NULL AS "now" FROM fits) WHERE ${lost}) AS filled,
          sum("lost") AS lost,
          sum("lost" AND "fit" IS NULL AND "now" IS NOT NULL) AS replaced,
          sum("lost" AND "fit" IS NOT NULL) AS cut,
          sum(NOT coalesce("lost", 0) AND "fit" IS NULL AND "now" IS NOT NULL) AS given,
          sum("was" IS NOT NULL AND "fit" IS NULL) AS without
        FROM judged`,
      )
      .get() as Record<keyof Counts, number | null>;
    return Object.fromEntries(
      COUNTS.map((key) => [key, Number(row[key] ?? 0)]),
    ) as unknown as Counts;
  } catch {
    return undefined;
  } finally {
    db.close();
  }
}
const countMisfits = asProject("countMisfits", countRule);

function conversionChecks(before: SpecIR, after: SpecIR, names: Names) {
  const fills = conversionFills(before, after, names);
  return converted(before, after, names).flatMap((c) => {
    const { table, column } = columnOf(c.was.model, c.was.field.name);
    const now = columnOf(c.model, c.field.name);
    const instead = fills.find((f) => f.table === now.table && f.column === now.column)?.value;
    const lost = valueCheck(c.was.field, c.field)?.lost;
    if (!lost) return [];
    const rule = ruleFor(c, `"${column}"`);
    return [{ ...c, table, column, lost, rule, instead }];
  });
}

/** The affected records, even if an earlier read could not count them or found none. */
export function conversionRecords(before: SpecIR, after: SpecIR, names: Names): string[] {
  return conversionChecks(before, after, names)
    .filter(({ was, field, instead }) => !keepsAll(was.field, field) || instead !== undefined)
    .map(
      ({ table, column, rule, lost, instead }) =>
        `${judged(table, column, rule, lost, instead)} SELECT ${heldColumns("was")} FROM judged WHERE "lost" OR ("fit" IS NULL AND "now" IS NOT NULL) ORDER BY "id"`,
    );
}

const lostQuery = (c: ReturnType<typeof conversionChecks>[number]) =>
  `${judged(c.table, c.column, c.rule, c.lost, c.instead)} SELECT ${heldColumns("was")} FROM judged WHERE "lost" ORDER BY "id"`;

/** The records that lose a value or a part of it in each field that changes type, uncounted. */
export const lossRecords = (before: SpecIR, after: SpecIR, names: Names) =>
  conversionChecks(before, after, names).map((c) => ({
    model: c.model,
    field: c.field.name,
    records: lostQuery(c),
  }));

/** For each field that changes type, what becomes of the development records' values. */
export function misfits(dir: string, before: SpecIR, after: SpecIR, names: Names): Misfits[] {
  return conversionChecks(before, after, names).flatMap((c) => {
    const { table, column, rule, lost, instead } = c;
    const counts = countMisfits(dir, table, column, rule, lost, instead);
    return counts
      ? [
          {
            model: c.model,
            field: c.field,
            source: c.was.field,
            ...counts,
            always: keepsAll(c.was.field, c.field),
            records: lostQuery(c),
            ...(instead === undefined ? {} : { instead }),
          },
        ]
      : [];
  });
}

const kindOf = ({ type }: FieldIR) => (type.kind === "scalar" ? type.name : type.kind);

/** Whether a change of type keeps every value there can be, whichever records hold it. */
export function keepsAll(was: FieldIR, field: FieldIR): boolean {
  if (convertedValue(was, field, "x") === undefined) return true;
  if (field.unique) return false;
  const [from, to] = [kindOf(was), kindOf(field)];
  return ["string", "text"].includes(to)
    ? ["int", "bool", "date"].includes(from)
    : (from === "picture" && to === "pictures") || (from === "file" && to === "files");
}

/** The stored fields whose change of type may take a value from a record, by the names after it. */
export const retypedFields = (before: SpecIR, after: SpecIR, names: Names) =>
  converted(before, after, names).filter(({ was, field }) => !keepsAll(was.field, field));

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
  for (const { model, field, without: lost } of misfits(dir, before, after, names)) {
    if (!field.required || hasFill(field)) continue;
    const { table } = columnOf(model, "id");
    const total = countValues(dir, table, "id")?.total ?? 0;
    if (!lost || !total) continue;
    const noun = lost === 1 ? model.toLowerCase() : plural(model).toLowerCase();
    return `${lost} ${noun} ${lost === 1 ? "has a value" : "have values"} in ${field.name} that ${lost === 1 ? "does" : "do"} not fit the new type, and ${field.name} is required. Correct ${lost === 1 ? "it" : "them"} first, give the field a default for ${lost === 1 ? "it" : "them"}, or make it optional (without "!").`;
  }
  return undefined;
}

/** What a value that is kept in part loses, by the type it gets. */
function cutWords(source: FieldIR, field: FieldIR, one: boolean): string {
  const verb = (word: string) => (one ? `${word}s` : word);
  const from = kindOf(source);
  const kind = kindOf(field);
  if (from === "money" && ["decimal", "string", "text"].includes(kind))
    return `${verb("lose")} cent precision`;
  if (kind === "date") return `${one ? "loses its" : "lose their"} time of day`;
  if (["datetime", "string", "text"].includes(kind))
    return `${one ? "loses its" : "lose their"} fraction of a second`;
  if (["int", "decimal", "money"].includes(kind))
    return `${one ? "loses" : "lose"} digits, such as zeros at the start`;
  return `${verb("keep")} only the first file`;
}

/** A value the migration writes, as people read it. */
function valueWords(sql: string, field: FieldIR): string {
  const kind = kindOf(field);
  if (kind === "money") return String(Number(sql) / 100);
  if (kind === "bool") return Number(sql) ? "yes" : "no";
  if (kind === "datetime") return new Date(Number(sql)).toISOString();
  return sql.replace(/^'(.*)'$/s, (_, text: string) =>
    text === "" || text === "[]" ? "nothing" : `"${text.replaceAll("''", "'")}"`,
  );
}

/** What a change of type does to the values, in words: what becomes of those that go, and what Undo does. */
export function saysMisfits(m: Misfits): string {
  const { model, field, filled, lost, replaced, cut, given } = m;
  const start = `this converts ${model}.${field.name} to a different type`;
  const kind = (n: number) => (n === 1 ? model.toLowerCase() : plural(model).toLowerCase());
  const value = m.instead === undefined ? "" : valueWords(m.instead, field);
  const becomes = field.default === undefined ? value : `its default, ${value}`;
  const all = filled === 1 ? "the one value in it" : `all ${filled} values in it`;
  const cleared = lost - replaced - cut;
  const parts = [
    {
      n: cleared,
      says: (one: boolean) => (one ? "does not fit and is cleared" : "do not fit and are cleared"),
    },
    {
      n: replaced,
      says: (one: boolean) =>
        `${one ? "does not fit and is" : "do not fit and are"} replaced by ${becomes}`,
    },
    { n: cut, says: (one: boolean) => cutWords(m.source, field, one) },
  ].filter(({ n }) => n > 0);
  const each = parts.map(({ n, says }, i) => {
    const which = i > 0 ? `${n}` : n === filled ? all : `${n} of the ${filled} values in it`;
    return `${which} ${says(n === 1)}`;
  });
  const fate = !filled
    ? `no ${model.toLowerCase()} here has a value in it.`
    : lost
      ? `${each.length < 2 ? each[0] : `${each.slice(0, -1).join(", ")} and ${each.at(-1)}`}. Undo brings ${lost === 1 ? "it" : "them"} back here, but not in an app that is already published.`
      : `${all} ${filled === 1 ? "fits and is" : "fit and are"} kept.`;
  const gets = given
    ? ` ${given} ${kind(given)} without a value ${given === 1 ? "gets" : "get"} ${becomes}.`
    : "";
  const stops =
    field.required && !value
      ? ` There, the new version does not start while a record has a value that does not fit.`
      : "";
  const elsewhere = m.always
    ? ""
    : ` The records of an app that is already published are not counted here.${stops}`;
  return `${start}; ${fate}${gets}${elsewhere}`;
}
