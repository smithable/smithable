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
  record: number;
  model: string;
  id: number;
}
const kit = (await import(`${kitDir}/trash.server.ts`)) as {
  databaseHolds(kinds: object, models: string[]): Holding[];
  holders(kinds: object, its: Holding[]): string;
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
  const first = held.filter((h) => h.id === 1).sort((a, b) => a.record - b.record);
  expect(kit.holders(kinds, first)).toBe("1 note and 2 visits");
  expect(kit.databaseHolds(kinds, ["Order"])).toEqual([]);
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
