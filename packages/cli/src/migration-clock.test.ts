// T4101: a migration made after the computer's clock was put back is never skipped without a word.
// The app's database packages are stubs here (node:sqlite, and the migrator's own rule: apply an
// entry only if its time is later than the newest applied); the real ones run in test:apps and in
// the replay the task's note names.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { databasePath, replayedMigrations, snapshotBeforeRepeat } from "./database.js";
import { raiseJournalTimes } from "./generate.js";
import { REPEATED_MIGRATIONS, repeatedEnd } from "./repeated-migrations.js";
import { captureIo } from "./test-io.js";
import {
  applyMigrations,
  createMigration,
  migrationProblem,
  verifyMigrations,
} from "./tool-steps.js";

const dirs: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const file = (tag: string, when: number) => ({
  tag,
  hash: sha(`CREATE TABLE ${tag} (x integer);`),
  folderMillis: when,
});
const row = (tag: string, when: number) => ({
  hash: sha(`CREATE TABLE ${tag} (x integer);`),
  created_at: when,
});

test("migrationProblem: applied is a prefix of the journal, pending is later than the newest applied", () => {
  const journal = [file("a", 100), file("b", 200), file("c", 300)];
  // An unchanged app, and a normal pending tail (one entry, then several, equal to nothing).
  expect(
    migrationProblem([row("a", 100), row("b", 200), row("c", 300)], journal, true),
  ).toBeUndefined();
  expect(migrationProblem([row("a", 100)], journal, false)).toBeUndefined();
  expect(migrationProblem([], journal, false)).toBeUndefined();
  // Complete asked while one is pending.
  expect(migrationProblem([row("a", 100), row("b", 200)], journal, true)).toContain(
    "c was not applied",
  );
  // Older than the newest applied: skipped by the migrator. Equal is skipped too.
  expect(
    migrationProblem(
      [row("a", 100), row("b", 200)],
      [file("a", 100), file("b", 200), file("c", 150)],
      false,
    ),
  ).toContain("c is older");
  expect(
    migrationProblem(
      [row("a", 100), row("b", 200)],
      [file("a", 100), file("b", 200), file("c", 200)],
      false,
    ),
  ).toContain("c is older");
  // An interior gap followed by an applied entry; a changed entry; more applied than journalled.
  expect(migrationProblem([row("a", 100), row("c", 300)], journal, false)).toContain(
    "b is not what",
  );
  expect(
    migrationProblem([row("a", 100), { ...row("b", 200), created_at: 201 }], journal, false),
  ).toContain("b is not what");
  expect(migrationProblem([row("a", 100), row("b", 200)], [file("a", 100)], false)).toContain(
    "applied in the database but not in the journal",
  );
  // A longer ledger (an older build on the newer database after an additive migration) is refused
  // in development and allowed at the app's startup, which still refuses a gap or a changed entry.
  const longer = [row("a", 100), row("b", 200), row("c", 300), row("d", 400)];
  expect(migrationProblem(longer, journal, true)).toContain(
    "applied in the database but not in the journal",
  );
  expect(migrationProblem(longer, journal, true, true)).toBeUndefined();
  expect(
    migrationProblem(
      [row("a", 100), row("x", 250), row("c", 300), row("d", 400)],
      journal,
      true,
      true,
    ),
  ).toContain("b is not what");
  // The way on is always the same: nothing is replayed or edited.
  expect(migrationProblem([row("a", 100), row("c", 300)], journal, false)).toContain(
    "reviewed recovery on a copy",
  );
});

const at: Record<string, number> = { a: 100, b: 200, c: 300, d: 400, x: 250 };
const list = (tags: string) => tags.split(" ").map((tag) => row(tag, at[tag] ?? 0));

