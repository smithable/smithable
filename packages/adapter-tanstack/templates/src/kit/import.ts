// Smithable app kit: records from a CSV file (A 238). Which column fills which field (by its label
// or its name, loosely), and each cell as the form would store it: a choice by its label or value,
// a reference by the title of the record it names, a date in any plain form, a number with a
// decimal comma or point. Pure, so the Import panel's preview and the server read a file alike.
import { unguard } from "./csv-read";
import { fromInput, readNumber } from "./format";
import { FORMATS } from "./formats";
import type { FieldUi, ModelUi } from "./model";
import { w } from "./words";
import { cellWords } from "./words/cells";

/** At most this many records in one import. */
export const IMPORT_MAX = 10_000;

export interface ImportRefusal {
  /** The record's line in the file (the header is line 1); 0 for the file as a whole. */
  line: number;
  column?: string;
  message: string;
}

export interface ImportPlan {
  columns: { column: string; field: FieldUi; at: number }[];
  ignored: string[];
  /** Columns of fields the app fills itself (an export has them), left out. */
  workedOut: string[];
  refusals: ImportRefusal[];
  /** The field each column fills, by its place in the file, or null where it is left out. */
  mapping: (string | null)[];
}

const loose = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/**
 * The field a column's header names: by its label, then its name, the same but for case ("VAT" and
 * "VAT %" are two fields); only then loosely, by letters and digits alone.
 */
function fieldNamed(model: ModelUi, header: string): FieldUi | undefined {
  // The export writes its apostrophe before a label like "+Phone", as before a value.
  const column = unguard(header).trim().toLowerCase();
  const same = (name: string) => name.trim().toLowerCase() === column;
  return (
    model.fields.find((f) => same(f.label)) ??
    model.fields.find((f) => same(f.name)) ??
    model.fields.find((f) => [f.label, f.name].some((n) => loose(n) && loose(n) === loose(column)))
  );
}

/** A field a file can fill: a stored value or a reference, not pictures, files, people or sums. */
export function importable(field: FieldUi): boolean {
  return (
    !field.computed &&
    !field.byApp &&
    !["picture", "pictures", "file", "files", "user"].includes(field.kind)
  );
}

/**
 * Which column fills which field, the columns left out, and what makes the file unusable. A
 * column of a field the app fills itself is left out and said, so a list takes its own export. Without
 * a mapping each column fills the field its header names; with one (the person's choice in the
 * Import panel, a field's name or null per column, by place), each column fills the field it
 * names, and the server checks that choice as it checks a header's.
 */
export function planImport(
  model: ModelUi,
  header: string[],
  rows: number,
  mapping?: (string | null)[],
): ImportPlan {
  const plan: ImportPlan = { columns: [], ignored: [], workedOut: [], refusals: [], mapping: [] };
  if (mapping && mapping.length !== header.length) {
    plan.refusals.push({ line: 1, message: w.importChooseAgain });
    return plan;
  }
  header.forEach((raw, at) => {
    const column = raw.trim();
    const chosen = mapping?.[at];
    const named = fieldNamed(model, raw);
    const field = mapping ? model.fields.find((f) => f.name === chosen) : named;
    plan.mapping.push(null);
    if (mapping && chosen !== null && !field) {
      plan.refusals.push({ line: 1, column, message: w.importNoSuchField });
      return;
    }
    if ((named?.computed || named?.byApp) && (!mapping || chosen === null)) {
      plan.workedOut.push(column);
      return;
    }
    if (!field) {
      if (column) plan.ignored.push(column);
      return;
    }
    if (!importable(field)) {
      plan.refusals.push({ line: 1, column, message: w.importCannotFill(field.label) });
      return;
    }
    if (plan.columns.some((c) => c.field.name === field.name)) {
      plan.refusals.push({ line: 1, column, message: w.importTwoColumns(field.label) });
      return;
    }
    plan.columns.push({ column, field, at });
    plan.mapping[at] = field.name;
  });
  for (const field of model.fields.filter(importable))
    if (
      field.required &&
      field.default === undefined &&
      !model.defaults?.[field.name] &&
      !field.requiredWhen &&
      !plan.columns.some((c) => c.field.name === field.name)
    )
      plan.refusals.push({ line: 1, message: w.importNoColumn(field.label) });
  if (rows > IMPORT_MAX)
    plan.refusals.push({ line: 0, message: w.importTooMany(rows, IMPORT_MAX) });
  return plan;
}

/** A referenced record's id by its title; "several" when two have it. */
export type Lookup = (field: string, title: string) => number | "several" | undefined;

const CELL_WORDS = Object.values(cellWords);
const YES = ["true", "1", "x", "y", "j", ...CELL_WORDS.map(({ yes }) => yes.toLowerCase())];
const NO = ["false", "0", "n", ...CELL_WORDS.map(({ no }) => no.toLowerCase())];
const ENGLISH_SHORT_MONTHS = cellWords.en.monthsShort.map((name) => name.toLowerCase());
const MONTHS = new Map<string, number>();
for (const { months, monthsShort } of CELL_WORDS)
  for (const names of [months, monthsShort])
    for (const [i, name] of names.entries()) MONTHS.set(name.toLowerCase(), i + 1);

