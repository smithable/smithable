import { DatabaseSync } from "node:sqlite";
import { expect, test, vi } from "vitest";
import { Column, eq, idsWhere, type SQL } from "./test-drizzle.js";

vi.mock("drizzle-orm", () => import("./test-drizzle.js"));

// The kit's condition.ts, as the generated apps get it (a path the build does not follow).
const path: string = "../../adapter-tanstack/templates/src/kit/condition.ts";
const kit = (await import(path)) as {
  conditionOf(columns: Record<string, Column>, where?: object, mine?: SQL): SQL | undefined;
  limitOf(limit?: number): number | undefined;
  sortOf(columns: Record<string, Column>, sort?: string): SQL | undefined;
};

const database = new DatabaseSync(":memory:");
database.exec(`
  create table orders (id integer primary key, status text, total integer, startsAt integer, paid integer);
  insert into orders values
    (1, 'open', 30, ${Date.parse("2026-10-05T09:00:00Z")}, 0),
    (2, 'sent', 20, ${Date.parse("2026-10-05T10:00:00Z")}, 1),
    (3, null, 10, ${Date.parse("2026-10-05T11:00:00Z")}, 0);
`);
const columns = {
  status: new Column("orders", "status", ["open", "sent"]),
  total: new Column("orders", "total"),
  startsAt: new Column("orders", "startsAt"),
  paid: new Column("orders", "paid"),
};
const found = (where?: object, mine?: SQL) =>
  idsWhere(database, "orders", kit.conditionOf(columns, where, mine));

test("a value, any of several, none, a moment, and all of what is asked for", () => {
  expect(found()).toEqual([1, 2, 3]);
  expect(found({ status: "open" })).toEqual([1]);
  expect(found({ status: ["open", "sent"] })).toEqual([1, 2]);
  expect(found({ status: [] })).toEqual([]);
  expect(found({ status: null })).toEqual([3]);
  expect(found({ paid: false })).toEqual([1, 3]);
  expect(found({ startsAt: new Date("2026-10-05T10:00:00Z") })).toEqual([2]);
  expect(found({ paid: false, total: 10 })).toEqual([3]);
});

test("a yes/no left empty is no, and is still found by itself (T5322)", () => {
  database.exec("insert into orders (id, status) values (4, 'open')");
  try {
    expect(found({ paid: false })).toEqual([1, 3, 4]);
    expect(found({ paid: [false] })).toEqual([1, 3, 4]);
    expect(found({ paid: [true, false] })).toEqual([1, 2, 3, 4]);
    expect(found({ paid: true })).toEqual([2]);
    expect(found({ paid: null })).toEqual([4]);
    expect(found({ paid: false, status: "open" })).toEqual([1, 4]);
  } finally {
    database.exec("delete from orders where id = 4");
  }
  // A required one is never empty, and is compared plainly.
  const paid = new Column("orders", "paid", undefined, true);
  expect(kit.conditionOf({ paid }, { paid: false })?.text).toBe('"orders"."paid" = ?');
});

test("from and to are in a range, over and under are not", () => {
  expect(found({ total: { from: 20 } })).toEqual([1, 2]);
  expect(found({ total: { to: 20 } })).toEqual([2, 3]);
  expect(found({ total: { over: 20 } })).toEqual([1]);
  expect(found({ total: { under: 20 } })).toEqual([3]);
  expect(found({ total: { over: 10, to: 20 } })).toEqual([2]);
  expect(found({ startsAt: { over: new Date("2026-10-05T10:00:00Z") } })).toEqual([3]);
});

test("mine is the caller's own records, and a field like any other without an owner", () => {
  const mine = eq(columns.total, 20);
  expect(found({ mine: true }, mine)).toEqual([2]);
  expect(() => found({ mine: true })).toThrow('There is no field "mine"');
  expect(() => found({ mine: false }, mine)).toThrow('There is no field "mine"');
});

test("what would answer with more than was asked for is refused", () => {
  expect(() => found({ status: undefined })).toThrow('"status" is given no value');
  expect(() => found({ colour: "red" })).toThrow('There is no field "colour" to look by.');
  expect(() => found({ constructor: "x" })).toThrow('There is no field "constructor"');
  expect(() => found({ status: "lost" })).toThrow('"status" is one of open, sent; not "lost".');
  expect(() => found({ status: ["open", "lost"] })).toThrow('not "lost"');
  expect(() => found({ total: {} })).toThrow("none is given");
  for (const range of [{ above: 1 }, { from: undefined }, { from: null }, { constructor: 1 }])
    expect(() => found({ total: range })).toThrow("with values");
});

test("a limit is a whole number from nought, or none", () => {
  expect(kit.limitOf(undefined)).toBeUndefined();
  expect(kit.limitOf(0)).toBe(0);
  expect(kit.limitOf(25)).toBe(25);
  for (const limit of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])
    expect(() => kit.limitOf(limit)).toThrow('"limit" is a whole number');
});

test("the order is by a field there is, down with a minus", () => {
  const sorted = (sort?: string) =>
    idsWhere(database, "orders", undefined, kit.sortOf(columns, sort));
  expect(sorted("total")).toEqual([3, 2, 1]);
  expect(sorted("-startsAt")).toEqual([3, 2, 1]);
  expect(sorted("startsAt")).toEqual([1, 2, 3]);
  expect(kit.sortOf(columns, undefined)).toBeUndefined();
  expect(() => kit.sortOf(columns, "colour")).toThrow('There is no field "colour" to sort by.');
  expect(() => kit.sortOf(columns, "constructor")).toThrow("There is no field");
});