test("a list whose end is applied once more has a code of its own, with a new migration pending or not", () => {
  const files = (tags: string) => tags.split(" ").map((tag) => file(tag, at[tag] ?? 0));
  for (const [applied, journal, says] of [
    ["a b b", "a b", "Migration b is"],
    ["a b b b", "a b", "Migration b is"],
    ["a b c b c", "a b c", "Migrations b, c are"],
    ["a b a b", "a b", "Migrations a, b are"],
    // The refused change's own migration is in the journal already.
    ["a b b", "a b c", "Migration b is"],
    ["a b c b c", "a b c d", "Migrations b, c are"],
  ] as const) {
    const why = `${says} listed more than once as applied (${REPEATED_MIGRATIONS}); the change is stopped.`;
    expect(migrationProblem(list(applied), files(journal), false), applied).toBe(why);
  }
  // Lists that only look like one: refused as before.
  for (const applied of ["a a b", "a b a", "a a x", "a b b x", "a b c b", "a b c b c b", "a x x"]) {
    const why = migrationProblem(list(applied), files("a b c"), false);
    expect(why, applied).toContain("reviewed recovery on a copy");
    expect(why, applied).not.toContain(REPEATED_MIGRATIONS);
  }
  // More of the journal is missing than the refused change's own migration.
  for (const applied of ["a b b", "a b a b"])
    expect(migrationProblem(list(applied), files("a b c d"), false), applied).not.toContain(
      REPEATED_MIGRATIONS,
    );
  const changed = [...list("a b"), { ...row("b", 200), created_at: 201 }];
  expect(migrationProblem(changed, files("a b"), false)).not.toContain(REPEATED_MIGRATIONS);
  expect(repeatedEnd(list("a b c"))).toBeUndefined();
  expect(repeatedEnd([])).toBeUndefined();
});

test("a copy is a way out only when it is from before the migration came twice", async () => {
  const dir = app([
    ["a", 100],
    ["b", 200],
    ["c", 300],
  ]);
  const { DatabaseSync } = await import("node:sqlite");
  const put = (path: string, tags?: string) => {
    mkdirSync(join(path, ".."), { recursive: true });
    rmSync(path, { force: true });
    const db = new DatabaseSync(path);
    if (tags) db.exec("create table __drizzle_migrations (hash text, created_at numeric)");
    for (const r of tags ? list(tags) : [])
      db.prepare("insert into __drizzle_migrations values (?, ?)").run(r.hash, r.created_at);
    db.close();
  };
  const copy = (id: string) => join(dir, "data/.smithable/snapshots", `${id}.db`);
  for (const [now, before, helps, known = 2] of [
    ["a b b", "a", true],
    ["a b c b c", "a b", true, 3],
    ["a b c b c", "a b c b", false, 3],
    // A migration was waiting before the refused change.
    ["a b b", "a", false, 3],
    // Saved after it: the newest change is a later one.
    ["a b b", "a b b", false],
    ["a b b", "x", false],
    ["a b b", undefined, false],
    // Nothing twice, or not as an end that came again.
    ["a b", "a", false],
    ["a a b", "a", false],
  ] as [string, string | undefined, boolean, number?][]) {
    put(databasePath(dir), now);
    put(copy("s"), before);
    const bytes = readFileSync(databasePath(dir));
    expect(snapshotBeforeRepeat(dir, "s", known), `${now} from ${before}`).toBe(helps);
    expect(readFileSync(databasePath(dir)).equals(bytes)).toBe(true);
  }
  expect(snapshotBeforeRepeat(dir, "gone", 2)).toBe(false);
  expect(existsSync(copy("gone"))).toBe(false);

  put(copy("current"), "a b c b c");
  put(copy("s"), "a b");
  expect(replayedMigrations(dir, "s", "current")).toEqual({
    from: 2,
    hashes: [row("c", 300).hash],
  });
  put(copy("s"), "a b c b");
  expect(replayedMigrations(dir, "s", "current")).toBeUndefined();
  put(copy("s"), "a b");
  put(copy("current"), "a b x b x");
  expect(replayedMigrations(dir, "s", "current")).toBeUndefined();
  put(copy("current"), "a b b");
  expect(replayedMigrations(dir, "s", "current")).toBeUndefined();
});

