import { DatabaseSync } from "node:sqlite";
import { beforeEach, expect, test, vi } from "vitest";
import type { SQL } from "./test-drizzle.js";

const app = vi.hoisted(() => ({ database: undefined as DatabaseSync | undefined, warned: 0 }));
vi.mock("drizzle-orm", () => import("./test-drizzle.js"));
vi.mock("#/db", () => ({
  db: { all: (query: SQL) => app.database?.prepare(query.text).all(...query.args) },
}));

// The kit's trash.server.ts, as the generated apps get it (a path the build does not follow).
const kitDir = "../../adapter-tanstack/templates/src/kit";
vi.mock("../../adapter-tanstack/templates/src/kit/log.server", () => ({
  log: { warn: () => app.warned++ },
}));
vi.mock("../../adapter-tanstack/templates/src/kit/access", () => ({
  Conflict: class Conflict extends Error {},
}));
vi.mock("../../adapter-tanstack/templates/src/kit/words", () => ({
  w: {
    listed: (items: string[]) => items.join(" and "),
    nOf: (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`,
  },
}));
interface Holding {
  by: string;
  record: number | string;
  model: string;
  id: number;
}
const kit = (await import(`${kitDir}/trash.server.ts`)) as {
  databaseHolds(kinds: object, models: string[]): Holding[];
  holders(kinds: object, its: Holding[]): string;
  freeOf(ids: number[], its: Holding[], goesWith: (id: number) => Set<string>): number[];
  eraseFree(model: string, ids: number[], erase: (ids: number[]) => number): number;
};
const { Conflict } = (await import(`${kitDir}/access.ts`)) as { Conflict: typeof Error };

const kinds = {
  Customer: { table: "customers", label: "customer", pluralLabel: "customers" },
  Order: { table: "orders", label: "order", pluralLabel: "orders" },
  Note: { table: "notes", label: "note", pluralLabel: "notes" },
};

beforeEach(() => {
  app.warned = 0;
  app.database = new DatabaseSync(":memory:");
  app.database.exec(`
    create table customers (id integer primary key, deleted_at integer);
    create table orders (id integer primary key, deleted_at integer, customer_id integer not null references customers(id) on delete restrict);
    create table notes (id integer primary key, deleted_at integer, customer_id integer references customers(id));
    create table labels (id integer primary key, customer_id integer references customers(id) on delete set null);
    create table lines (id integer primary key, customer_id integer references customers(id) on delete cascade);
    create table visits (id integer primary key, customer_id integer references customers(id));
    insert into customers values (1, 5), (2, 5), (3, null), (4, 5);
    insert into orders values (10, 5, 1), (11, null, 2);
    insert into notes values (20, 5, 1), (21, null, 3);
    insert into labels values (30, 1); insert into lines values (40, 1);
    insert into visits values (50, 1), (51, 1);
  `);
});

test("what holds a record in the trash is read from the database's own references", () => {
  const held = kit.databaseHolds(kinds, ["Customer"]);
  // Not the order in the trash, which goes first; nor what is emptied (labels) or goes along (lines);
  // nor what points to a record that is not in the trash.
  expect(held.map((h) => `${h.by} ${h.record} holds ${h.model} ${h.id}`).sort()).toEqual([
    "Note 20 holds Customer 1",
    "Order 11 holds Customer 2",
    "visits 50 holds Customer 1",
    "visits 51 holds Customer 1",
  ]);
  // A table that is none of the app's kinds goes by its own name.
  const first = held.filter((h) => h.id === 1).sort((a, b) => Number(a.record) - Number(b.record));
  expect(kit.holders(kinds, first)).toBe("1 note and 2 visits");
  expect(kit.databaseHolds(kinds, ["Order"])).toEqual([]);
});

test("a table without row numbers, a reference to another column and one of several columns", () => {
  app.database?.exec(`
    create table seats (hall text, seat integer, customer_id integer references Customers, primary key (hall, seat)) without rowid;
    insert into seats values ('A', 1, 1), ('A', 2, 1), ('B', 1, 3);
    alter table customers add column code text; update customers set code = 'c' || id;
    create unique index codes on customers (code); create unique index pairs on customers (id, code);
    create table cards (id integer primary key, code text references customers(code));
    insert into cards values (60, 'c4'), (61, 'c3');
    create table pairs_of (id integer primary key, a integer, b text, foreign key (a, b) references customers(id, code));
    insert into pairs_of values (70, 2, null);
  `);
  const held = kit.databaseHolds(kinds, ["Customer"]);
  const its = (by: string) => held.filter((h) => h.by === by).map((h) => [h.record, h.id]);
  expect(its("seats")).toEqual([
    ['["A",1]', 1],
    ['["A",2]', 1],
  ]);
  expect(its("cards")).toEqual([[60, 4]]);
  expect(its("pairs_of")).toEqual([]);
  expect(
    kit.holders(
      kinds,
      held.filter((h) => h.by === "seats"),
    ),
  ).toBe("2 seats");
});

test("what is known to be held is not tried: all of 1,200, or all but what goes along", () => {
  const ids = Array.from({ length: 1200 }, (_, i) => i + 1);
  const itself = (id: number) => new Set([`Customer:${id}`]);
  const visit = (id: number) => ({ by: "visits", record: id, model: "Customer", id });
  expect(kit.freeOf(ids, ids.map(visit), itself)).toEqual([]);
  let tries = 0;
  const erase = (lot: number[]) => {
    tries++;
    return lot.length;
  };
  expect(kit.eraseFree("Customer", kit.freeOf(ids, ids.map(visit), itself), erase)).toBe(0);
  expect(tries).toBe(0);
  expect(kit.eraseFree("Customer", kit.freeOf(ids, [visit(7)], itself), erase)).toBe(1199);
  expect(tries).toBe(1);
  // Two that hold each other go together; what one that stays holds, stays too.
  const by = (record: number, id: number) => ({ by: "Customer", record, model: "Customer", id });
  expect(kit.freeOf([1, 2], [by(1, 2), by(2, 1)], itself)).toEqual([1, 2]);
  expect(kit.freeOf([1, 2, 3, 4], [visit(1), by(1, 2), by(2, 3)], itself)).toEqual([4]);
  // Held through what goes with it.
  const withOrder = (id: number) => new Set([`Customer:${id}`, `Order:${id + 10}`]);
  const note = { by: "Note", record: 5, model: "Order", id: 11 };
  expect(kit.freeOf([1, 2], [note], withOrder)).toEqual([2]);
});

test("the ones that can go do, whichever are held, in few tries", () => {
  const stay = new Set([0, 7, 600, 1199]);
  const gone: number[] = [];
  let tries = 0;
  const erase = (ids: number[]) => {
    tries++;
    if (ids.some((id) => stay.has(id))) throw new Conflict("in-use");
    gone.push(...ids);
    return ids.length;
  };
  const ids = Array.from({ length: 1200 }, (_, id) => id);
  expect(kit.eraseFree("Customer", ids, erase)).toBe(1196);
  expect(gone).toEqual(ids.filter((id) => !stay.has(id)));
  expect(tries).toBeLessThan(100);
  expect(app.warned).toBe(4);
  expect(kit.eraseFree("Customer", [], erase)).toBe(0);
});

test("held all of them, it is refused; any other error stops it at once", () => {
  const held = () => {
    throw new Conflict("in-use");
  };
  expect(() => kit.eraseFree("Customer", [1, 2, 3], held)).toThrow("in-use");
  let tries = 0;
  const broken = () => {
    tries++;
    throw new Error("disk I/O error");
  };
  expect(() => kit.eraseFree("Customer", [1, 2, 3], broken)).toThrow("disk I/O error");
  expect(tries).toBe(1);
});
