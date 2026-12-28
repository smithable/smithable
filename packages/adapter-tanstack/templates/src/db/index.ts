// Smithable app kit: opens the SQLite database under DATA_DIR and applies pending migrations.
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { fold } from "#/kit/people-match";
import { dataDir, demo, visitor } from "#/kit/visitor";
import * as schema from "./schema";

mkdirSync(join(dataDir, "db"), { recursive: true });

/** Opens a database as the app uses it, with fold() for searching: SQLite's own lower() knows only A to Z. */
function connect(file: string): Database.Database {
  const handle = new Database(file);
  handle.pragma("journal_mode = WAL");
  handle.pragma("foreign_keys = ON");
  handle.function("fold", { deterministic: true }, (value) =>
    value === null ? null : fold(String(value)),
  );
  return handle;
}

const sqlite = connect(join(dataDir, "db", "app.db"));

const own = drizzle(sqlite, { schema, casing: "snake_case" });
/** The database: the app's own, or in a demo the request's visitor's copy (src/kit/visitor.ts). */
export const db: typeof own = demo ? visitorDb() : own;

// The migrator applies a migration only if its time is later than the newest applied one, so one
// that is not (a clock put back when it was made) would be skipped and the app would start on an
// incomplete schema. The applied migrations must be the journal's first ones, in order, and each
// pending one later than the newest applied; after the run, every entry must be applied. Else the
// app does not start, and nothing is replayed or edited. A database that has more applied than the
// journal lists (an older build started again after a newer one migrated it, which a rollback
// after an additive migration does on purpose) is fine as long as the journal's own come first.
function checkMigrations(complete: boolean) {
  const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as {
    entries: { tag: string }[];
  };
  const files = readMigrationFiles({ migrationsFolder: "drizzle" });
  const tag = (i: number) => journal.entries[i]?.tag ?? `#${i}`;
  const has = sqlite
    .prepare("select 1 from sqlite_master where type = 'table' and name = '__drizzle_migrations'")
    .get();
  const rows = has
    ? (sqlite.prepare("select hash, created_at from __drizzle_migrations order by rowid").all() as {
        hash: string;
        created_at: number | string;
      }[])
    : [];
  const stop = (i: number, why: string) => {
    throw new Error(
      `Migration ${tag(i)} ${why}. Pause schema changes, keep the project and its database together, and ask for a reviewed recovery on a copy.`,
    );
  };
  rows.forEach((row, i) => {
    const file = files[i];
    if (file && (row.hash !== file.hash || Number(row.created_at) !== file.folderMillis))
      stop(i, "is not what the database applied at its place in the journal");
  });
  const newest = Math.max(-Infinity, ...rows.map((r) => Number(r.created_at)));
  files.forEach((file, i) => {
    if (i >= rows.length && file.folderMillis <= newest)
      stop(i, "is older than one already applied, so it would be skipped");
  });
  if (complete && files.length > rows.length) stop(rows.length, "was not applied");
  if (rows.length > files.length) checkColumns(files.length - 1);
}

/** How many migrations the database has; undefined when it is new. */
function appliedCount(): number | undefined {
  const has = sqlite
    .prepare("select 1 from sqlite_master where type = 'table' and name = '__drizzle_migrations'")
    .get();
  if (!has) return undefined;
  return (sqlite.prepare("select count(*) as n from __drizzle_migrations").get() as { n: number })
    .n;
}

