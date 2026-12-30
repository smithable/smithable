import { DatabaseSync } from "node:sqlite";
import { expect, test, vi } from "vitest";
import { Column, idsWhere, type SQL, Table, withFold } from "./test-drizzle.js";

vi.mock("drizzle-orm", () => import("./test-drizzle.js"));

// The kit's search.ts, as the generated apps get it (a path the build does not follow).
const path: string = "../../adapter-tanstack/templates/src/kit/search.ts";
const kit = (await import(path)) as {
  contains(columns: Column[], text: string): SQL | undefined;
  relatedContains(reference: Column, table: Table, columns: Column[], text: string): SQL;
};

const database = new DatabaseSync(":memory:");
const matchPath: string = "../../adapter-tanstack/templates/src/kit/people-match.ts";
const { fold } = (await import(matchPath)) as { fold(text: string): string };
withFold(database, fold);
// Both tables have an id and a name, as an app's have.
database.exec(`
  create table customers (id integer primary key, name text, city text);
  insert into customers values (11, 'Nordic Timber', 'Åbo'), (12, 'Harbour 50%', 'Timbuktu'), (13, 'Mill_house', 'Oslo');
  create table orders (id integer primary key, name text, note text, customer integer);
  insert into orders values
    (1, 'Lamp', 'by boat', 12),
    (2, 'Rope 100%', 'a lamp too', 11),
    (3, 'Sail_cloth', 'back\\slash', 13),
    (4, 'Nordic Timber', 'none', null);
`);
const [name, note, customer] = ["name", "note", "customer"].map((c) => new Column("orders", c)) as [
  Column,
  Column,
  Column,
];
const found = (columns: Column[], text: string) =>
  idsWhere(database, "orders", kit.contains(columns, text));

test("a text is found in any of the columns, whatever its case", () => {
  expect(found([name, note], "LAMP")).toEqual([1, 2]);
  expect(found([name], "lamp")).toEqual([1]);
  expect(found([name, note], "anchor")).toEqual([]);
  expect(kit.contains([], "lamp")).toBeUndefined();
});

test("the signs a search has for itself are looked for as written", () => {
  expect(found([name, note], "%")).toEqual([2]);
  expect(found([name, note], "_")).toEqual([3]);
  expect(found([name, note], "\\")).toEqual([3]);
});

test("a record is found by the text of the one it points to, never by its own", () => {
  const customers = new Table("customers");
  const [title, city] = [new Column("customers", "name"), new Column("customers", "city")];
  const related = (columns: Column[], text: string) =>
    idsWhere(database, "orders", kit.relatedContains(customer, customers, columns, text));
  // Order 4 has the name itself and points to no one.
  expect(related([title], "nordic")).toEqual([2]);
  expect(related([title, city], "timb")).toEqual([1, 2]);
  expect(related([title], "%")).toEqual([1]);
  expect(related([title], "_")).toEqual([3]);
});

test("a name is found by small and by capital letters, whatever its first letter", () => {
  database.exec(`
    create table members (id integer primary key, name text);
    insert into members values (1, 'Åsa Lind'), (2, 'Örjan Berg'), (3, 'Ämma Nyman'), (4, 'Eva Ek'), (5, null);
    create table loans (id integer primary key, member integer);
    insert into loans values (1, 3), (2, 1), (3, 2), (4, 4), (5, 5), (6, null);
  `);
  const name = new Column("members", "name");
  const own = (text: string) => idsWhere(database, "members", kit.contains([name], text));
  const related = (text: string) =>
    idsWhere(
      database,
      "loans",
      kit.relatedContains(new Column("loans", "member"), new Table("members"), [name], text),
    );
  // As written, in small, in capitals, and with the letter and its dots or ring sent apart.
  for (const [written, member, loan] of [
    ["Åsa", 1, 2],
    ["Örjan", 2, 3],
    ["Ämma", 3, 1],
  ] as const)
    for (const text of [
      written,
      written.toLowerCase(),
      written.toUpperCase(),
      written.toLowerCase().normalize("NFD"),
    ]) {
      expect(own(text), text).toEqual([member]);
      expect(related(text), text).toEqual([loan]);
    }
  // Another letter is another letter: "asa" is not "Åsa".
  expect(own("asa")).toEqual([]);
});
