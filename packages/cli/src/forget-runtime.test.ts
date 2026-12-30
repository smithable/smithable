import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { beforeEach, expect, test, vi } from "vitest";
import { Column, type SQL, sql } from "./test-drizzle.js";

const m = vi.hoisted(() => ({
  db: {},
  schema: {} as Record<string, Record<string, Column> | undefined>,
}));
vi.mock("drizzle-orm", () => import("./test-drizzle.js"));
vi.mock("#/db", () => ({ db: m.db }));
vi.mock("#/db/schema", () => m.schema);
vi.mock("../../adapter-tanstack/templates/src/kit/log.server", () => ({ log: {} }));
vi.mock("../../adapter-tanstack/templates/src/kit/trace.server", () => ({
  traceDetails: () => undefined,
}));

// The tables as the generated schema has them (adapter-tanstack's schema.ts), of an app that sends
// in every way there is.
const sent = "createdAt, model, recordId, sentAt, failedAt";
const TABLES: Record<string, string> = {
  auditLog:
    "id integer primary key, at, trace, who, role, address, browser, action, model, recordId, title, fields, details",
  outgoingMail: `id integer primary key, ${sent}, "to"`,
  outgoingSms: `id integer primary key, ${sent}, "to", userId`,
  outgoingPush: `id integer primary key, ${sent}, userId`,
  outgoingCall: `id integer primary key, ${sent}, body, error, tries integer default 0, entry, target`,
};

type Row = Record<string, unknown>;
type Table = Record<string, Column>;
let database: DatabaseSync;
const nameOf = (table: Table) => (Object.values(table)[0] as Column).table;
/** As Drizzle stores it: what is not a column's plain value, as JSON. */
const stored = (value: unknown) =>
  value && value.constructor === Object ? JSON.stringify(value) : value;
const run = (text: string, args: SQLInputValue[]) => ({
  run: () => database.prepare(text).run(...args),
});
const read = (text: string, args: SQLInputValue[] = []): Row[] =>
  database
    .prepare(text)
    .all(...args)
    .map(({ details, ...row }) => ({
      ...row,
      ...(details === undefined ? {} : { details: JSON.parse(String(details ?? "null")) }),
    }));
const insert = (table: string, row: Row) => {
  const given = Object.entries(row).filter(([, value]) => value !== undefined);
  const values = given.map(([, value]) => sql`${stored(value)}`);
  return run(
    `insert into "${table}" (${given.map(([name]) => `"${name}"`)}) values (${given.map(() => "?")})`,
    values.flatMap((v) => v.args),
  ).run();
};

Object.assign(m.db, {
  select: (columns: Record<string, Column | SQL>) => ({
    from: (table: Table) => ({
      where: (where: SQL) => {
        const list = Object.entries(columns).map(([as, c]) => `${sql`${c}`.text} as "${as}"`);
        const text = `select ${list} from "${nameOf(table)}" where ${where.text}`;
        return {
          all: () => read(text, where.args),
          get: () => read(text, where.args)[0],
        };
      },
    }),
  }),
  insert: (table: Table) => ({
    values: (row: Row) => ({ run: () => insert(nameOf(table), { at: new Date(), ...row }) }),
  }),
  update: (table: Table) => ({
    set: (row: Row) => ({
      where: (where: SQL) => {
        const set = Object.entries(row).map(([name, value]) => ({
          name,
          value: sql`${stored(value)}`,
        }));
        return run(
          `update "${nameOf(table)}" set ${set.map((s) => `"${s.name}" = ${s.value.text}`)} where ${where.text}`,
          [...set.flatMap((s) => s.value.args), ...where.args],
        );
      },
    }),
  }),
  delete: (table: Table) => ({
    where: (where: SQL) => run(`delete from "${nameOf(table)}" where ${where.text}`, where.args),
  }),
  transaction: (work: (tx: unknown) => unknown) => work(m.db),
});