// A change and the undo that takes it back leave the app, and its records, as they were. An undo's
// migration says in its first line which it takes back: where both are still to come, with nothing
// between them, they are listed as applied and not run.
function toRun() {
  const applied = appliedCount() ?? 0;
  const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as {
    entries: { tag: string }[];
  };
  const files = readMigrationFiles({ migrationsFolder: "drizzle" });
  const open: number[] = [];
  const skipped = new Set<number>();
  for (let i = applied; applied > 0 && i < files.length; i++) {
    const back = /^-- Takes back ([\w, -]+)\n/.exec(files[i]?.sql[0] ?? "")?.[1]?.split(", ") ?? [];
    const last = open.slice(open.length - back.length);
    if (back.length > 0 && last.map((j) => journal.entries[j]?.tag).join() === back.join()) {
      open.length -= back.length;
      for (const j of [...last, i]) skipped.add(j);
    } else open.push(i);
  }
  return { applied, files, tags: journal.entries.map((e) => e.tag), open, skipped };
}
// Applies what is to come on a database that has migrations; false when it has none yet. In one
// transaction that holds off every other writer, so what is checked and copied is what is migrated.
function applyPending(): boolean {
  const run = toRun();
  const { applied, files, skipped } = run;
  if (applied === 0) return false;
  if (files.length <= applied) return true;
  const list = sqlite.prepare("insert into __drizzle_migrations (hash, created_at) values (?, ?)");
  const apply = sqlite.transaction(() => {
    // In development the change itself asked.
    const check = import.meta.env?.DEV ? undefined : deletes(run);
    for (const [i, file] of files.entries()) {
      if (i < applied) continue;
      if (!skipped.has(i)) for (const statement of file.sql) sqlite.exec(statement);
      list.run(file.hash, file.folderMillis);
    }
    const agreed = check?.();
    keepCopy();
    if (agreed) appendFileSync(AGREED, `${agreed}\n`, { flush: true });
  });
  apply.immediate();
  return true;
}

// What the tables hold: their records, and the values (not blank) in each `table.column`. Of the
// tables in `untrashed`, only what is not in the trash.
function held(untrashed: string[] = []): Map<string, number> {
  const found = new Map<string, number>();
  const tables = sqlite
    .prepare("select name from sqlite_master where type = 'table'")
    .pluck()
    .all();
  for (const table of tables as string[]) {
    const columns = sqlite.prepare("select name from pragma_table_info(?)").pluck().all(table);
    const row = sqlite
      .prepare(
        `select count(*) as n${columns.map((c, i) => `, count(nullif("${c}", '')) as c${i}`).join("")} from "${table}"${untrashed.includes(table) ? " where deleted_at is null" : ""}`,
      )
      .get() as Record<string, number>;
    found.set(table, row.n ?? 0);
    for (const [i, column] of columns.entries()) found.set(`${table}.${column}`, row[`c${i}`] ?? 0);
  }
  return found;
}