/**
 * A date written plainly, as "YYYY-MM-DD": 2026-11-09, 9 Nov 2026, Nov 9, 2026, and in numbers
 * alone (9.11.2026, 9/11/2026) in the app's own order of day and month, never the other.
 */
export function plainDate(text: string, order = FORMATS.date): string | undefined {
  const pad = (n: number) => String(n).padStart(2, "0");
  const valid = (y: number, m: number, d: number) => {
    const date = new Date(Date.UTC(y, m - 1, d));
    return date.getUTCMonth() === m - 1 && date.getUTCDate() === d && y > 999
      ? `${y}-${pad(m)}-${pad(d)}`
      : undefined;
  };
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (iso) return valid(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const numeric = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(text);
  if (numeric) {
    const [a, b, y] = [Number(numeric[1]), Number(numeric[2]), Number(numeric[3])];
    return order === "month-day" ? valid(y, a, b) : valid(y, b, a);
  }
  const words =
    /^(?<day>\d{1,2})\.?\s+(?<month>\p{L}+)\.?,?\s+(?<year>\d{4})$/u.exec(text) ??
    /^(?<month>\p{L}+)\.?\s+(?<day>\d{1,2}),?\s+(?<year>\d{4})$/u.exec(text);
  if (words?.groups) {
    const { day, month = "", year } = words.groups;
    const name = month.toLowerCase();
    // Keep the older English prefix match for inputs such as "Sept".
    const at = MONTHS.get(name) ?? ENGLISH_SHORT_MONTHS.indexOf(name.slice(0, 3)) + 1;
    return at ? valid(Number(year), at, Number(day)) : undefined;
  }
  return undefined;
}

/** A date and a time as a person writes them: the day, the hour, the minutes and AM or PM. */
const WHEN = /^(.+?)(?:[ T](\d{1,2})[:.](\d{2})(?:[:.]\d{2})?\s*([ap])?\.?m?\.?)?$/i;

/**
 * The date columns written in the other order than the app's: one date that fits only that order
 * settles it for its whole column, so the column is refused and none of its dates are read.
 */
export function otherOrder(
  columns: ImportPlan["columns"],
  lines: string[][],
): Required<ImportRefusal>[] {
  const other = FORMATS.date === "month-day" ? "day-month" : "month-day";
  return columns.flatMap(({ column, field, at }) => {
    if (field.kind !== "date" && field.kind !== "datetime") return [];
    for (const [i, cells] of lines.entries()) {
      const text = unguard(cells[at] ?? "").trim();
      const day = field.kind === "date" ? text : (WHEN.exec(text)?.[1] ?? "");
      const date = plainDate(day) ? undefined : plainDate(day, other);
      if (date) return [{ line: i + 2, column, message: w.importOtherOrder(day, date, other) }];
    }
    return [];
  });
}

/** A cell as its field stores it, or why it cannot be. An empty cell is no value. */
export function convertCell(
  field: FieldUi,
  cell: string,
  lookup: Lookup,
  timeZone?: string,
): { value: unknown } | { problem: string } {
  // Before trimming: the export's apostrophe is the cell's first character, and what follows it
  // is kept as it was, spaces and tabs included.
  const raw = unguard(cell);
  const text = raw.trim();
  if (text === "") return { value: null };
  switch (field.kind) {
    case "choice": {
      const found = field.choices?.find(
        (c) => loose(c.value) === loose(text) || loose(c.label) === loose(text),
      );
      return found
        ? { value: found.value }
        : { problem: w.importNotOneOf((field.choices ?? []).map((c) => c.label).join(", ")) };
    }
    case "relation": {
      const id = lookup(field.name, text);
      if (id === "several") return { problem: w.importSeveral(text) };
      return id === undefined ? { problem: w.importNoSuch(text) } : { value: id };
    }
    case "bool": {
      const word = text.toLowerCase();
      if (YES.includes(word)) return { value: true };
      if (NO.includes(word)) return { value: false };
      return { problem: w.importNotYesNo };
    }
    case "date": {
      const date = plainDate(text);
      return date ? { value: date } : { problem: w.importNotDate };
    }
    case "datetime": {
      // An instant with its zone (2026-11-09T14:30:00Z, …+01:00) is that instant.
      if (/^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:?\d{2})$/i.test(text)) {
        const at = new Date(text);
        return Number.isNaN(at.getTime()) ? { problem: w.importNotDate } : { value: at };
      }
      // Otherwise a date and a time in the app's zone: 9.11.2026 14:30, 11/9/2026 2:30 PM, seconds left out.
      const [, day = "", h = "0", m = "0", half] = WHEN.exec(text) ?? [];
      const date = plainDate(day);
      let hour = Number(h);
      if (half) hour = (hour % 12) + (half.toLowerCase() === "p" ? 12 : 0);
      if (!date || hour > 23 || Number(m) > 59 || (half && Number(h) > 12))
        return { problem: w.importNotDate };
      return { value: fromInput(field, `${date}T${String(hour).padStart(2, "0")}:${m}`, timeZone) };
    }
    case "int":
    case "decimal":
    case "money": {
      const number = readNumber(text);
      if (!Number.isFinite(number) || (field.kind === "int" && !Number.isInteger(number)))
        return { problem: w.importNotNumber };
      return { value: fromInput(field, text) };
    }
    default:
      return { value: raw === cell ? text : raw };
  }
}
