// What a value becomes when its field changes type (T5411), on a real SQLite database.
import { DatabaseSync } from "node:sqlite";
import { type FieldIR, SCALAR_TYPES, type ScalarType } from "@smithable/core";
import { expect, test } from "vitest";
import { convertedValue } from "./convert-values.js";

const field = (type: string): FieldIR =>
  ({
    name: "value",
    type: type.includes("|")
      ? { kind: "choice", values: type.split("|") }
      : { kind: "scalar", name: type as ScalarType },
  }) as FieldIR;
const db = new DatabaseSync(":memory:");
/** The stored value after the change; no column type, so nothing but the rule converts it. */
function becomes(from: string, to: string, value: string | number | null) {
  const sql = convertedValue(field(from), field(to), "`v`") ?? "`v`";
  const { v } = db.prepare(`SELECT ${sql} AS v FROM (SELECT ? AS v)`).get(value) as { v: unknown };
  return v;
}
const at = (iso: string) => Date.parse(iso);

test.each([
  [
    "int",
    { "8": 8, " 12 ": 12, "-3": -3, "007": 7 },
    ["many", "8.5", "1,000", "8 pcs", "", "-", "--3", "1e3", "1234567890123456"],
  ],
  [
    "decimal",
    { "8": 8, "3.25": 3.25, "-0.5": -0.5 },
    ["many", "3,25", "1.2.3", ".5", "5.", "", "1e3"],
  ],
  [
    "money",
    { "8": 800, "12.5": 1250, "0.29": 29, "-1.05": -105 },
    ["12.505", "€12", "12,50", "", "free"],
  ],
  ["bool", { true: 1, Yes: 1, "1": 1, false: 0, no: 0, "0": 0 }, ["maybe", "2", ""]],
  [
    "date",
    { "2026-12-25": "2026-12-25", "2028-02-29": "2028-02-29" },
    ["2026-02-30", "25.12.2026", "2026-13-01", "soon", "", "2026-12-25T10:00", "2026-1-5"],
  ],
  [
    "datetime",
    {
      "2026-12-25T10:30:00Z": at("2026-12-25T10:30:00Z"),
      "2026-12-25 10:30": at("2026-12-25T10:30:00Z"),
      "2026-12-25T10:30:00+02:00": at("2026-12-25T08:30:00Z"),
      "2026-12-25": at("2026-12-25T12:00:00Z"),
    },
    ["2026-02-30T10:00", "2026-12-25T27:00", "tomorrow", "", "2026-12-25T10:30 or so"],
  ],
  ["low|high", { low: "low", high: "high" }, ["Low", "mid", ""]],
] as const)("a text to %s keeps what is one and nothing else", (type, kept, cleared) => {
  for (const [value, stored] of Object.entries(kept))
    expect(becomes("text", type, value), value).toBe(stored);
  for (const value of cleared) expect(becomes("text", type, value), value).toBeNull();
});

test("a number keeps its amount, and is cleared where the new type cannot say it", () => {
  expect([
    becomes("int", "money", 5),
    becomes("money", "int", 500),
    becomes("money", "int", 550),
  ]).toEqual([500, 5, null]);
  expect([
    becomes("money", "decimal", 1250),
    becomes("decimal", "money", 12.5),
    becomes("decimal", "money", 0.29),
    becomes("decimal", "money", 1.005),
  ]).toEqual([12.5, 1250, 29, null]);
  expect([
    becomes("decimal", "int", 3),
    becomes("decimal", "int", 3.7),
    becomes("int", "bool", 1),
    becomes("int", "bool", 7),
  ]).toEqual([3, null, 1, null]);
  expect([
    becomes("int", "date", 5),
    becomes("int", "datetime", 5),
    becomes("datetime", "int", 5),
    becomes("bool", "money", 1),
  ]).toEqual([null, null, null, null]);
});

test("anything can be read as a text, also what an earlier change left in the wrong column", () => {
  const time = at("2026-12-25T10:30:00Z");
  expect([
    becomes("money", "string", 1250),
    becomes("datetime", "string", time),
    becomes("bool", "string", 0),
    becomes("int", "string", 8),
  ]).toEqual(["12.50", "2026-12-25T10:30:00Z", "false", "8"]);
  for (const type of ["int", "decimal", "money", "bool", "datetime"])
    expect(becomes(type, "string", "many"), type).toBe("many");
});

test("a day and a time, and one file and several", () => {
  expect(becomes("date", "datetime", "2026-12-25")).toBe(at("2026-12-25T12:00:00Z"));
  expect(becomes("datetime", "date", at("2026-12-25T10:30:00Z"))).toBe("2026-12-25");
  const file = '{"file":"a.webp"}';
  expect(becomes("picture", "pictures", file)).toBe(`[${file}]`);
  expect(becomes("pictures", "picture", `[${file},{"file":"b.webp"}]`)).toBe(file);
  expect([becomes("pictures", "picture", "[]"), becomes("text", "picture", "a.webp")]).toEqual([
    null,
    null,
  ]);
});

test("no value stays no value, and every pair of types has valid SQL", () => {
  const types = [...SCALAR_TYPES, "low|high"];
  for (const from of types)
    for (const to of types) expect(becomes(from, to, null), `${from} to ${to}`).toBeNull();
});
