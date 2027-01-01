// The sample data and the records' pages of models that refer to each other or to themselves (T5528):
// a missing relation name shows only when a page reads its record, never in the type check.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { count, eq, isNotNull } from "drizzle-orm";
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
const desk = (await import("#/routes/desk/index")).Route;
const overview = (await import("#/routes/index")).Route;
const welcome = (await import("#/routes/welcome/index")).Route;

type Loaded = { row: unknown; options?: unknown; rowOptions?: { remarks: unknown } };
/** What a page loads. */
const load = (route: { options: { loader?: unknown } }, id = 1) =>
  (route.options.loader as (args: unknown) => Promise<Loaded>)({ params: { id: String(id) } });
/** The record in it. */
const open = async (route: Parameters<typeof load>[0], id: number) => (await load(route, id)).row;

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

test("a page loads the choices of its references for whoever may change it, and none for a reader", async () => {
  const loans = {
    currentLoanId: {
      search: false,
      rows: expect.arrayContaining([{ value: 1, label: expect.any(String) }]),
    },
  };
  for (const role of ["admin", "member"]) {
    now.viewer = caller(role);
    expect(await load(copy, 2)).toMatchObject({
      canWrite: true,
      options: loans,
      rowOptions: { remarks: { bookingId: { search: false, rows: [] } } },
    });
    expect(await load(desk)).toMatchObject({
      canSave: true,
      options: { crateId: { search: false, rows: { length: 8 } } },
    });
  }
  now.viewer = caller("reader");
  const read = await load(copy, 2);
  expect(read).toMatchObject({ canWrite: false, row: { currentLoan: { id: 1 } } });
  expect([read.options, read.rowOptions?.remarks]).toEqual([undefined, undefined]);
  const settings = await load(desk);
  expect(settings).toMatchObject({ canSave: false, row: { crate: { id: 1 } } });
  expect(settings.options).toBeUndefined();
  now.viewer = caller("admin");
});

test("sign-in leads each role to a page it may open, and nobody further than that", async () => {
  /** Where opening the page leads: nowhere else, another address, or a refusal. */
  const led = async (route: { options: { beforeLoad?: unknown } }, role: string | null) => {
    const enter = route.options.beforeLoad as (args: unknown) => unknown;
    try {
      await enter({ context: { viewer: role && caller(role) }, location: { href: "/" } });
      return "opens";
    } catch (thrown) {
      const { options } = thrown as { options?: { to?: string; href?: string } };
      return options?.to ?? options?.href ?? (thrown as Error).name;
    }
  };
  for (const [role, home, first] of [
    ["admin", "opens", "opens"],
    ["member", "opens", "opens"],
    ["reader", "/copies", "/copies"],
    ["helper", "/loans", "opens"],
    // A role the app no longer has: told so, not sent round.
    ["gone", "AccessDenied", "AccessDenied"],
    [null, "/sign-in?redirect=%2F", "/sign-in?redirect=%2F"],
  ] as const) {
    expect([role, await led(overview, role), await led(welcome, role)]).toEqual([
      role,
      home,
      first,
    ]);
  }
  // The onboarding is filled in already: on to the first page that is theirs.
  const done = async (role: string) => {
    const viewer = caller(role);
    now.viewer = viewer;
    const load = welcome.options.loader as (args: unknown) => Promise<unknown>;
    return load({ context: { viewer } }).catch((e: { options: { to: string } }) => e.options.to);
  };
  expect([await done("admin"), await done("helper")]).toEqual(["/", "/loans"]);
  now.viewer = caller("admin");
});

test("a form searches from 200 records and loads just the saved name among 5,000", async () => {
  now.viewer = caller("admin");
  const { seriesFormOptions } = await import("#/generated/series");
  const create = (await import("#/routes/series/new")).Route;
  const fresh = create.options.loader as (args: unknown) => Promise<Loaded>;
  const add = (from: number, to: number) => {
    for (let i = from; i <= to; i += 100) {
      const rows = Array.from({ length: Math.min(100, to - i + 1) }, (_, index) => ({
        name: `Volume ${i + index}`,
      }));
      db.insert(schema.serieses).values(rows).run();
    }
  };
  add(9, 199);
  expect(await seriesFormOptions()).toMatchObject({ search: false, rows: { length: 199 } });
  add(200, 200);
  expect(await seriesFormOptions()).toMatchObject({ search: true, rows: [] });
  add(201, 5000);
  db.update(schema.serieses).set({ continuesId: 5000 }).where(eq(schema.serieses.id, 2)).run();
  const last = [{ value: 5000, label: "Volume 5000" }];
  const empty = await fresh({ deps: {} });
  expect(empty.options).toMatchObject({ continuesId: { search: true, rows: [] } });
  for (const page of [await load(series, 2), await fresh({ deps: { continues: 5000 } })]) {
    expect(page.options).toMatchObject({ continuesId: { search: true, rows: last } });
    expect(Buffer.byteLength(JSON.stringify(page.options))).toBeLessThan(10_000);
  }
  expect((await seriesFormOptions({ data: { text: "uMe 5000" } })).rows).toEqual(last);
  expect((await seriesFormOptions({ data: { text: "volume" } })).rows).toHaveLength(20);
  expect((await seriesFormOptions({ data: { id: 5001 } })).rows).toEqual([]);
});
