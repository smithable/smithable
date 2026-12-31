import { DatabaseSync } from "node:sqlite";
import { expect, test, vi } from "vitest";

vi.mock("../templates/src/kit/refusal", () => ({ BadInput: Error }));

vi.mock("drizzle-orm", () => {
  const chunk = (value: string | { name: string }) =>
    typeof value === "string" ? value : value.name;
  return {
    asc: (value: string | { name: string }) => `${chunk(value)} asc`,
    desc: (value: string | { name: string }) => `${chunk(value)} desc`,
    gt: () => undefined,
    gte: () => undefined,
    lt: () => undefined,
    lte: () => undefined,
    sql: (parts: TemplateStringsArray, ...values: (string | { name: string })[]) =>
      String.raw({ raw: parts }, ...values.map(chunk)),
  };
});

test("empty values stay last when sorting records in either direction", async () => {
  const path: string = "../templates/src/kit/model.ts";
  const { sortRows } = (await import(path)) as {
    sortRows<R extends Record<string, unknown>>(
      rows: R[],
      field: string,
      descending?: boolean,
    ): R[];
  };
  const rows = [
    { id: 1, name: "" },
    { id: 2, name: "Alpha" },
    { id: 3, name: null },
    { id: 4, name: "Zulu" },
  ];
  expect(sortRows(rows, "name").map((row) => row.id)).toEqual([2, 4, 1, 3]);
  expect(sortRows(rows, "name", true).map((row) => row.id)).toEqual([4, 2, 1, 3]);
  expect(rows.map((row) => row.id)).toEqual([1, 2, 3, 4]);
});

test("SQLite sorts Swedish names once across pages with stable ties", async () => {
  const path: string = "../templates/src/kit/people-match.ts";
  const { sortKey } = (await import(path)) as { sortKey(value: string, language: string): string };
  using db = new DatabaseSync(":memory:");
  db.function("sort_key", { deterministic: true }, (value, language) =>
    value === null ? null : sortKey(String(value), String(language)),
  );
  db.exec("create table names (id integer primary key, name text)");
  const insert = db.prepare("insert into names (name) values (?)");
  const names = ["Örjan", "åke", "Zoe", "Ämma", "Åsa", "anna 10", "Anna 2"];
  for (let i = 0; i < 63; i++) insert.run(names[i % names.length] as string);
  const page = db.prepare(
    "select id, name from names order by sort_key(name, 'sv'), id desc limit 15 offset ?",
  );
  const rows = [0, 15, 30, 45, 60].flatMap((offset) => page.all(offset));
  expect(new Set(rows.map((row) => row.id)).size).toBe(63);
  expect([...new Set(rows.map((row) => row.name))]).toEqual([
    "Anna 2",
    "anna 10",
    "Zoe",
    "åke",
    "Åsa",
    "Ämma",
    "Örjan",
  ]);
  expect(sortKey("a\u030ake", "sv")).toBe(sortKey("Åke", "sv"));
});

test("date sorts in lists and queries keep blanks together at the end of paged results", async () => {
  const conditionPath: string = "../templates/src/kit/condition.ts";
  const filterPath: string = "../templates/src/kit/filter.ts";
  type Columns = Record<string, { name: string; dataType: string }>;
  const { sortOf } = (await import(conditionPath)) as {
    sortOf(columns: Columns, sort: string, dates: string[]): string;
  };
  const { orderOf } = (await import(filterPath)) as {
    orderOf(columns: Columns, sort: string, language: string | undefined, dates: string[]): string;
  };
  using db = new DatabaseSync(":memory:");
  db.exec(`
    create table records (id integer primary key, due text, starts integer);
    insert into records values
      (1, null, null), (2, '2026-01-01', -1000), (3, '2026-12-01', 1000),
      (4, '', null), (5, '2026-01-01', -1000), (6, null, null);
  `);
  const columns = {
    due: { name: "due", dataType: "string" },
    starts: { name: "starts", dataType: "date" },
  };
  const dates = Object.keys(columns);
  for (const name of dates) {
    for (const [prefix, expected] of [
      ["", [5, 2, 3, 6, 4, 1]],
      ["-", [3, 5, 2, 6, 4, 1]],
    ] as const) {
      for (const order of [
        orderOf(columns, `${prefix}${name}`, "en", dates),
        orderOf(columns, `${prefix}${name}`, undefined, dates),
        sortOf(columns, `${prefix}${name}`, dates),
      ]) {
        const page = db.prepare(
          `select id from records order by ${order}, id desc limit 2 offset ?`,
        );
        expect([0, 2, 4].flatMap((offset) => page.all(offset).map((row) => row.id))).toEqual(
          expected,
        );
      }
    }
  }
});