type Kit = {
  forgetInLog(viewer: object | null, target: object): number;
  pruneAudit(now?: number, keep?: { client: number; lines: number }): object;
  auditKeeping(env?: Record<string, string>): { client: number; lines: number };
};
// The kit's audit.server.ts, as the generated apps get it (a path the build does not follow).
const path: string = "../../adapter-tanstack/templates/src/kit/audit.server.ts";
const kit = async () => (await import(path)) as Kit;
const admin = { id: "admin", role: "admin" };
const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const PER = "per@helper.example";

/** An app with only these tables of all that send. */
function start(tables = Object.keys(TABLES)) {
  database = new DatabaseSync(":memory:");
  for (const [name, columns] of Object.entries(TABLES)) {
    database.exec(`create table "${name}" (${columns})`);
    const names = database.prepare(`select name from pragma_table_info('${name}')`).all();
    m.schema[name] = tables.includes(name)
      ? Object.fromEntries(names.map((c) => [c.name, new Column(name, String(c.name))]))
      : undefined;
  }
}
beforeEach(() => start());

const line = (row: Row) =>
  Number(insert("auditLog", { at: ago(1), who: "the app", ...row }).lastInsertRowid);
const details = (id: number) => read(`select details from "auditLog" where id = ${id}`)[0]?.details;
const ids = (table: string) => read(`select id from "${table}" order by id`).map((r) => r.id);
/** One row per state in an outbox: sent, given up, waiting. */
const outbox = (table: string, row: Row) => {
  for (const state of [{ sentAt: ago(1) }, { failedAt: ago(1) }, {}])
    insert(table, { createdAt: ago(1), ...row, ...state });
};

test("a forgotten record's lines keep no address, under whatever name; another's stay", async () => {
  const its = { model: "Helper", recordId: 1 };
  const lines = [
    line({ ...its, action: "mailed", details: { outgoing: "thanks", email: PER } }),
    line({
      ...its,
      action: "mail not sent",
      details: { outgoing: "thanks", email: PER, mail: 7, error: `550 <${PER}> unknown` },
    }),
    line({ ...its, action: "link made", details: { entry: "thanks", to: PER, until: "2026" } }),
    line({ ...its, action: "deleted", title: "Per Berg", address: "10.0.0.1", browser: "x" }),
  ];
  const other = line({ model: "Helper", recordId: 2, action: "mailed", details: { email: PER } });
  (await kit()).forgetInLog(admin, { model: "Helper", record: 1 });
  expect(lines.map(details)).toEqual([
    { outgoing: "thanks" },
    { outgoing: "thanks" },
    { entry: "thanks", until: "2026" },
    null,
  ]);
  expect(read(`select title, address, browser from "auditLog" where id = ${lines[3]}`)).toEqual([
    { title: null, address: null, browser: null },
  ]);
  expect(details(other)).toEqual({ email: PER });
  const { forgetInLog } = await kit();
  expect(() => forgetInLog({ id: "s", role: "staff" }, { model: "Helper", record: 2 })).toThrow();
});

test("what was sent about a forgotten record goes, and what waits is not sent; but a call that says it is deleted is made", async () => {
  for (const table of ["outgoingMail", "outgoingSms", "outgoingPush"]) {
    outbox(table, { model: "Helper", recordId: 1 });
    insert(table, { createdAt: ago(1), model: "Helper", recordId: 2 });
    insert(table, { createdAt: ago(1), model: "Donor", recordId: 1 });
  }
  const body = (happened?: string) => ({ body: JSON.stringify({ event: "crm", happened }) });
  for (const said of [body("changed"), body("deleted"), body()])
    outbox("outgoingCall", { model: "Helper", recordId: 1, ...said });
  insert("outgoingCall", { createdAt: ago(1), model: "Helper", recordId: 2, ...body("changed") });
  (await kit()).forgetInLog(admin, { model: "Helper", record: 1 });
  for (const table of ["outgoingMail", "outgoingSms", "outgoingPush"])
    expect(ids(table), table).toEqual([4, 5]);
  // The sixth is the one that waits and tells of the deletion.
  expect(ids("outgoingCall")).toEqual([6, 10]);
});

