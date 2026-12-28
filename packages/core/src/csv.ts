// Reading a CSV file: the one reader, and the one rule for the export's apostrophe, which core's
// importRecords uses and which every generated app has a copy of as src/kit/csv-read.ts
// (scripts/embed.mjs copies it), so a file reads the same in Studio, on the command line and in an
// app's Import: its cells, and the records it names. Pure, with no imports, for that reason.

/**
 * Whether the export writes an apostrophe before this text: it starts like a formula, even after
 * spaces, or with a tab or return. A number stays a number (-12.50). Apostrophes already there do
 * not count, so the import can take exactly the added one off again.
 */
export function guarded(text: string): boolean {
  const rest = text.replace(/^'+/, "");
  return (
    !/^-?\d+(\.\d+)?$/.test(rest) && (/^[\t\r]/.test(rest) || /^[=+\-@]/.test(rest.trimStart()))
  );
}

/** A cell of an exported file as the text it was: cell()'s apostrophe taken off. */
export function unguard(text: string): string {
  return text.startsWith("'") && guarded(text.slice(1)) ? text.slice(1) : text;
}

/** A record a file may name: by its whole name as the app writes it, or by its title field alone. */
export interface Named {
  id: number;
  name: string;
  title?: string | null;
}

/**
 * Finds the records a text names, by their ids: more than one when several have the name. The whole
 * name goes first and the title alone after it, each as written and then whatever the case and the
 * spaces (a number's groups are kept together by a space that no keyboard types).
 */
export function finder(records: Named[]): (text: string) => number[] {
  const steps = (["name", "title"] as const).flatMap((key) =>
    [(s: string) => s.trim(), (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase()].map(
      (read) => {
        const ids = new Map<string, number[]>();
        for (const record of records) {
          const text = read(record[key] ?? "");
          const same = ids.get(text);
          if (same) same.push(record.id);
          else if (text) ids.set(text, [record.id]);
        }
        return (text: string) => ids.get(read(text));
      },
    ),
  );
  return (text) => {
    for (const step of steps) {
      const found = step(text);
      if (found) return found;
    }
    return [];
  };
}

/** The rows of a CSV file (RFC 4180: quotes, doubled quotes, line breaks in quotes; ";" too). */
export function parseCsv(text: string): string[][] {
  const body = text.replace(/^﻿/, "");
  const firstLine = body.slice(0, body.search(/\r?\n|$/));
  // A spreadsheet set to a decimal comma writes ";" between columns.
  const separator =
    (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quoted) {
      if (c === '"' && body[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === separator) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && body[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  // Blank lines (a trailing newline, an empty row at the end) are no records.
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}