// A version that deletes what people saved here starts only when that was agreed to: a table or a
// column that goes with something in it, or one that holds less once the migrations have run.
// MIGRATION_DELETES agrees to those it names, for this very plan: how many migrations the database
// has, and the name and text of each, those to come too. Any other plan, or another table or
// column, is asked again. Each yes counts once: the used ones are kept beside the database, so an
// older copy put back is not emptied by a yes from before. Called before the migrations run, and
// what it gives after them, in the same transaction: a refusal leaves everything as it was, the
// copy from before the last migration too.
const AGREED = join(dataDir, "db", "agreed-deletes");
function deletes({ applied, files, tags, open }: ReturnType<typeof toRun>) {
  const shape = (i: number) => {
    const { tables } = JSON.parse(
      readFileSync(`drizzle/meta/${String(i).padStart(4, "0")}_snapshot.json`, "utf8"),
    ) as { tables: Record<string, { name: string; columns: Record<string, { name: string }> }> };
    return Object.values(tables).flatMap(({ name, columns }) => [
      name,
      ...Object.values(columns).map((column) => `${name}.${column.name}`),
    ]);
  };
  // Each table and `table.column` by its name on the way, and the one the database has it under.
  const names = new Map(shape(applied - 1).map((name) => [name, name]));
  const under = (key: string) => [...names].filter(([k]) => k === key || k.startsWith(`${key}.`));
  const goes: string[] = [];
  const drop = (key: string) => {
    const name = names.get(key);
    if (name) goes.push(name);
    for (const [k] of under(key)) names.delete(k);
  };
  for (const i of open) {
    const sql = files[i]?.sql.join("\n") ?? "";
    for (const [, dropped, table = "", column, to, gone] of sql.matchAll(
      /DROP TABLE (?:IF EXISTS )?`([^`]+)`|ALTER TABLE `([^`]+)` (?:RENAME (?:COLUMN `([^`]+)` )?TO `([^`]+)`|DROP COLUMN `([^`]+)`)/gi,
    )) {
      // A table rebuilt is dropped once its rows are in the new one, which then takes its name.
      if (dropped && !sql.includes(`ALTER TABLE \`__new_${dropped}\` RENAME TO`)) drop(dropped);
      if (dropped || table.startsWith("__new_")) continue;
      if (gone) drop(`${table}.${gone}`);
      if (!to) continue;
      const [from, now] = column ? [`${table}.${column}`, `${table}.${to}`] : [table, to];
      drop(now);
      for (const [key, name] of under(from)) {
        names.delete(key);
        names.set(now + key.slice(from.length), name);
      }
    }
    const left = new Set(shape(i));
    for (const key of [...names.keys()]) if (!left.has(key)) drop(key);
  }
  // What the app's own migrations take along with a trash or a kind of record that goes.
  const along = new Set<string>();
  for (const statement of open.flatMap((i) => files[i]?.sql ?? [])) {
    const [, row, table, column] =
      /^\s*(?:DELETE FROM `([^`]+)`|UPDATE `([^`]+)` SET `([^`]+)` = NULL) WHERE [^;]*`__trash`/.exec(
        statement,
      ) ??
      /^\s*DELETE FROM `(record_links|sent_documents|sequences)`/.exec(statement) ??
      [];
    if (row || table) along.add(row ?? `${table}.${column}`);
  }
  const before = held();
  const untrashed = goes.flatMap((name) => /^([^.]+)\.deleted_at$/.exec(name)?.[1] ?? []);
  const kept = untrashed.length > 0 ? held(untrashed) : before;
  /** The yes that was used, to be kept with the used ones. */
  return (): string | undefined => {
    const after = held();
    const lost = new Map(goes.map((name) => [name, before.get(name) ?? 0]));
    const some = [...lost.values()].some((n) => n > 0);
    for (const [now, name] of names) {
      if (some && (along.has(now) || along.has(now.split(".")[0] ?? ""))) continue;
      lost.set(name, (kept.get(name) ?? 0) - (after.get(now) ?? 0));
    }
    // A table that lost records says it for its columns.
    const says = [...lost].filter(
      ([name, n]) =>
        n > 0 && !(name.includes(".") && (lost.get(name.split(".")[0] ?? "") ?? 0) > 0),
    );
    const plan = createHash("sha256")
      .update([applied, ...files.map((f, i) => `${tags[i]} ${f.hash}`)].join("\n"))
      .digest("hex")
      .slice(0, 32);
    const [yes = "", agreed = ""] = (process.env.MIGRATION_DELETES ?? "").split(":");
    const used = existsSync(AGREED) ? readFileSync(AGREED, "utf8").split("\n") : [];
    const counts = yes.startsWith(`${plan}.`) && !used.includes(yes);
    if (says.every(([name]) => counts && agreed.split(",").includes(name)))
      return counts && goes.length + says.length > 0 ? yes : undefined;
    throw new Error(
      `This version deletes ${says.map(([name, n]) => `${name} (${n === 1 ? "1 record" : `${n} records`})`).join(", ")}, and they do not come back. Nothing has changed yet. To delete them, start it with MIGRATION_DELETES=${plan}.${randomUUID().slice(0, 8)}:${says.map(([name]) => name).join(",")}`,
    );
  };
}

// A database that a newer version migrated runs an older one only while it still has every column
// that one reads: a start without them would fail later, page by page.
function checkColumns(last: number) {
  const file = `drizzle/meta/${String(last).padStart(4, "0")}_snapshot.json`;
  if (!existsSync(file)) return;
  const { tables } = JSON.parse(readFileSync(file, "utf8")) as {
    tables: Record<string, { columns: Record<string, unknown> }>;
  };
  for (const [table, { columns }] of Object.entries(tables)) {
    const has = sqlite.prepare("select name from pragma_table_info(?)").pluck().all(table);
    const gone = Object.keys(columns).filter((column) => !has.includes(column));
    if (gone.length > 0)
      throw new Error(
        `The database was migrated by a newer version of this app and no longer has ${table}.${gone.join(`, ${table}.`)}, which this version reads. Start that newer version again, keep the project and its database together, and ask for a reviewed recovery on a copy.`,
      );
  }
}

// A new version with a migration to apply first keeps a copy of the database as it is
// (db/before-migration.db, the last one only): whoever deploys the app puts it back if this
// version then fails to come up, so a rollback never runs old code on a changed schema.
function keepCopy() {
  const copy = join(dataDir, "db", "before-migration.db");
  rmSync(`${copy}.new`, { force: true });
  // On a connection of its own: SQLite makes no copy inside a transaction.
  const reader = connect(join(dataDir, "db", "app.db"));
  try {
    reader.exec(`VACUUM INTO '${copy.replace(/'/g, "''")}.new'`);
  } finally {
    reader.close();
  }
  renameSync(`${copy}.new`, copy);
}

