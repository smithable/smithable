// Records from a spreadsheet for importRecords (ARCHITECTURE §4): a CSV with a header row, its
// columns matched to a model's fields by name, label or an explicit map, each value converted
// as a sample's is (values.ts). Pure, so the CLI, MCP and Studio read a file the same way and a
// dry run shows exactly what would land. References come out as titles for the host to look up.

import { neverImported } from "./access.js";
import type { ContentIR } from "./content.js";
import { parseCsv, unguard } from "./csv.js";
import type { Condition, FieldIR, ModelIR } from "./ir.js";
import { isUpload } from "./ir.js";
import { humanize } from "./naming.js";
import { convertValue, valueFault } from "./values.js";

export { parseCsv };

/** At most this many records in one import. */
export const IMPORT_MAX = 10_000;

/** A converted value; a reference is the referenced record's title, looked up by the host. */
export type ImportValue = string | number | boolean | null | { title: string };

export interface ImportRefusal {
  /** The record's line in the file (the header is line 1); 0 for the file as a whole. */
  line: number;
  column?: string;
  message: string;
}

export interface ImportRecords {
  /** Each matched column and the field it fills. */
  columns: { column: string; field: string }[];
  /** Columns that fill no field, left out. */
  ignored: string[];
  /** Columns of fields the app fills itself (a calculated field, a number counting up), left out. */
  workedOut: string[];
  rows: Record<string, ImportValue>[];
  refusals: ImportRefusal[];
}

/** A name compared loosely: "Credit limit", "credit_limit" and "creditLimit" are one. */
const loose = (s: string) => s.toLowerCase().replace(/[\s_-]/g, "");

/** A date and time that names its zone: "2026-11-05T14:30:00+02:00". */
const ZONED = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i;

/** A cell as a refusal quotes it. */
const short = (cell: string) => (cell.length > 60 ? `${cell.slice(0, 60)}…` : cell);

/**
 * Whether a row fits a condition, as the app reads it once the row is a record: what the file
 * leaves out has its default. One about what the app works out or fills in itself is left to it.
 */
function fits(model: ModelIR, condition: Condition, row: Record<string, ImportValue>): boolean {
  return Object.entries(condition).every(([name, wanted]) => {
    const field = model.fields.find((f) => f.name === name);
    if (!field || field.formula || field.type.kind === "relation") return false;
    const value = row[name] ?? field.default;
    return typeof wanted === "boolean"
      ? Boolean(value) === wanted
      : [wanted].flat().includes(String(value ?? ""));
  });
}

/**
 * The records a CSV file holds for `model`, converted, with every value that does not fit and
 * the row it is on. `map` names columns for fields, e.g. { "Company": "name" }. A column of a field
 * the app fills itself (`by: app`, a number counting up, a formula) is left out and said, as the
 * app's own Import does with its export; its values are kept when `map` names its column.
 * `today` is the import's day in the app's time zone, supplied by the host for date defaults.
 */
