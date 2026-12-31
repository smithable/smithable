// "Send again" on a push that was given up, by the kit's push.server.ts as the generated apps get it.
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { expect, test, vi } from "vitest";
import { Column, type SQL } from "./test-drizzle.js";

const m = vi.hoisted(() => ({
  db: {} as object,
  schema: {} as Record<string, Record<string, Column>>,
  lines: [] as object[],
}));
const kit = "../../adapter-tanstack/templates/src/kit";
vi.mock("drizzle-orm", () => import("./test-drizzle.js"));
vi.mock("#/db", () => ({ db: m.db }));
vi.mock("#/db/schema", () => m.schema);
vi.mock("../../adapter-tanstack/templates/src/kit/audit.server", () => ({
  audit: (_tx: unknown, by: unknown, line: object) => m.lines.push({ by, ...line }),
}));
vi.mock("../../adapter-tanstack/templates/src/kit/outgoing.server", () => ({}));
vi.mock("../../adapter-tanstack/templates/src/kit/call.server", () => ({}));
vi.mock("../../adapter-tanstack/templates/src/kit/mail", () => ({}));

const names = "id createdAt entry model recordId sentAt failedAt nextAt tries error".split(" ");
m.schema.outgoingPush = Object.fromEntries(names.map((c) => [c, new Column("push", c)]));
const database = new DatabaseSync(":memory:");
database.exec(`create table push (${names.join(", ")})`);
const value = (v: unknown) => (v instanceof Date ? v.getTime() : v) as SQLInputValue;
Object.assign(m.db, {
  transaction: (work: (tx: unknown) => unknown) => work(m.db),
  update: () => ({
    set: (fields: object) => ({
      where: (condition: SQL) => ({
        returning: () => ({
          get: () => {
            const set = Object.keys(fields).map((name) => `"${name}" = ?`);
            return database
              .prepare(`update push set ${set.join(", ")} where ${condition.text} returning *`)
              .get(...Object.values(fields).map(value), ...condition.args);
          },
        }),
      }),
    }),
  }),
});

test("Send again on a push says who asked, once, and only for one that was given up", async () => {
  await import(`${kit}/push.server.ts`);
  const again = Reflect.get(globalThis, "appPushAgain") as (id: number, by: object) => boolean;
  const admin = { id: "u1", role: "admin" };
  const add = database.prepare(
    "insert into push (id, entry, model, recordId, tries, sentAt, failedAt, error) values (?, 'late', 'Order', 7, 9, ?, ?, 'gone')",
  );
  add.run(1, null, 1000);
  add.run(2, 1000, null);
  add.run(3, null, null);
  expect([1, 1, 2, 3].map((id) => again(id, admin))).toEqual([true, false, false, false]);
  expect(m.lines).toEqual([
    {
      by: admin,
      action: "push sent again",
      model: "Order",
      record: 7,
      details: { outgoing: "late", push: 1 },
    },
  ]);
  const row = database.prepare("select tries, failedAt, error from push where id = 1").get();
  expect({ ...row }).toEqual({ tries: 0, failedAt: null, error: null });
});