test("a removed user's address goes from every line that names it, and what is to them from the outboxes", async () => {
  const invited = line({ action: "invited", details: { email: PER, role: "staff" } });
  const removed = line({
    action: "user removed",
    details: { user: "per", email: PER, role: "staff" },
  });
  const role = line({
    action: "role changed",
    details: { user: "per", from: "staff", to: "admin" },
  });
  const mailed = line({
    model: "Loan",
    recordId: 3,
    action: "mail not sent",
    details: { email: "Per@Helper.example", mail: 2, error: `Refused:\n${PER}.` },
  });
  const alike = line({
    model: "Loan",
    recordId: 3,
    action: "mailed",
    details: { email: `su${PER}` },
  });
  insert("outgoingMail", { createdAt: ago(1), to: "Per@Helper.example" });
  insert("outgoingMail", { createdAt: ago(1), to: `su${PER}` });
  for (const table of ["outgoingSms", "outgoingPush"])
    for (const userId of ["per", "ann"]) insert(table, { createdAt: ago(1), userId });
  (await kit()).forgetInLog(admin, { user: "per" });
  expect([invited, removed, role, mailed, alike].map(details)).toEqual([
    { role: "staff" },
    { user: "per", role: "staff" },
    { user: "per", from: "staff", to: "admin" },
    {},
    { email: `su${PER}` },
  ]);
  for (const table of ["outgoingMail", "outgoingSms", "outgoingPush"])
    expect(ids(table), table).toEqual([2]);
});

test("after 90 days no address is left in a line or an outbox, and what waits stays", async () => {
  const old = [
    line({ at: ago(100), action: "mailed", details: { outgoing: "thanks", email: PER } }),
    line({
      at: ago(100),
      action: "merged",
      details: { into: 2, before: { name: "Per" }, after: { name: "P" } },
    }),
    line({ at: ago(100), action: "call not made", details: { target: "crm", call: 4 } }),
    line({ at: ago(100), action: "role changed", details: { user: "per", to: "admin" } }),
  ];
  const recent = line({ at: ago(80), action: "mailed", details: { email: PER } });
  for (const table of Object.keys(TABLES).filter((t) => t !== "auditLog")) {
    outbox(table, { createdAt: ago(100) });
    outbox(table, { createdAt: ago(80) });
  }
  (await kit()).pruneAudit();
  expect(old.map(details)).toEqual([
    { outgoing: "thanks" },
    { into: 2 },
    { target: "crm" },
    { user: "per", to: "admin" },
  ]);
  expect(details(recent)).toEqual({ email: PER });
  for (const table of Object.keys(TABLES).filter((t) => t !== "auditLog"))
    expect(ids(table), table).toEqual([3, 4, 5, 6]);
});

test("an app that sends nothing has no outbox to empty", async () => {
  start(["auditLog"]);
  const its = line({ model: "Helper", recordId: 1, action: "removed", title: "Per Berg" });
  (await kit()).forgetInLog(admin, { model: "Helper", record: 1 });
  (await kit()).pruneAudit();
  expect(read(`select title from "auditLog" where id = ${its}`)).toEqual([{ title: null }]);
});

test("fractional settings round up before either kind of pruning", async () => {
  const now = Date.now(),
    age = (days: number) => new Date(now - days * DAY);
  const young = line({ at: age(1.5), address: "address", action: "changed" });
  const old = line({ at: age(2.1), address: "address", action: "changed" });
  const keep = (await kit()).auditKeeping({ AUDIT_CLIENT_DAYS: "1.2", AUDIT_DAYS: "20" });
  (await kit()).pruneAudit(now, keep);
  expect(read(`select address from "auditLog" where id = ${young}`)[0]?.address).toBe("address");
  expect(read(`select address from "auditLog" where id = ${old}`)[0]?.address).toBeNull();
  (await kit()).pruneAudit(
    now,
    (await kit()).auditKeeping({ AUDIT_CLIENT_DAYS: "20", AUDIT_DAYS: "1.2" }),
  );
  expect(read(`select id from "auditLog" where id = ${young}`)).toHaveLength(1);
  expect(read(`select id from "auditLog" where id = ${old}`)).toHaveLength(0);
});
