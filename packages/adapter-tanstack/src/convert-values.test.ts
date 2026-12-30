// What a value becomes when its field changes type (T5411), on a real SQLite database.
import { DatabaseSync } from "node:sqlite";
import { type FieldIR, SCALAR_TYPES, type ScalarType } from "@smithable/core";
import { expect, test } from "vitest";
import { convertedValue, valueCheck } from "./convert-values.js";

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

const COLUMN: Record<string, string> = {
  int: "integer",
  money: "integer",
  bool: "integer",
  datetime: "integer",
  decimal: "real",
};
/**
 * Which of the values a published app finds lost, and which a required field is left without: each
 * in a record of its own, in columns as the app has them, converted as the migration does it.
 */
function judged(
  from: string,
  to: string,
  values: (string | number | null)[],
  { required, fill, unique }: { required?: boolean; fill?: string | number; unique?: true } = {},
) {
  const check = valueCheck(field(from), {
    ...field(to),
    required: !!required && fill === undefined,
  });
  if (!check) return undefined;
  const app = new DatabaseSync(":memory:");
  app.exec(
    `CREATE TABLE a (id integer primary key, v ${COLUMN[from] ?? "text"}); CREATE TABLE b (id integer primary key, v ${COLUMN[to] ?? "text"})`,
  );
  for (const value of values) app.prepare("INSERT INTO a (v) VALUES (?)").run(value);
  const rule = convertedValue(field(from), field(to), '"v"') ?? '"v"';
  const one = unique
    ? `CASE WHEN row_number() OVER (PARTITION BY ${rule} ORDER BY id) = 1 THEN ${rule} END`
    : rule;
  const given = typeof fill === "string" ? `'${fill}'` : fill;
  app.exec(
    `INSERT INTO b SELECT id, ${fill === undefined ? one : `coalesce(${one}, ${given})`} FROM a`,
  );
  const where = (condition: string) =>
    app
      .prepare(
        `SELECT "was" FROM (SELECT a.id, a.v AS "was", b.v AS "now" FROM a JOIN b ON a.id = b.id) WHERE ${condition} ORDER BY id`,
      )
      .all()
      .map(({ was }) => was);
  return { lost: where(check.lost), ...(check.without ? { without: where(check.without) } : {}) };
}

test.each([
  [
    "text",
    "int",
    ["8", " 12 ", "-3", "0", "many", "007", "-07", "8.5", "", "  ", null],
    ["many", "007", "-07", "8.5"],
  ],
  ["text", "decimal", ["3.25", "8", "0.5", "0", "08.5", "3,25"], ["08.5", "3,25"]],
  ["text", "money", ["12.5", "12.50", "0", "012", "free"], ["012", "free"]],
  ["text", "bool", ["Yes", "0", "false", "maybe"], ["maybe"]],
  ["text", "date", ["2026-12-25", "soon"], ["soon"]],
  [
    "text",
    "datetime",
    [
      "2026-12-25",
      "2026-12-25 10:30",
      "2026-12-25T10:30:00.000Z",
      "2026-12-25T10:30:00.250Z",
      "later",
    ],
    ["2026-12-25T10:30:00.250Z", "later"],
  ],
  ["text", "low|high", ["low", "mid", ""], ["mid"]],
  ["low|7|08", "int", ["low", "7", "08"], ["low", "08"]],
  ["int", "bool", [0, 1, 2, null], [2]],
  ["int", "money", [0, 8], []],
  ["int", "text", [0, 8], []],
  ["int", "date", [0, 8, null], [0, 8]],
  ["decimal", "int", [0, 8, 8.5], [8.5]],
  ["decimal", "money", [0, 0.29, 1.005], [1.005]],
  ["decimal", "text", [0, 8, 0.1, 1.2345678901234567], []],
  ["money", "int", [0, 500, 550], [550]],
  ["money", "decimal", [0, 1250], []],
  ["money", "text", [0, 1250], []],
  ["bool", "text", [0, 1], []],
  ["bool", "date", [0, 1], [0, 1]],
  ["date", "datetime", ["2026-12-25"], []],
  [
    "datetime",
    "date",
    [at("2026-12-25T12:00:00Z"), at("2026-12-25T10:30:00Z")],
    [at("2026-12-25T10:30:00Z")],
  ],
  [
    "datetime",
    "text",
    [at("2026-12-25T10:30:00Z"), at("2026-12-25T10:30:00.250Z")],
    [at("2026-12-25T10:30:00.250Z")],
  ],
  ["picture", "pictures", ['{"file":"a"}', null], []],
  [
    "files",
    "file",
    ["[]", '[{"file":"a"}]', '[{"file":"a"},{"file":"b"}]'],
    ['[{"file":"a"},{"file":"b"}]'],
  ],
] as [string, string, (string | number | null)[], (string | number)[]][])(
  "from %s to %s, a published app finds what is lost and nothing else",
  (from, to, values, lost) => {
    expect(judged(from, to, values)).toEqual({ lost });
  },
);

test("a default in a value's place is a loss, and in the place of nothing is none", () => {
  // Even where the default is what another value would have become.
  expect(judged("text", "int", ["5", "many", "", null], { required: true, fill: 5 })).toEqual({
    lost: ["many"],
  });
  expect(judged("text", "low|high", ["low", "mid"], { required: true, fill: "low" })).toEqual({
    lost: ["mid"],
  });
});

test("a required field with nothing to put in it is left without, whatever is agreed to", () => {
  expect(judged("text", "int", ["8", "many", "", null], { required: true })).toEqual({
    lost: ["many"],
    without: ["many"],
  });
});

test("of two records that come to share a value only one may have, the other's is lost", () => {
  expect(judged("text", "int", ["1", "2", " 1"], { unique: true })).toEqual({ lost: [" 1"] });
});

test("values that stay as they are stored need no check", () => {
  for (const [from, to] of [
    ["string", "text"],
    ["low|high", "text"],
    ["low|high", "low|mid"],
    ["bool", "int"],
  ])
    expect(judged(from as string, to as string, [])).toBeUndefined();
});