export function readRecords(
  text: string,
  model: ModelIR,
  content?: ContentIR,
  map: Record<string, string> = {},
  today?: string,
): ImportRecords {
  const refusals: ImportRefusal[] = [];
  const [header = [], ...lines] = parseCsv(text);
  // Fields an import can fill: stored values and references, not pictures, formulas, lists of
  // records or people who sign in.
  const importable = (f: FieldIR) =>
    !f.formula &&
    !isUpload(f) &&
    !(f.type.kind === "relation" && (f.type.many || f.type.model === "User"));
  const fields = model.fields.filter(importable);
  const dateDefaults = new Map<string, string>();
  if (today !== undefined) {
    for (const field of fields) {
      const formula = field.defaultFormula;
      if (
        field.type.kind === "scalar" &&
        field.type.name === "date" &&
        formula?.kind === "call" &&
        formula.name === "TODAY" &&
        formula.args.length === 0
      )
        dateDefaults.set(field.name, today);
    }
  }
  const label = (f: FieldIR) => content?.models?.[model.name]?.fields?.[f.name]?.label;
  const columns: { column: string; field: string; at: number }[] = [];
  const ignored: string[] = [];
  const workedOut: string[] = [];
  header.forEach((raw, at) => {
    const column = raw.trim();
    const named = map[column];
    const field = named
      ? model.fields.find((f) => f.name === named)
      : model.fields.find((f) =>
          // A label like "+Phone" comes from an app's export with the apostrophe, as a value does.
          [f.name, humanize(f.name), label(f)].some(
            (n) => n && loose(n) === loose(unguard(column)),
          ),
        );
    if (named && !field) {
      refusals.push({ line: 1, column, message: `${model.name} has no field named "${named}".` });
      return;
    }
    if (!field) {
      ignored.push(column);
      return;
    }
    if (!named && (field.formula || field.byApp)) {
      workedOut.push(column);
      return;
    }
    if (!importable(field)) {
      refusals.push({
        line: 1,
        column,
        message: `"${field.name}" cannot be imported: ${field.type.kind === "relation" ? "it names people who sign in or a list of records" : "pictures and calculated fields are not imported"}.`,
      });
      return;
    }
    if (columns.some((c) => c.field === field.name)) {
      refusals.push({ line: 1, column, message: `Two columns fill "${field.name}".` });
      return;
    }
    columns.push({ column, field: field.name, at });
  });
  for (const field of neverImported(model, "terminal"))
    refusals.push({
      line: 1,
      message: `No column can fill "${field.name}", which every ${humanize(model.name).toLowerCase()} needs: ${isUpload(field) ? "pictures, documents and sounds" : "people who sign in"} are not imported.`,
    });
  for (const field of fields)
    if (
      field.required &&
      !field.sequence &&
      field.default === undefined &&
      !dateDefaults.has(field.name) &&
      !columns.some((c) => c.field === field.name)
    )
      refusals.push({
        line: 1,
        message: `No column fills "${field.name}", which every ${humanize(model.name).toLowerCase()} needs.${field.byApp ? ` The app fills it itself, so its column is named outright: --map "Column=${field.name}".` : ""}`,
      });
  if (lines.length > IMPORT_MAX)
    refusals.push({
      line: 0,
      message: `The file has ${lines.length.toLocaleString("en")} records; at most ${IMPORT_MAX.toLocaleString("en")} go in one import.`,
    });
  const rows = lines.slice(0, IMPORT_MAX).map((cells, i) => {
    const line = i + 2;
    const row: Record<string, ImportValue> = Object.fromEntries(dateDefaults);
    for (const { column, field: name, at } of columns) {
      const field = model.fields.find((f) => f.name === name) as FieldIR;
      // Before trimming: an app's export puts its apostrophe first in the cell, and what follows
      // it is kept as it was, spaces and tabs included.
      const given = cells[at] ?? "";
      const raw = unguard(given);
      const cell = raw.trim();
      // An empty cell is no value: the field's default, or nothing.
      if (cell === "") {
        // The app gives the next number (the host takes it).
        if (field.sequence) continue;
        if (field.default !== undefined || dateDefaults.has(name)) continue;
        if (field.required) refusals.push({ line, column, message: `"${name}" is required.` });
        row[name] = null;
        continue;
      }
      if (field.type.kind === "relation") {
        row[name] = { title: cell };
        continue;
      }
      // A time with its zone, as an app's export writes it, is that moment.
      if (field.type.kind === "scalar" && field.type.name === "datetime" && ZONED.test(cell)) {
        if (Number.isNaN(Date.parse(cell)))
          refusals.push({ line, column, message: `"${short(cell)}" is not a date and time.` });
        else row[name] = cell;
        continue;
      }
      // A text keeps what followed the apostrophe; every other kind trims in convertValue.
      const converted = convertValue(model, field, raw === given ? cell : raw, content);
      if (!("value" in converted)) {
        refusals.push({ line, column, message: `"${short(cell)}" is not ${converted.expected}.` });
        continue;
      }
      row[name] = converted.value;
      // And what the app's own form would refuse.
      const fault = valueFault(field, converted.value);
      if (fault) refusals.push({ line, column, message: `"${short(cell)}" ${fault}.` });
    }
    // A field needed only while the record fits a condition (docs/design/record-rules.md §3).
    for (const field of fields)
      if (
        field.requiredWhen &&
        (row[field.name] ?? "") === "" &&
        fits(model, field.requiredWhen, row)
      )
        refusals.push({
          line,
          column: columns.find((c) => c.field === field.name)?.column,
          message: `"${field.name}" is required here.`,
        });
    return row;
  });
  return {
    columns: columns.map(({ column, field }) => ({ column, field })),
    ignored,
    workedOut,
    rows,
    refusals,
  };
}