// The migrator reads what is applied before its transaction begins, so two processes that start
// in the same moment could both apply the same migration. One at a time: the others wait here,
// and the lock goes with its process however that ends.
const turn = new Database(join(dataDir, "db", "migrating.lock"), { timeout: 60_000 });

// Some changes rebuild a table (e.g. making a column required). SQLite only lets a migration do
// that with foreign keys off, and ignores switching them off inside the migration's transaction;
// so they are off around it, and every reference is checked afterwards.
sqlite.pragma("foreign_keys = OFF");
try {
  turn.exec("BEGIN EXCLUSIVE");
  checkMigrations(false);
  if (!applyPending()) migrate(own, { migrationsFolder: "drizzle" });
  checkMigrations(true);
  const broken = sqlite.pragma("foreign_key_check") as unknown[];
  if (broken.length > 0) throw new Error(`A migration left ${broken.length} broken references.`);
  // Visitors' copies from before a start are made from an older database (and its migrations): gone.
  if (demo) rmSync(join(dataDir, "visitors"), { recursive: true, force: true });
} finally {
  sqlite.pragma("foreign_keys = ON");
  turn.close();
}

/** Open visitor databases at once, the least recently used closed first. */
const OPEN = 100;
/** A visitor idle this long is forgotten, their copy deleted. */
const IDLE = 60 * 60_000;
/**
 * At most this many visitors' copies are kept (DEMO_VISITORS_KEPT, 500 unless set); the least
 * recently seen go first.
 */
const KEPT = Number(process.env.DEMO_VISITORS_KEPT) || 500;

/**
 * A demo's database (DEMO_VISITORS=1): every call goes to the request's visitor's copy, made from
 * the app's own (as the seed and the hourly reset leave it) on their first request, kept open for
 * the next; outside a request, the app's own. Visitors idle an hour are deleted.
 */
function visitorDb(): typeof own {
  const root = join(dataDir, "visitors");
  const open = new Map<string, { sqlite: Database.Database; db: typeof own }>();
  const seen = new Map<string, number>();
  const close = (id: string) => {
    open.get(id)?.sqlite.close();
    open.delete(id);
  };
  const forget = (id: string) => {
    close(id);
    seen.delete(id);
    rmSync(join(root, id), { recursive: true, force: true });
  };
  const forVisitor = (id: string): typeof own => {
    // The latest seen last, so the visitors seen longest ago are first in line to go.
    seen.delete(id);
    seen.set(id, Date.now());
    const kept = open.get(id);
    if (kept) {
      // The latest used last, so the least recently used are first in line to close.
      open.delete(id);
      open.set(id, kept);
      return kept.db;
    }
    const file = join(root, id, "app.db");
    if (!existsSync(file)) {
      // A new copy past the limit takes the place of the visitor seen longest ago.
      for (const [old] of seen) {
        if (seen.size <= KEPT) break;
        forget(old);
      }
      mkdirSync(join(root, id), { recursive: true });
      sqlite.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    }
    const handle = connect(file);
    const entry = { sqlite: handle, db: drizzle(handle, { schema, casing: "snake_case" }) };
    open.set(id, entry);
    for (const old of open.keys()) {
      if (open.size <= OPEN) break;
      close(old);
    }
    return entry.db;
  };
  setInterval(() => {
    for (const [id, at] of seen) if (Date.now() - at >= IDLE) forget(id);
  }, 5 * 60_000).unref();
  return new Proxy(own, {
    get(_, key) {
      const id = visitor();
      const target = id ? forVisitor(id) : own;
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
