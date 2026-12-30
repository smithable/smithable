import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";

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
