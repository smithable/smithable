// What the app exports comes back in as it went out (T5005): the export's apostrophe against
// formulas is taken off by the import, and only that one.
import { expect, test, vi } from "vitest";
import { parseCsv } from "../../core/src/csv.js";

// csv-read.ts is core's csv.ts, copied into each app (scripts/embed.mjs).
vi.mock("./csv-read", () => import("../../core/src/csv.js"));

// The kit as the generated apps get it: template files, outside this package's build.
const csvPath: string = "../templates/src/kit/csv.ts";
const importPath: string = "../templates/src/kit/import.ts";
const { csvOf } = (await import(csvPath)) as {
  csvOf(ui: object, rows: Record<string, unknown>[]): string;
};
const { convertCell } = (await import(importPath)) as {
  convertCell(field: object, cell: string, lookup: () => undefined): { value: unknown };
};

const field = { name: "note", label: "Note", kind: "text", get: (r: { note: string }) => r.note };

/** The exported cell, and what the import stores from it. */
const roundTrip = (note: string) => {
  const cell = parseCsv(csvOf({ fields: [field] }, [{ note }]))[1]?.[0] ?? "";
  return { cell, value: convertCell(field, cell, () => undefined).value };
};

test.each([
  "=1+1",
  "+358 40 123 4567",
  "- call back",
  "@handle",
  "\tindented",
  "\rreturned",
  "  +123",
  "'+123",
  "''=A1",
  "'\ttab",
  "'  +123",
])("%j is exported with one apostrophe more and imported as it was", (text) => {
  expect(roundTrip(text)).toEqual({ cell: `'${text}`, value: text });
});

test.each(["-12.50", "'-12.50", "'abc", "'12", "plain"])(
  "%j is exported and imported as it is",
  (text) => {
    expect(roundTrip(text)).toEqual({ cell: text, value: text });
  },
);

test("an apostrophe that is not the cell's first character is the text's own", () => {
  expect(convertCell(field, "  '+123", () => undefined).value).toBe("'+123");
});
