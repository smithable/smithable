import { DatabaseSync } from "node:sqlite";
import { expect, test, vi } from "vitest";
import { Column, eq, idsWhere, type SQL, Table, withFold } from "./test-drizzle.js";

vi.mock("drizzle-orm", () => import("./test-drizzle.js"));

// The kit's where.ts, as the generated apps get it (a path the build does not follow).
const path: string = "../../adapter-tanstack/templates/src/kit/where.ts";
type Found = { id: number; title: string };
type Named = Record<string, { find: (text: string) => Found[]; titles: () => string[] }>;
const kit = (await import(path)) as {
  NoSuchValue: new () => Error;
  whereOf(fields: object, where: unknown, mine?: SQL, me?: string, named?: Named): SQL | undefined;
  whereFromQuery(query: URLSearchParams, reserved: string[]): Record<string, unknown>;
  wordsOf(search?: string): string[];
  aggregate(values: unknown[], how: string): number | null;
  oneNamed(found: Found[], text: string, what: string, titles?: () => string[]): Found;
  nearest(text: string, values: string[], n?: number): string[];
};

const database = new DatabaseSync(":memory:");
const matchPath: string = "../../adapter-tanstack/templates/src/kit/people-match.ts";
const { fold } = (await import(matchPath)) as { fold(text: string): string };
withFold(database, fold);
database.exec(`
  create table users (id text primary key, name text);
  insert into users values ('u1', 'Maja Berg'), ('u2', 'Olle Ek'), ('u3', 'Maja Lund');
  create table jobs (id integer primary key, title text, status text, urgent integer,
    hours real, price integer, due text, at integer, customer integer, person text);
`);
const add = database.prepare("insert into jobs values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
const at = (moment: string) => Date.parse(moment);
add.run(
  1,
  "Nordic Timber Oy",
  "open",
  1,
  10,
  500_000,
  "2026-10-01",
  at("2026-10-01T00:00:00Z"),
  7,
  "u1",
);
add.run(
  2,
  "Harbour 50%",
  "sent",
  0,
  12.5,
  500_001,
  "2026-10-02",
  at("2026-10-01T23:59:59.999Z"),
  8,
  "u2",
);
add.run(3, "Mill_house", "done", 0, 20, 700_000, "2026-10-03", at("2026-10-02T00:00:00Z"), 9, "u3");

const column = (name: string) => new Column("jobs", name);
const fields = {
  title: { kind: "text", column: column("title") },
  status: { kind: "choice", column: column("status"), values: ["open", "sent", "done"] },
  urgent: { kind: "bool", column: column("urgent") },
  hours: { kind: "number", column: column("hours") },
  price: { kind: "money", column: column("price") },
  due: { kind: "date", column: column("due") },
  at: { kind: "instant", column: column("at") },
  customer: { kind: "reference", column: column("customer") },
  person: {
    kind: "reference",
    column: column("person"),
    title: { table: new Table("users"), column: new Column("users", "name") },
  },
};
const mine = eq(column("person"), "u1");
const found = (where: unknown, me?: string, named?: Named) =>
  idsWhere(database, "jobs", kit.whereOf(fields, where, mine, me, named));

test("nothing asked is no condition", () => {
  expect(kit.whereOf(fields, undefined)).toBeUndefined();
  expect(kit.whereOf(fields, null)).toBeUndefined();
  expect(found({})).toEqual([1, 2, 3]);
});

test("from and to are in a range, over and under are not", () => {
  expect(found({ hours: { from: 10, to: 12.5 } })).toEqual([1, 2]);
  expect(found({ hours: { over: 10 } })).toEqual([2, 3]);
  expect(found({ hours: { under: 20 } })).toEqual([1, 2]);
  expect(found({ hours: { over: 10, under: 20 } })).toEqual([2]);
  expect(found({ due: { from: "2026-10-02", to: "2026-10-03" } })).toEqual([2, 3]);
  expect(found({ due: { over: "2026-10-02" } })).toEqual([3]);
  expect(found({ due: { under: "2026-10-02" } })).toEqual([1]);
  // A side left empty is open, as a query's "10.." has it.
  expect(found({ hours: { from: 12.5, to: "" } })).toEqual([2, 3]);
  expect(found({ hours: { from: "", to: 12.5 } })).toEqual([1, 2]);
});

test("an amount is asked for in the currency's units and compared in cents", () => {
  expect(found({ price: 5000 })).toEqual([1]);
  expect(found({ price: "5000,01" })).toEqual([2]);
  expect(found({ price: { over: 5000 } })).toEqual([2, 3]);
  expect(found({ price: { from: 5000, to: 5000.01 } })).toEqual([1, 2]);
  expect(found({ hours: "12,5" })).toEqual([2]);
});

test("a day of a date and time runs from its first to its last millisecond", () => {
  expect(found({ at: { from: "2026-10-01", to: "2026-10-01" } })).toEqual([1, 2]);
  expect(found({ at: { over: "2026-10-01" } })).toEqual([3]);
  expect(found({ at: { under: "2026-10-02" } })).toEqual([1, 2]);
  expect(found({ at: { under: "2026-10-01" } })).toEqual([]);
  expect(found({ at: "2026-10-02T00:00:00Z" })).toEqual([3]);
});

test("a choice is one of its values, or any of several", () => {
  expect(found({ status: "sent" })).toEqual([2]);
  expect(found({ status: "open" })).toEqual([1]);
  expect(found({ status: ["open", "done"] })).toEqual([1, 3]);
  expect(found({ status: "open, sent" })).toEqual([1, 2]);
  expect(() => found({ status: "open,lost" })).toThrow(
    new Error('"status" is one of open, sent, done; not "lost".'),
  );
  expect(() => found({ status: "lost" })).toThrow(kit.NoSuchValue);
});

test("yes or no, in both ways of writing it; one left empty is no (T5322)", () => {
  const asked = (where: object) => {
    database.exec("insert into jobs (id, title) values (4, 'Not said')");
    try {
      return found(where);
    } finally {
      database.exec("delete from jobs where id = 4");
    }
  };
  expect(asked({ urgent: false })).toEqual([2, 3, 4]);
  expect(asked({ urgent: "false" })).toEqual([2, 3, 4]);
  expect(asked({ urgent: true })).toEqual([1]);
  // A required one is never empty, and is compared plainly.
  const required = {
    urgent: { kind: "bool", column: new Column("jobs", "urgent", undefined, true) },
  };
  expect(kit.whereOf(required, { urgent: false })?.text).toBe('"jobs"."urgent" = ?');
  expect(found({ urgent: true })).toEqual([1]);
  expect(found({ urgent: "true" })).toEqual([1]);
  expect(found({ urgent: false })).toEqual([2, 3]);
  expect(found({ urgent: "false" })).toEqual([2, 3]);
  expect(() => found({ urgent: "yes" })).toThrow('"urgent" is true or false.');
});

test("a text is found by a part of it, whatever the case, and its signs are no wildcards", () => {
  expect(found({ title: "nordic TIMBER" })).toEqual([1]);
  expect(found({ title: "%" })).toEqual([2]);
  expect(found({ title: "_" })).toEqual([3]);
  expect(found({ title: "\\" })).toEqual([]);
});

test("a text is found by small and by capital letters, also those beyond A to Z", () => {
  database.exec(`
    insert into jobs (id, title) values (11, 'Åsa Lind'), (12, 'Örjan Berg'), (13, 'Ämma Nyman');
  `);
  try {
    // As written, in small, in capitals, and with the letter and its dots or ring sent apart.
    for (const [written, id] of [
      ["Åsa", 11],
      ["Örjan", 12],
      ["Ämma", 13],
    ] as const)
      for (const asked of [
        written,
        written.toLowerCase(),
        written.toUpperCase(),
        written.normalize("NFD"),
      ])
        expect(found({ title: asked }), asked).toEqual([id]);
  } finally {
    database.exec("delete from jobs where id > 10");
  }
});

test("mine is the caller's own records, and only when it is asked for", () => {
  expect(found({ mine: true })).toEqual([1]);
  expect(found({ mine: "true" })).toEqual([1]);
  expect(found({ mine: false })).toEqual([1, 2, 3]);
  expect(found({ mine: true, status: "sent" })).toEqual([]);
  expect(() => kit.whereOf(fields, { mine: true })).toThrow("These records have no owner");
});

test("a reference is given by id, as me, or by a person's name to someone signed in", () => {
  expect(found({ customer: 7 })).toEqual([1]);
  expect(found({ customer: "8,9" })).toEqual([2, 3]);
  expect(found({ person: "me" }, "u2")).toEqual([2]);
  expect(found({ person: "me" })).toEqual([]);
  expect(found({ person: "maja" }, "u2")).toEqual([1, 3]);
  // A visitor learns nothing from a name, and a record without a title has none to go by.
  expect(() => found({ person: "maja" })).toThrow('"person" is given by the record\'s id');
  expect(() => found({ customer: "Nordic" }, "u2")).toThrow(
    '"customer" is given by the record\'s id',
  );
});

test("another record's title is looked up among those the viewer may read", () => {
  const customers = [
    { id: 7, title: "Nordic Timber" },
    { id: 8, title: "Nordic Timber Export" },
    { id: 9, title: "Harbour" },
  ];
  const named: Named = {
    customer: {
      find: (text) => customers.filter((c) => c.title.toLowerCase().includes(text.toLowerCase())),
      titles: () => customers.map((c) => c.title),
    },
  };
  expect(found({ customer: "harb" }, undefined, named)).toEqual([3]);
  expect(found({ customer: ["nordic timber", 9] }, undefined, named)).toEqual([1, 3]);
  expect(() => found({ customer: "nordic" }, undefined, named)).toThrow(
    '"nordic" fits several: Nordic Timber (7), Nordic Timber Export (8).',
  );
  expect(() => found({ customer: "Harbor" }, undefined, named)).toThrow("The nearest: Harbour");
});

test("what a where cannot mean is refused, never left out", () => {
  expect(() => found("open")).toThrow('"where" is an object');
  expect(() => found(["open"])).toThrow('"where" is an object');
  expect(() => found({ colour: "red" })).toThrow('There is no field "colour" to filter by.');
  // A name every object has is no field either.
  expect(() => found({ constructor: "x" })).toThrow('There is no field "constructor"');
  expect(() => found({ hours: "many" })).toThrow('"hours" is a number');
  expect(() => found({ due: "tomorrow" })).toThrow('"due" is a date');
  expect(() => found({ due: 20261001 })).toThrow('"due" is a date');
  for (const [name, kind] of [
    ["title", "a text"],
    ["status", "one of open, sent, done"],
    ["urgent", "yes or no"],
    ["customer", "a record, by its id or its title"],
  ] as const)
    expect(() => found({ [name]: { from: 1 } }), name).toThrow(
      `"${name}" is ${kind}, not a number or a date: it takes no range.`,
    );
});

test("a query's values: a range, or as written, without the reserved names", () => {
  const query = new URLSearchParams("hours=10..20&due=2026-10-01..&status=open,sent&limit=5");
  expect(kit.whereFromQuery(query, ["limit"])).toEqual({
    hours: { from: "10", to: "20" },
    due: { from: "2026-10-01", to: "" },
    status: "open,sent",
  });
});

test("a search's words are its letters and digits", () => {
  expect(kit.wordsOf("Ship's Lamp, Åbo 12")).toEqual(["ship", "s", "lamp", "åbo", "12"]);
  expect(kit.wordsOf(undefined)).toEqual([]);
});

test("a sum, average, smallest and largest count only the numbers", () => {
  const values = [4, 1, "9", Number.NaN, 7];
  expect(kit.aggregate(values, "count")).toBe(3);
  expect(kit.aggregate(values, "sum")).toBe(12);
  expect(kit.aggregate(values, "average")).toBe(4);
  expect(kit.aggregate(values, "smallest")).toBe(1);
  expect(kit.aggregate(values, "largest")).toBe(7);
  expect(kit.aggregate([null], "sum")).toBeNull();
  // One without a value leaves the sum and the average without one; the rest look at the others.
  expect(kit.aggregate([...values, null], "sum")).toBeNull();
  expect(kit.aggregate([...values, null], "average")).toBeNull();
  expect(kit.aggregate([...values, null], "largest")).toBe(7);
  expect(kit.aggregate([...values, null], "count")).toBe(3);
  expect(kit.aggregate([null], "count")).toBe(0);
});

test("a name is its one exact record, else the only one that fits", () => {
  const [lamp, lamps] = [
    { id: 1, title: "Lamp" },
    { id: 2, title: "Lamp stand" },
  ];
  expect(kit.oneNamed([lamp, lamps], "lamp", "product")).toBe(lamp);
  expect(kit.oneNamed([lamps], "lamp", "product")).toBe(lamps);
  expect(() => kit.oneNamed([lamp, { ...lamp, id: 3 }], "lamp", "product")).toThrow("fits several");
  expect(() => kit.oneNamed([], "lamp", "product")).toThrow(kit.NoSuchValue);
});

test("the nearest values come closest first, by the whole or by their beginning", () => {
  const values = ["Website outage", "Invoice", "Wedsite", "Website", "Website"];
  expect(kit.nearest("Website", values)).toEqual(["Website", "Website outage", "Wedsite"]);
  expect(kit.nearest("Website", values, 1)).toEqual(["Website"]);
  expect(kit.nearest("invoise", values, 1)).toEqual(["Invoice"]);
  // Every letter left out, added or changed counts, up to the last one.
  expect(kit.nearest("lamp", ["lam", "lamp"])).toEqual(["lamp", "lam"]);
  expect(kit.nearest("lamps", ["la", "lamp"])).toEqual(["lamp", "la"]);
  expect(kit.nearest("lam", ["alamos", "ham"])).toEqual(["ham", "alamos"]);
  expect(kit.nearest("x", ["abcdefgh", "xy"])).toEqual(["xy", "abcdefgh"]);
  // One that only begins with the text is as near as one letter changed.
  expect(kit.nearest("web", ["Web page", "Deb"])).toEqual(["Deb", "Web page"]);
});