/** An app with stubs for better-sqlite3 and drizzle-orm, and a journal of `entries` (tag, when). */
function app(entries: [string, number][]): string {
  const dir = mkdtempSync(join(tmpdir(), "migration-clock-"));
  dirs.push(dir);
  const put = (path: string, text: string) => {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  put("package.json", '{"name":"app","type":"module"}');
  put(
    "node_modules/better-sqlite3/index.js",
    `const { DatabaseSync } = require("node:sqlite");
module.exports = class { constructor(f, o) { this.db = new DatabaseSync(f, { timeout: 5000, ...o }); }
  pragma(s) { return s === "foreign_key_check" ? [] : []; }
  exec(s) { this.db.exec(s); } prepare(s) { return this.db.prepare(s); }
  transaction(run) {
    const immediate = () => {
      // Between the look and BEGIN: with MEET each waits here for the other.
      if (process.env.MEET) {
        const fs = require("node:fs");
        fs.writeFileSync(process.env.MEET + "/" + process.pid, "");
        for (let i = 0; i < 30 && fs.readdirSync(process.env.MEET).length < 2; i++)
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
      }
      this.db.exec("BEGIN IMMEDIATE"); try { run(); this.db.exec("COMMIT"); } catch (e) { this.db.exec("ROLLBACK"); throw e; } };
    return Object.assign(() => immediate(), { immediate });
  }
  function(...a) { this.db.function(...a); } close() { this.db.close(); } };`,
  );
  put("node_modules/drizzle-orm/better-sqlite3/index.js", "exports.drizzle = (d) => d;");
  put(
    "node_modules/drizzle-orm/migrator.js",
    `const { createHash } = require("node:crypto"); const fs = require("node:fs");
exports.readMigrationFiles = ({ migrationsFolder: m }) =>
  JSON.parse(fs.readFileSync(m + "/meta/_journal.json", "utf8")).entries.map((e) => {
    const q = fs.readFileSync(m + "/" + e.tag + ".sql", "utf8");
    return { sql: q.split("--> statement-breakpoint"), folderMillis: e.when, hash: createHash("sha256").update(q).digest("hex") };
  });`,
  );
  put(
    "node_modules/drizzle-orm/package.json",
    JSON.stringify({
      name: "drizzle-orm",
      exports: {
        "./better-sqlite3": "./better-sqlite3/index.js",
        "./migrator": "./migrator.js",
      },
    }),
  );
  put("node_modules/better-sqlite3/package.json", '{"name":"better-sqlite3","main":"index.js"}');
  put(
    "node_modules/drizzle-kit/api.js",
    `exports.generateSQLiteDrizzleJson = async (_s, prevId) => ({ version: "6", dialect: "sqlite", id: "new", prevId, tables: {}, views: {}, enums: {}, _meta: { tables: {}, columns: {} }, internal: {} });
exports.generateSQLiteMigration = async () => ["CREATE TABLE added (x integer);"];`,
  );
  put(
    "node_modules/drizzle-kit/package.json",
    '{"name":"drizzle-kit","exports":{"./api":"./api.js"}}',
  );
  put("src/db/schema.ts", "export const schema = 1;\n");
  for (const [i, [tag, when]] of entries.entries()) {
    put(`drizzle/${tag}.sql`, `CREATE TABLE ${tag} (x integer);`);
    put(
      `drizzle/meta/${String(i).padStart(4, "0")}_snapshot.json`,
      JSON.stringify({
        version: "6",
        dialect: "sqlite",
        id: `id${i}`,
        prevId: "p",
        tables: {},
        views: {},
        enums: {},
        _meta: { tables: {}, columns: {} },
        internal: {},
      }),
    );
  }
  put(
    "drizzle/meta/_journal.json",
    JSON.stringify({
      version: "7",
      dialect: "sqlite",
      entries: entries.map(([tag, when], idx) => ({
        idx,
        version: "6",
        when,
        tag,
        breakpoints: true,
      })),
    }),
  );
  return dir;
}

/** The tables of the app's database, and its ledger. */
async function state(dir: string): Promise<{ tables: string[]; ledger: number[] }> {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(join(dir, "data", "db", "app.db"));
  const tables = (
    db
      .prepare(
        "select name from sqlite_master where type = 'table' and name not like '\\_\\_%' escape '\\' and name not like 'sqlite_%' order by name",
      )
      .all() as { name: string }[]
  ).map((r) => r.name);
  const has = db
    .prepare("select 1 as x from sqlite_master where name = '__drizzle_migrations'")
    .get();
  const ledger = has
    ? (
        db.prepare("select created_at from __drizzle_migrations order by rowid").all() as {
          created_at: number;
        }[]
      ).map((r) => Number(r.created_at))
    : [];
  db.close();
  return { tables, ledger };
}

const said = () => {
  const lines: string[] = [];
  return { io: { err: (t: string) => void lines.push(t) }, lines };
};

test("a normal run applies the pending tail, in order, and an unchanged app applies nothing", async () => {
  const dir = app([
    ["a", 100],
    ["b", 200],
  ]);
  const { io, lines } = said();
  const r0 = applyMigrations(dir, io);
  expect(r0).toBe(true);
  expect(await state(dir)).toEqual({ tables: ["a", "b"], ledger: [100, 200] });
  expect(applyMigrations(dir, io)).toBe(true);
  expect(await state(dir)).toEqual({ tables: ["a", "b"], ledger: [100, 200] });
  expect(lines).toEqual([]);
  // Several new ones, later than the newest applied.
  const more = JSON.parse(readFileSync(join(dir, "drizzle/meta/_journal.json"), "utf8"));
  for (const [i, tag, when] of [
    [2, "c", 300],
    [3, "d", 400],
  ] as const) {
    writeFileSync(join(dir, `drizzle/${tag}.sql`), `CREATE TABLE ${tag} (x integer);`);
    more.entries.push({ idx: i, version: "6", when, tag, breakpoints: true });
  }
  writeFileSync(join(dir, "drizzle/meta/_journal.json"), JSON.stringify(more));
  expect(applyMigrations(dir, io)).toBe(true);
  expect((await state(dir)).tables).toEqual(["a", "b", "c", "d"]);
});

test("a pending migration older than, or as old as, the newest applied is refused by tag, nothing changes", async () => {
  for (const when of [150, 200]) {
    const dir = app([
      ["a", 100],
      ["b", 200],
    ]);
    const { io, lines } = said();
    expect(applyMigrations(dir, io)).toBe(true);
    const journal = JSON.parse(readFileSync(join(dir, "drizzle/meta/_journal.json"), "utf8"));
    writeFileSync(join(dir, "drizzle/c.sql"), "CREATE TABLE c (x integer);");
    journal.entries.push({ idx: 2, version: "6", when, tag: "c", breakpoints: true });
    writeFileSync(join(dir, "drizzle/meta/_journal.json"), JSON.stringify(journal));
    expect(applyMigrations(dir, io)).toBe(false);
    // The tag is named, the way on is given, and the database is as it was (no table c).
    expect(lines.join("")).toContain("Migration c is older");
    expect(lines.join("")).toContain("reviewed recovery on a copy");
    expect(await state(dir)).toEqual({ tables: ["a", "b"], ledger: [100, 200] });
  }
});

/** The app's own server at its start: its real src/db/index.ts, in a process of its own. */
function server(dir: string, meet: string) {
  const text = readFileSync(
    new URL("../../adapter-tanstack/templates/src/db/index.ts", import.meta.url),
    "utf8",
  );
  mkdirSync(join(dir, "src/kit"), { recursive: true });
  writeFileSync(
    join(dir, "src/db/index.ts"),
    text
      .replace('"./schema"', '"./schema.ts"')
      .replace('"./changed-values"', '"./changed-values.ts"'),
  );
  cpSync(
    new URL("../../adapter-tanstack/templates/src/db/changed-values.ts", import.meta.url),
    join(dir, "src/db/changed-values.ts"),
  );
  writeFileSync(
    join(dir, "src/kit/visitor.ts"),
    'export const dataDir = "data", demo = false, visitor = () => undefined;\n',
  );
  writeFileSync(
    join(dir, "src/kit/people-match.ts"),
    "export const fold = (text) => text;\nexport const sortKey = fold;\n",
  );
  writeFileSync(
    join(dir, "package.json"),
    '{"name":"app","type":"module","imports":{"#/*":"./src/*.ts"}}',
  );
  const child = spawn(process.execPath, ["src/db/index.ts"], {
    cwd: dir,
    env: { ...process.env, MEET: meet },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let err = "";
  child.stderr.on("data", (d) => {
    err += d;
  });
  const done = once(child, "exit").then(([code]) => ({ code, err }));
  return { child, done };
}

test("the app's server and Studio migrating in the same moment apply a migration once (T5057)", async () => {
  // A rebuilt table: it can run twice without an error, so nothing but the ledger tells.
  const dir = app([["a", 100]]);
  writeFileSync(
    join(dir, "drizzle/a.sql"),
    "DROP TABLE IF EXISTS a;--> statement-breakpoint\nCREATE TABLE a (x integer);",
  );
  const meet = join(dir, "meet");
  mkdirSync(meet);
  const looked = async () => {
    for (let i = 0; i < 300 && readdirSync(meet).length === 0; i++)
      await new Promise((r) => setTimeout(r, 50));
    expect(readdirSync(meet)).toHaveLength(1);
  };
  const { io, lines } = said();
  vi.stubEnv("MEET", meet);
  try {
    const app = server(dir, meet);
    await looked();
    expect([applyMigrations(dir, io), lines]).toEqual([true, []]);
    expect(await app.done).toMatchObject({ code: 0 });
    expect(await state(dir)).toEqual({ tables: ["a"], ledger: [100] });
    // One that is stopped in the middle keeps nobody waiting.
    rmSync(join(dir, "data"), { recursive: true });
    for (const f of readdirSync(meet)) rmSync(join(meet, f));
    const stopped = server(dir, meet);
    await looked();
    expect(existsSync(join(dir, "data/db/migrating.lock"))).toBe(true);
    stopped.child.kill("SIGKILL");
    await stopped.done;
    expect(applyMigrations(dir, io)).toBe(true);
    expect(await state(dir)).toEqual({ tables: ["a"], ledger: [100] });
  } finally {
    vi.unstubAllEnvs();
  }
}, 60_000);

test("a list with a repeated migration is refused as it is, wherever the copy stands (T5057)", async () => {
  // The same content and time do not say that a second run changed nothing.
  for (const [applied, says] of [
    [["a", "b", "b"], "Migration b is listed more than once as applied (RepeatedMigrationsError)"],
    [
      ["a", "b", "b", "b"],
      "Migration b is listed more than once as applied (RepeatedMigrationsError)",
    ],
    [["a", "b", "a"], "#2 is applied in the database but not in the journal"],
    [["a", "a", "x"], "Migration a is listed more than once as applied"],
  ] as const) {
    const dir = app([
      ["a", 100],
      ["b", 200],
    ]);
    mkdirSync(join(dir, "data/db"), { recursive: true });
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(join(dir, "data/db/app.db"));
    db.exec(
      "create table __drizzle_migrations (id SERIAL PRIMARY KEY, hash text not null, created_at numeric)",
    );
    const at: Record<string, number> = { a: 100, b: 200, x: 300 };
    for (const tag of applied)
      db.prepare("insert into __drizzle_migrations (hash, created_at) values (?, ?)").run(
        row(tag, at[tag] ?? 0).hash,
        at[tag] ?? 0,
      );
    const rows = () =>
      db.prepare("select rowid, hash, created_at from __drizzle_migrations order by rowid").all();
    const before = rows();
    const { io, lines } = said();
    expect(applyMigrations(dir, io)).toBe(false);
    expect(lines.join("")).toContain(says);
    expect(rows()).toEqual(before);
    db.close();
  }
});

test("what only the app's own start can put right or refuse is left to it", () => {
  const dir = app([["a", 100]]);
  const { io, lines } = said();
  mkdirSync(join(dir, "data/db"), { recursive: true });
  const cut = join(dir, "data/db/before-migration.db.1");
  writeFileSync(cut, "");
  expect(applyMigrations(dir, io)).toBeUndefined();
  rmSync(cut);
  const path = join(dir, "drizzle/a.sql");
  const own = readFileSync(path, "utf8");
  writeFileSync(path, `${own}--> statement-breakpoint\nATTACH 'other.db' AS o;`);
  expect(applyMigrations(dir, io)).toBeUndefined();
  writeFileSync(path, own);
  expect([applyMigrations(dir, io), lines]).toEqual([true, []]);
});

test("an interior gap with a later entry applied is refused; a ledger longer than the journal too", async () => {
  const dir = app([
    ["a", 100],
    ["b", 200],
    ["c", 300],
  ]);
  const { io, lines } = said();
  expect(applyMigrations(dir, io)).toBe(true);
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(join(dir, "data", "db", "app.db"));
  db.exec("delete from __drizzle_migrations where created_at = 200");
  db.close();
  expect(applyMigrations(dir, io)).toBe(false);
  expect(lines.join("")).toContain("Migration b is not what the database applied");
  expect((await state(dir)).ledger).toEqual([100, 300]);
});

test("createMigration stamps a time later than the last one when the clock was put back", async () => {
  const dir = app([["0000_a", 1_000_000_000_000]]);
  // Now is far earlier than the last entry (the clock was put back).
  vi.useFakeTimers({ now: 5_000, toFake: ["Date"] });
  expect(await createMigration(dir, captureIo(), { name: "b", renames: [], apply: false })).toBe(
    true,
  );
  const entries = JSON.parse(readFileSync(join(dir, "drizzle/meta/_journal.json"), "utf8")).entries;
  expect(entries.map((e: { when: number }) => e.when)).toEqual([
    1_000_000_000_000, 1_000_000_000_001,
  ]);
  // On a clock that is right, the time is the clock's.
  vi.setSystemTime(2_000_000_000_000);
  expect(await createMigration(dir, captureIo(), { name: "c", renames: [], apply: false })).toBe(
    true,
  );
  const after = JSON.parse(readFileSync(join(dir, "drizzle/meta/_journal.json"), "utf8")).entries;
  expect(after.at(-1).when).toBe(2_000_000_000_000);
});

test("after the command line made migrations, this operation's entries are later than the one before, the older ones untouched", () => {
  // The clock was put back: drizzle-kit stamped 10 and 20 after an entry at 5000 (the first two entries are history).
  const dir = app([
    ["a", 9000],
    ["b", 5000],
    ["c", 10],
    ["d", 20],
  ]);
  const journal = join(dir, "drizzle/meta/_journal.json");
  raiseJournalTimes(journal, 2);
  const times = JSON.parse(readFileSync(journal, "utf8")).entries.map(
    (e: { when: number }) => e.when,
  );
  expect(times).toEqual([9000, 5000, 5001, 5002]);
});

test("verifyMigrations looks only: true when the ledger is the journal, false naming the tag when a row is missing, undefined when it cannot look", async () => {
  const dir = app([
    ["a", 100],
    ["b", 200],
    ["c", 300],
  ]);
  const { io, lines } = said();
  // No database yet: nothing to confirm, not a success.
  expect(verifyMigrations(dir, io)).toBeUndefined();
  expect(applyMigrations(dir, io)).toBe(true);
  expect(verifyMigrations(dir, io)).toBe(true);
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(join(dir, "data", "db", "app.db"));
  db.exec("delete from __drizzle_migrations where created_at = 300");
  db.close();
  expect(verifyMigrations(dir, io)).toBe(false);
  expect(lines.join("")).toContain("Migration c was not applied");
  // It applied nothing.
  expect((await state(dir)).ledger).toEqual([100, 200]);
  // A project whose packages cannot be loaded cannot be looked at: unknown.
  const bare = app([["a", 100]]);
  rmSync(join(bare, "node_modules"), { recursive: true });
  expect(verifyMigrations(bare, io)).toBeUndefined();
});

test("the journal's times are only raised for this operation's entries; an unreadable or shorter journal throws and nothing is written", () => {
  const dir = app([
    ["a", 9000],
    ["b", 5000],
    ["c", 10],
  ]);
  const journal = join(dir, "drizzle/meta/_journal.json");
  // Fewer entries than there were before: history would be rewritten, so it is a failure.
  const before = readFileSync(journal, "utf8");
  expect(() => raiseJournalTimes(journal, 4)).toThrow("fewer entries");
  expect(readFileSync(journal, "utf8")).toBe(before);
  writeFileSync(journal, "{ not json");
  expect(() => raiseJournalTimes(journal, 1)).toThrow();
  expect(readFileSync(journal, "utf8")).toBe("{ not json");
  // No journal at all: nothing to order when there was none before; gone history is a failure.
  rmSync(journal);
  expect(() => raiseJournalTimes(journal, 0)).not.toThrow();
  expect(() => raiseJournalTimes(journal, 3)).toThrow();
});
