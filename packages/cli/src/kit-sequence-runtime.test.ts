import { DatabaseSync } from "node:sqlite";
import { insertRecord, nextNumbers } from "@smithable/adapter-tanstack";
import { type AuthIR, type ModelIR, validateAuth, validateSpec } from "@smithable/core";
import { expect, test, vi } from "vitest";
import { Column, type SQL } from "./test-drizzle.js";

const sequences = vi.hoisted(() => ({}) as { key: Column; last: Column });
vi.mock("drizzle-orm", () => import("./test-drizzle.js"));
vi.mock("#/db/schema", () => ({ sequences }));
sequences.key = new Column("sequences", "key");
sequences.last = new Column("sequences", "last");

// The kit's sequence.server.ts, as the generated apps get it (a path the build does not follow).
const path: string = "../../adapter-tanstack/templates/src/kit/sequence.server.ts";
const kit = (await import(path)) as {
  nextInSequence(tx: unknown, key: string, top: number): number;
};

/** A new counter table, and the one statement the kit makes on it, run by SQLite. */
function counter(database = new DatabaseSync(":memory:")) {
  database.exec("create table sequences (key text primary key, last integer not null)");
  const tx = {
    insert: (table: unknown) => ({
      values: (row: { key: string; last: number }) => ({
        onConflictDoUpdate: (clash: { target: Column; set: { last: SQL } }) => ({
          returning: (columns: { last: Column }) => ({
            get: () => {
              expect(table).toBe(sequences);
              const { target, set } = clash;
              return database
                .prepare(
                  `insert into sequences (key, last) values (?, ?) on conflict (${target.name}) do update set last = ${set.last.text} returning ${columns.last.name} as last`,
                )
                .get(row.key, row.last, ...set.last.args);
            },
          }),
        }),
      }),
    }),
  };
  return (key: string, top: number) => kit.nextInSequence(tx, key, top);
}

test("numbers count up from one, or from the highest the records hold", () => {
  const next = counter();
  expect([next("Order.number", 0), next("Order.number", 1), next("Order.number", 2)]).toEqual([
    1, 2, 3,
  ]);
  expect(counter()("Order.number", 40)).toBe(41);
});

test("a number is never given twice, also when the record that had it is gone", () => {
  const next = counter();
  next("Order.number", 0);
  next("Order.number", 1);
  // Both records deleted for good: the records' highest is nought again.
  expect(next("Order.number", 0)).toBe(3);
});

test("the counter goes past numbers an import brought", () => {
  const next = counter();
  next("Order.number", 0);
  expect(next("Order.number", 100)).toBe(101);
  expect(next("Order.number", 101)).toBe(102);
});

test("each field, and each owner, has a counter of its own", () => {
  const next = counter();
  expect(next("Order.number:u1", 0)).toBe(1);
  expect(next("Order.number:u1", 1)).toBe(2);
  expect(next("Order.number:u2", 0)).toBe(1);
  expect(next("Receipt.number", 0)).toBe(1);
});

test.each([
  ["the app", "none", "Order.number", null],
  ["each owner", "{ providers: [email] }\ndefaultAccess: private", "Order.number:u1", "u1"],
])(
  "an import takes the next numbers of %s, and the app goes on after them",
  (_, signIn, key, owner) => {
    const ir = validateSpec({
      path: "smithable.yml",
      text: "smithable: 0.1\napp: { name: Kiosk }\nmodels:\n  Order:\n    fields: { number: { type: int!, sequence: true }, name: string! }\n",
    }).ir;
    const auth = validateAuth({
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1\nsignIn: ${signIn}\n`,
    }).auth as AuthIR;
    const model = ir?.models[0] as ModelIR;
    const database = new DatabaseSync(":memory:");
    database.exec(
      "create table orders (id integer primary key, number integer not null, name text, owner_id text, created_at integer, updated_at integer)",
    );
    const next = counter(database);
    const highest = () =>
      Number(
        database
          .prepare("select coalesce(max(number), 0) as n from orders where owner_id is ?")
          .get(owner)?.n,
      );
    // The app has given 1 and 2, and the second is gone; another owner's records count for nothing.
    next(key, 0);
    next(key, 1);
    database.exec(`insert into orders (number, owner_id) values (1, ${owner ? "'u1'" : "null"})`);
    if (owner) database.exec("insert into orders (number, owner_id) values (90, 'u2')");
    const numbers = ["a", "b"].map((name) => {
      const [taken, ...more] = nextNumbers(model, auth, { name }, owner);
      if (!taken || more.length) throw new Error("one number is taken");
      const number = Number(database.prepare(taken.sql).get(...taken.params)?.last);
      const row = insertRecord(model, auth, { name, number }, owner, 0);
      database.prepare(row.sql).run(...row.params);
      return number;
    });
    expect(numbers).toEqual([3, 4]);
    expect(next(key, highest())).toBe(5);
    // One the file brings is its own.
    expect(nextNumbers(model, auth, { name: "c", number: 40 }, owner)).toEqual([]);
  },
);
