// The sample data and the records' pages of models that refer to each other or to themselves (T5528):
// a missing relation name shows only when a page reads its record, never in the type check.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { count, isNotNull } from "drizzle-orm";
import { expect, test, vi } from "vitest";

// A database of its own: the sample data goes only into empty tables.
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "rings-"));
const now = vi.hoisted(() => ({ viewer: null as unknown }));
vi.mock("#/lib/viewer.server", () => ({ currentViewer: async () => now.viewer }));
// A server function is its handler here: the page's loader reads the record as the app does.
vi.mock("@tanstack/react-start", async (original) => ({
  ...(await original<object>()),
  createIsomorphicFn: () => ({ server: () => () => {} }),
  createServerFn: () => {
    const made = {
      validator: () => made,
      handler: (run: (args: unknown) => unknown) => (args?: unknown) => run(args ?? {}),
    };
    return made;
  },
}));

const { db } = await import("#/db");
const schema = await import("#/db/schema");
await import("#/db/seed");
const { caller } = await import("#/kit/testing");
now.viewer = caller("admin");
// Before the tests: the pages' modules take longer to load than a test may.
const copy = (await import("#/routes/copies/$id")).Route;
const loan = (await import("#/routes/loans/$id")).Route;
const series = (await import("#/routes/series/$id")).Route;
const crate = (await import("#/routes/crates/$id")).Route;

/** What the record's page loads. */
async function open(route: { options: { loader?: unknown } }, id: number) {
  const load = route.options.loader as (args: unknown) => Promise<{ row: unknown }>;
  return (await load({ params: { id: String(id) } })).row;
}

test("the sample data goes in: a ring, a record's own kind, and a reference to one with no samples", () => {
  const rows = (table: Parameters<ReturnType<typeof db.select>["from"]>[0]) =>
    db.select({ n: count() }).from(table).get()?.n;
  for (const table of [schema.copies, schema.loans, schema.serieses, schema.crates, schema.remarks])
    expect(rows(table)).toBe(8);
  for (const table of [schema.bookings, schema.badges, schema.members]) expect(rows(table)).toBe(0);
  expect(db.select().from(schema.remarks).where(isNotNull(schema.remarks.bookingId)).all()).toEqual(
    [],
  );
  expect(db.$client.pragma("foreign_key_check")).toEqual([]);
  expect(db.$client.pragma("defer_foreign_keys", { simple: true })).toBe(0);
});

test("each page of a ring lists by its own reference", async () => {
  // Every copy now has the first loan as its current one, beside the loan that is its own.
  db.update(schema.copies).set({ currentLoanId: 1 }).run();
  expect(await open(copy, 2)).toMatchObject({ currentLoan: { id: 1 }, loans: [{ id: 2 }] });
  const first = (await open(loan, 1)) as { copy: { id: number }; copies: { id: number }[] };
  expect(first.copy.id).toBe(1);
  expect(first.copies.map((c) => c.id).sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  expect(await open(loan, 2)).toMatchObject({ copy: { id: 2 }, copies: [] });
});

test("a record's page lists those of its own kind that refer to it, and adds them up", async () => {
  expect(await open(series, 1)).toMatchObject({ continues: null, continuedBy: [{ id: 2 }] });
  expect(await open(series, 2)).toMatchObject({ continues: { id: 1 }, continuedBy: [{ id: 3 }] });
  const [one, two] = db.select().from(schema.crates).limit(2).all();
  expect(await open(crate, 1)).toMatchObject({
    crates: [{ id: 2 }],
    total: (one?.fee ?? 0) + (two?.fee ?? 0),
  });
});
