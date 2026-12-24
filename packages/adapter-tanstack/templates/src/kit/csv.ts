// Smithable app kit: a list as a CSV file (Export CSV): the model's fields by their labels,
// values as a spreadsheet reads them (amounts as decimals, dates and times as ISO in the app's time zone, a reference
// by its record's title, a choice by its label), nothing a picture or document field holds.
import type { RecordUi, Row } from "./model";
import { w } from "./words";
import { isoIn, wallTime } from "./zoned";

const SKIPPED = new Set(["picture", "pictures", "file", "files"]);

/**
 * Whether the export writes an apostrophe before this text: it starts like a formula, even after
 * spaces, or with a tab or return. A number stays a number (-12.50). Apostrophes already there do
 * not count, so the import can take exactly the added one off again.
 */
function guarded(text: string): boolean {
  const rest = text.replace(/^'+/, "");
  return (
    !/^-?\d+(\.\d+)?$/.test(rest) && (/^[\t\r]/.test(rest) || /^[=+\-@]/.test(rest.trimStart()))
  );
}

/** A cell of an exported file as the text it was: cell()'s apostrophe taken off. */
export function unguard(text: string): string {
  return text.startsWith("'") && guarded(text.slice(1)) ? text.slice(1) : text;
}

/** One cell: quoted when it must be, and never read as a formula by a spreadsheet. */
export function cell(value: unknown): string {
  let text = value == null ? "" : String(value);
  if (guarded(text)) text = `'${text}`;
  return /[",\r\n;]/.test(text) || text !== text.trim() ? `"${text.replace(/"/g, '""')}"` : text;
}

/** A field's value as the CSV gives it. */
function fieldValue<R extends Row>(
  field: RecordUi<R>["fields"][number],
  row: R,
  timeZone?: string,
): unknown {
  const value = field.get(row);
  if (value === null || value === undefined || value === "") return "";
  switch (field.kind) {
    case "money":
      return (Number(value) / 100).toFixed(2);
    case "datetime":
      return value instanceof Date ? isoIn(value, timeZone) : String(value);
    case "bool":
      return value ? w.yes : w.no;
    case "choice":
      return field.choices?.find((c) => c.value === value)?.label ?? value;
    default:
      return value;
  }
}

/** The rows as CSV text, a header line first; with a BOM so spreadsheets read it as UTF-8. */
export function csvOf<R extends Row>(ui: RecordUi<R>, rows: R[], timeZone?: string): string {
  const fields = ui.fields.filter((f) => !SKIPPED.has(f.kind));
  // What the server worked out is kept: a total's related records are not here to add up again.
  const shown = ui.compute ? rows.map((row) => ({ ...ui.compute?.(row), ...row }) as R) : rows;
  const lines = [
    fields.map((f) => cell(f.label)).join(","),
    ...shown.map((row) => fields.map((f) => cell(fieldValue(f, row, timeZone))).join(",")),
  ];
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/** The file's name, e.g. customers-2026-11-03.csv; cut at the cap, customers-2026-11-03-10000-of-14200.csv. */
export function csvName(
  page: string,
  timeZone?: string,
  cut?: { shown: number; total: number },
  now = new Date(),
): string {
  const name = `${page}-${wallTime(now, timeZone).slice(0, 10)}`;
  return cut ? `${name}-${cut.shown}-of-${cut.total}.csv` : `${name}.csv`;
}

/** Saves the text as a file in the browser, e.g. customers.csv. */
export function download(name: string, text: string, type = "text/csv;charset=utf-8"): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
