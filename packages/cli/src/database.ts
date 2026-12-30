import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  copyFileSync,
  cpSync,
  existsSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import type { OwnTimes, SignInRows } from "@smithable/adapter-tanstack";
import { asChild, asProject, stopIfAlone } from "./as-project.js";
import { heldDigest } from "./held-records.js";
import { type AppliedMigration, repeatedEnd } from "./repeated-migrations.js";
import { childOptions } from "./secrets.js";
import { keyOf, madeAt, projectMigrations, takenBack } from "./taken-back.js";
import { markChanged } from "./tree-files.js";

/** The development database, as the app's src/db/index.ts opens it. */
/**
 * How long a connection waits for the app's own write to finish (the preview's dev server holds
 * the database during a change and its audit line) before giving up with "database is locked".
 */
export const BUSY_MS = 5000;

export function databasePath(dir: string): string {
  return join(dir, "data", "db", "app.db");
}

/** Ask the dev server to reload the module that opens the database when its file is replaced. */
export function reopenDatabase(dir: string): void {
  markChanged(join(dir, "src", "db", "index.ts"));
}

const REOPEN_WARNING = "Restart the dev server to open the restored development database.";

function snapshotPath(dir: string, id: string): string {
  return join(dir, "data", ".smithable", "snapshots", `${id}.db`);
}

/** The copies a person was told of by name: as a cut-off change left the database, and from before one that failed. */
const TOLD = /^(cut-off|failed)-/;
/** The newest of them stay, for this long at most. */
const TOLD_KEPT = 5;
const TOLD_DAYS = 30;

/** Whether the copy of the dev database a change saved is still there. */
export function hasSnapshot(dir: string, id: string): boolean {
  return existsSync(snapshotPath(dir, id));
}

/** How many people hold each role in the development database (none when there is none). */
function roleHoldersHere(dir: string): Map<string, number> | undefined {
  const holders = new Map<string, number>();
  // No database, or an app without sign-in: nobody holds a role.
  if (!existsSync(databasePath(dir))) return holders;
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(databasePath(dir), { readOnly: true, timeout: BUSY_MS });
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'user'").get())
      return holders;
    const rows = db.prepare('SELECT role, count(*) AS n FROM "user" GROUP BY role').all() as {
      role: string | null;
      n: number;
    }[];
    for (const row of rows) if (row.role) holders.set(row.role, Number(row.n));
    return holders;
  } catch {
    // Locked or unreadable: unknown, never "nobody".
    return undefined;
  } finally {
    db?.close();
  }
}

/** Saves a consistent copy of the dev database (if there is one). Returns whether it did. */
function snapshotDatabaseHere(dir: string, id: string): boolean {
  if (!existsSync(databasePath(dir))) return false;
  copyTo(dir, snapshotPath(dir, id));
  return true;
}

function copyTo(dir: string, target: string): void {
  stopIfAlone(dir);
  mkdirSync(join(target, ".."), { recursive: true });
  // Under a name of its own until it is whole: one that comes late replaces no newer copy. Left by a
  // kill, it goes with the snapshots that undo no longer reaches.
  const making = join(dirname(target), `making-${randomUUID()}.db`);
  try {
    vacuumInto(dir, making);
    stopIfAlone(dir);
    renameSync(making, target);
  } finally {
    rmSync(making, { force: true });
  }
}

/** The dev database written to `target`, where nothing may be. */
function vacuumInto(dir: string, target: string): void {
  const db = new DatabaseSync(databasePath(dir), { timeout: BUSY_MS });
  try {
    db.exec(`VACUUM INTO '${target.replaceAll("'", "''")}'`);
  } finally {
    db.close();
  }
}

/**
 * The name of a copy of the database as a cut-off change left it: the first as it was found, and
 * the next ones, each from a later try at putting it back, by their number.
 */
export const cutOffName = (id: string, copy: number) =>
  `cut-off-${id}${copy > 1 ? `-${copy}` : ""}`;

/** The number of the newest copy of a cut-off change's database; 0 when there is none. */
function newestCutOffHere(dir: string, id: string): number {
  const folder = dirname(snapshotPath(dir, id));
  if (!existsSync(folder)) return 0;
  const first = cutOffName(id, 1);
  const numbers = readdirSync(folder).map((f) => {
    if (f === `${first}.db`) return 1;
    const later = f.startsWith(`${first}-`)
      ? /^([1-9]\d{0,8})\.db$/.exec(f.slice(first.length + 1))
      : null;
    return Number(later?.[1] ?? 0);
  });
  return Math.max(0, ...numbers);
}

/**
 * Before a cut-off change's database goes back: a copy of it as it is now, beside the earlier ones,
 * which are never written over. None is made when it is as the newest of them has it. Returns the
 * number of the copy that has the database as it is now (0 where there is neither); with `look`, of
 * the one that would. Undefined when the database went back already, with a snapshot that has one of
 * these marks.
 */
function keepCutOffHere(
  dir: string,
  id: string,
  look = false,
  marks: number[] = [],
): number | undefined {
  const newest = newestCutOffHere(dir, id);
  if (!existsSync(databasePath(dir))) return newest;
  if (look && !newest) return 1;
  // One left behind by a kill goes with the snapshots that undo no longer reaches.
  const path = snapshotPath(dir, `compare-${randomUUID()}`);
  stopIfAlone(dir);
  mkdirSync(dirname(path), { recursive: true });
  try {
    vacuumInto(dir, path);
    if (marks.includes(markOf(path))) return undefined;
    if (newest && sameCopy(path, snapshotPath(dir, cutOffName(id, newest)))) return newest;
    if (look) return newest + 1;
    // On the disk before it has the name: a copy half written never counts as one.
    const file = openSync(path, "r+");
    try {
      fsyncSync(file);
    } finally {
      closeSync(file);
    }
    // A link, since a rename would replace: a try that was killed may still have a child here, and
    // the one that comes second is refused.
    stopIfAlone(dir);
    linkSync(path, snapshotPath(dir, cutOffName(id, newest + 1)));
    return newest + 1;
  } finally {
    rmSync(path, { force: true });
  }
}

/**
 * The mark the dev database got with the snapshot last put back with one; 0 for none. Opened as one
 * that may write: a restore killed half way leaves a journal, which SQLite then takes back first.
 * Whoever may only read is refused until that is done.
 */
function databaseMarkHere(dir: string): number {
  return existsSync(databasePath(dir)) ? markOf(databasePath(dir)) : 0;
}

function markOf(path: string): number {
  const db = openThere(path);
  try {
    return Number(db.prepare("PRAGMA application_id").get()?.application_id ?? 0);
  } finally {
    db.close();
  }
}

/** Whether two copies made by `VACUUM INTO` are the same, byte for byte: those of an unchanged database are. */
function sameCopy(one: string, other: string): boolean {
  const size = statSync(one).size;
  if (statSync(other, { throwIfNoEntry: false })?.size !== size) return false;
  const files = [openSync(one, "r")];
  try {
    files.push(openSync(other, "r"));
    const parts = files.map(() => Buffer.alloc(1 << 20));
    for (let at = 0; at < size; ) {
      const read = files.map((file, i) => readSync(file, parts[i] as Buffer, 0, 1 << 20, at));
      const [a, b] = parts.map((part, i) => part.subarray(0, read[i])) as [Buffer, Buffer];
      if (!a.length || !a.equals(b)) return false;
      at += a.length;
    }
    return true;
  } finally {
    for (const file of files) closeSync(file);
  }
}

/**
 * These copies of a cut-off change's database are named to a person now: they count from today
 * among those `pruneSnapshots` spares.
 */
function tellCutOffHere(dir: string, id: string, copies: number[]): void {
  const now = new Date();
  for (const copy of copies) {
    stopIfAlone(dir);
    try {
      utimesSync(snapshotPath(dir, cutOffName(id, copy)), now, now);
    } catch {
      // It keeps the time it has.
    }
  }
}

/** Beside the snapshots: folders to try a migration in. */
const trials = (dir: string) => join(dir, "data", ".smithable", "trials");

/**
 * Clears the folders a killed try left, by the name a try gives them. Only while the project is held:
 * no other try is under way then. What else lies there stays, and so does the one the app's own
 * database is in, when that is a link.
 */
function sweepTrialsHere(dir: string): void {
  stopIfAlone(dir);
  if (!existsSync(trials(dir))) return;
  const at = realpathSync(trials(dir));
  const own = existsSync(databasePath(dir)) ? realpathSync(databasePath(dir)) : "";
  for (const entry of readdirSync(at, { withFileTypes: true }))
    if (
      entry.isDirectory() &&
      /^trial-\w{6}$/.test(entry.name) &&
      !own.startsWith(join(at, entry.name) + sep)
    ) {
      stopIfAlone(dir);
      rmSync(join(at, entry.name), { recursive: true, force: true });
    }
}

/**
 * A database that has run the project's first `first` migrations and no other: the snapshot `older`
 * when its own list says that it is one, else a new one with no records.
 */
function standBefore(dir: string, target: string, first: number, older?: string): void {
  const files = projectMigrations(dir)
    .slice(0, first)
    .map((f) => ({ ...f, hash: createHash("sha256").update(f.sql).digest("hex") }));
  if (older && hasSnapshot(dir, older)) {
    const from = snapshotPath(dir, older);
    let has: ReturnType<typeof appliedIn> | undefined;
    try {
      has = appliedIn(from);
    } catch {
      // Without a list that can be read it does not say where it stands.
    }
    if (
      has?.length === first &&
      files.every((f, i) => has[i]?.hash === f.hash && Number(has[i]?.created_at) === f.when)
    ) {
      stopIfAlone(dir);
      copyFileSync(from, target);
      return;
    }
  }
  const db = new DatabaseSync(target);
  try {
    db.exec("PRAGMA foreign_keys = OFF; PRAGMA trusted_schema = OFF; BEGIN");
    for (const i of takenBack(files).open) db.exec(files[i]?.sql ?? "");
    db.exec(
      "CREATE TABLE __drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)",
    );
    const list = db.prepare("INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)");
    for (const f of files) list.run(f.hash, f.when);
    db.exec("COMMIT");
  } finally {
    db.close();
  }
}

/** Every row of a trial's database but its list of migrations, as one short text, and the length of that list. */
function databaseTextHere(folder: string): { rows: string; listed: number } {
  const db = new DatabaseSync(databasePath(folder), { readOnly: true, timeout: BUSY_MS });
  try {
    const text = createHash("sha256");
    const tables = db
      .prepare(
        "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT GLOB 'sqlite_*' AND name <> '__drizzle_migrations' ORDER BY name",
      )
      .all() as { name: string; sql: string }[];
    for (const { name, sql } of tables) {
      text.update(`${name}\n${sql}\n`);
      const rows = db.prepare(`SELECT * FROM "${name.replaceAll('"', '""')}"`);
      rows.setReadBigInts(true);
      for (const row of rows.iterate())
        text.update(`${JSON.stringify(row, (_, v) => (typeof v === "bigint" ? `${v}n` : v))}\n`);
    }
    return { rows: text.digest("hex"), listed: appliedIn(databasePath(folder)).length };
  } finally {
    db.close();
  }
}

/**
 * A folder to start the app in on a copy of the dev database as it is now, or with `stands` on one
 * from before the migrations after its `first`. It has the project's
 * migrations and `files`, copied, the installed packages, and a data folder that is the copy. Where
 * the app's imports lead is said here and not by the project, so they stay in this folder, and
 * neither DATA_DIR nor the app's own `data` leads to the database itself.
 */
function copyForTrialHere(
  dir: string,
  files: string[],
  stands?: { first: number; older?: string },
): string {
  sweepTrialsHere(dir);
  stopIfAlone(dir);
  mkdirSync(trials(dir), { recursive: true });
  // Made here under a name nobody knew, so nothing in it leads elsewhere and nothing is replaced.
  const folder = mkdtempSync(join(trials(dir), "trial-"));
  try {
    mkdirSync(join(folder, "data", "db"), { recursive: true });
    if (stands) standBefore(dir, databasePath(folder), stands.first, stands.older);
    else vacuumInto(dir, databasePath(folder));
    // What a link leads to, and not the link: a file's imports are found beside it.
    cpSync(join(dir, "drizzle"), join(folder, "drizzle"), { recursive: true, dereference: true });
    for (const path of files.filter((path) => existsSync(join(dir, path)))) {
      mkdirSync(dirname(join(folder, path)), { recursive: true });
      copyFileSync(join(dir, path), join(folder, path));
    }
    symlinkSync(join(resolve(dir), "node_modules"), join(folder, "node_modules"), "junction");
    const own = { type: "module", imports: { "#/*": "./src/*.ts" } };
    writeFileSync(join(folder, "package.json"), JSON.stringify(own));
    writeFileSync(
      join(folder, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { paths: { "#/*": ["./src/*"] } } }),
    );
    return folder;
  } catch (error) {
    dropTrialHere(folder);
    throw error;
  }
}

/** Only the folder that was made: what else lies beside it is not this one's to remove. */
function dropTrialHere(folder: string): void {
  rmSync(folder, { recursive: true, force: true });
}

export interface SnapshotRows {
  /** Rows added since the snapshot, and rows there before whose values changed since. */
  tables: { table: string; added: number; changed: number }[];
  /** A table without a stable, comparable primary key. */
  unknown: string[];
  /** A table whose columns changed since, with rows in it: its edits are undone too, uncounted. */
  reshaped: string[];
  /** Asked for with a question: those rows and what they hold, as one short text (heldDigest). */
  held?: string;
}

/** The migrations a database lists as applied, in their order. */
function appliedIn(path: string): AppliedMigration[] {
  const db = new DatabaseSync(path, { readOnly: true, timeout: BUSY_MS });
  try {
    return db
      .prepare("SELECT hash, created_at FROM __drizzle_migrations ORDER BY rowid")
      .all() as unknown as AppliedMigration[];
  } finally {
    db.close();
  }
}

/** The suffix already applied on the live database that an undo will deliberately replay from its snapshot. */
function replayedMigrationsHere(dir: string, older: string, current: string) {
  const before = appliedIn(snapshotPath(dir, older));
  let after = appliedIn(snapshotPath(dir, current));
  const repeated = repeatedEnd(after);
  if (repeated) {
    // Undo starts from the saved copy. Replay each journal entry once only when the whole
    // unique prefix matches the journal. Compare the saved copy with that prefix below.
    const files = projectMigrations(dir);
    if (
      files.length !== repeated.length ||
      !files.every(
        ({ sql, when }, i) =>
          after[i]?.hash === createHash("sha256").update(sql).digest("hex") &&
          Number(after[i]?.created_at) === when,
      )
    )
      return undefined;
    after = after.slice(0, repeated.length);
  }
  if (
    before.length > after.length ||
    before.some((row, i) => row.hash !== after[i]?.hash || row.created_at !== after[i]?.created_at)
  )
    return undefined;
  return { from: before.length, hashes: after.slice(before.length).map(({ hash }) => hash) };
}

/**
 * The saved copy as the migrations that ran on the dev database since would have left it, as another
 * file beside it, so what they wrote is not taken for somebody's edits. Undefined when none ran, or
 * when they cannot be told or run again: the copy itself is then compared with.
 */
function migratedCopy(dir: string, id: string): string | undefined {
  // Among the snapshots, so one left behind goes with those undo no longer reaches.
  const path = snapshotPath(dir, `compare-${randomUUID()}`);
  try {
    const had = appliedIn(snapshotPath(dir, id));
    const now = appliedIn(databasePath(dir));
    if (now.length <= had.length || had.some((row, i) => row.hash !== now[i]?.hash))
      return undefined;
    const files = new Map(
      projectMigrations(dir).map((f) => [createHash("sha256").update(f.sql).digest("hex"), f]),
    );
    const since = now.slice(had.length).map(({ hash }) => files.get(hash));
    const ran = since.filter((f) => f !== undefined);
    // One that is not in the project, or listed twice.
    if (ran.length < since.length || new Set(ran).size < ran.length) return undefined;
    copyFileSync(snapshotPath(dir, id), path);
    const db = new DatabaseSync(path);
    try {
      db.exec("PRAGMA foreign_keys = OFF; PRAGMA trusted_schema = OFF; BEGIN");
      // A change and its undo that came together were listed and not run.
      for (const i of takenBack(ran).open) db.exec(ran[i]?.sql ?? "");
      db.exec("COMMIT");
    } finally {
      db.close();
    }
    return path;
  } catch {
    rmSync(path, { force: true });
    return undefined;
  }
}

/**
 * Whether a migration ran on the dev database since the snapshot `id`, by its tables and its list of
 * applied ones. A migration that fails takes itself back and leaves both as they were. True when it
 * cannot be told.
 */
function migratedSinceHere(dir: string, id: string): boolean {
  const shape = (path: string) => {
    const db = new DatabaseSync(path, { readOnly: true, timeout: BUSY_MS });
    try {
      const tables = db
        .prepare(
          "SELECT type, name, sql FROM sqlite_master WHERE name NOT GLOB 'sqlite_*' ORDER BY type, name",
        )
        .all();
      const listed = tables.some((t) => t.name === "__drizzle_migrations");
      return JSON.stringify([tables, listed ? appliedIn(path) : []]);
    } finally {
      db.close();
    }
  };
  try {
    return shape(databasePath(dir)) !== shape(snapshotPath(dir, id));
  } catch {
    return true;
  }
}

/** Whether the project has migrations its development database, which has run some, has yet to run. */
function migrationsWaitHere(dir: string): string[] | undefined {
  const file = databasePath(dir);
  let db: DatabaseSync | undefined;
  try {
    if (!statSync(file, { throwIfNoEntry: false })) return [];
    db = new DatabaseSync(file, { readOnly: true, timeout: BUSY_MS });
    if (
      !db
        .prepare(
          "SELECT 1 FROM main.sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'",
        )
        .get()
    )
      return [];
    const length = Number(
      db.prepare("SELECT count(*) AS n FROM main.__drizzle_migrations").get()?.n,
    );
    return length > 0
      ? projectMigrations(dir)
          .slice(length)
          .map((m) => m.tag)
      : [];
  } catch {
    return undefined;
  } finally {
    db?.close();
  }
}

/** A development database with something added by hand that a change's own migration may delete. */
export interface ByHand {
  /** How many migrations it has run, and the tables and columns those made, as the start names them. */
  applied: number;
  made: string[];
  what: "a trigger" | "a column" | "a table";
}

/**
 * Whether the development database has a trigger, a column that no migration's snapshot has in a
 * table of the app's, or tables though it lists no migration: undefined when it is as the app's own
 * migrations made it.
 */
export function addedByHandHere(dir: string): ByHand | undefined {
  if (!existsSync(databasePath(dir))) return undefined;
  const db = new DatabaseSync(databasePath(dir), { readOnly: true, timeout: BUSY_MS });
  try {
    const trigger = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'trigger'").get();
    const tables = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'",
      )
      .all();
    const listed = tables.some(({ name }) => name === "__drizzle_migrations");
    const applied = listed
      ? Number(db.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get()?.n)
      : 0;
    if (!applied)
      return tables.length > (listed ? 1 : 0) ? { applied, made: [], what: "a table" } : undefined;
    const made = madeAt(dir, applied - 1);
    const known = new Set(made);
    const added = tables.some(({ name }) => {
      const table = String(name);
      if (!known.has(keyOf({ table }))) return false;
      const columns = db.prepare(`PRAGMA main.table_info("${table.replaceAll('"', '""')}")`).all();
      return columns.some((c) => !known.has(keyOf({ table, column: String(c.name) })));
    });
    if (!trigger && !added) return undefined;
    return { applied, made, what: trigger ? "a trigger" : "a column" };
  } finally {
    db.close();
  }
}

/** The records an import added: those in `table` added, and not changed since, at `at`. */
export interface ImportedRows {
  table: string;
  at: number;
}

/**
 * Counts live primary keys absent from the saved copy, and live rows that were there with other
 * values, without returning any row values. What the change's own migration wrote and the
 * `imported` rows are the change's, not someone's work since: they are not counted, unless edited
 * after it. Nor is what a sign-in to the preview wrote by itself (`signIn`, docs/design/undo-sign-in.md).
 * With `of`, those of that copy of the database, not of the live one. With `times`, for a question,
 * what the rows hold is told in `held`, read at the same moment, but for those times.
 */
function snapshotRowsHere(
  dir: string,
  id: string,
  imported?: ImportedRows,
  signIn?: SignInRows,
  of?: string,
  times?: OwnTimes,
): SnapshotRows {
  const result: SnapshotRows = { tables: [], unknown: [], reshaped: [] };
  const path = of ? snapshotPath(dir, of) : databasePath(dir);
  const snapshot = snapshotPath(dir, id);
  if (!existsSync(path) || !existsSync(snapshot)) return result;

  const migrated = migratedCopy(dir, id);
  const db = new DatabaseSync(path, { readOnly: true, timeout: BUSY_MS });
  const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
  // The same rows in the same order each time.
  const inOrder = (columns: string[]) =>
    columns.length ? ` ORDER BY ${columns.map(quote).join(", ")}` : "";
  try {
    db.exec("PRAGMA query_only = ON; PRAGMA trusted_schema = OFF");
    // VACUUM INTO creates a self-contained snapshot. Never create or modify one during a check.
    db.prepare("ATTACH DATABASE ? AS past").run(
      `${pathToFileURL(migrated ?? snapshot).href}?mode=ro&immutable=1`,
    );
    db.exec("BEGIN");
    const tableList = (schema: "main" | "past") =>
      db
        .prepare(
          `SELECT name, type FROM pragma_table_list WHERE schema = ?
           AND type IN ('table', 'virtual') AND name NOT GLOB 'sqlite_*'
           AND name <> '__drizzle_migrations' ORDER BY name`,
        )
        .all(schema) as { name: string; type: string }[];
    const keys = (schema: "main" | "past", table: string) =>
      (
        db
          .prepare("SELECT name FROM pragma_table_info(?, ?) WHERE pk > 0 ORDER BY pk")
          .all(table, schema) as { name: string }[]
      ).map(({ name }) => name);
    const count = (sql: string, ...params: (number | string)[]) =>
      (db.prepare(sql).get(...params) as { n: number }).n;
    const columns = (schema: "main" | "past", table: string) =>
      (
        db.prepare("SELECT name FROM pragma_table_info(?, ?) ORDER BY cid").all(table, schema) as {
          name: string;
        }[]
      ).map(({ name }) => name);
    const past = new Map(tableList("past").map(({ name, type }) => [name, type]));
    const goes: string[] = [];
    for (const { name: table, type } of tableList("main")) {
      const current = `main.${quote(table)}`;
      const before = past.get(table);
      if (type !== "table" || (before && before !== "table")) {
        result.unknown.push(table);
        if (type === "table") goes.push(`SELECT * FROM ${current}`);
        continue;
      }
      const own = signInTable(signIn, table, columns("main", table));
      if (own === "session" || own === "account" || own === "verification") continue;
      const lines = own === "audit_log" ? (signIn?.audit_log.lines ?? []) : [];
      // A line that is somebody's work, as a condition on the live rows; the sign-in's own are not.
      const text = (value: string) => `'${value.replaceAll("'", "''")}'`;
      const work = lines.length ? `live.action NOT IN (${lines.map(text).join(", ")})` : "1";
      const names = columns("main", table);
      const told: readonly string[] = own === "user" ? (signIn?.user.told ?? []) : [];
      const again = timesIn(times, table, names);
      const holds = names
        .filter((name) => !told.includes(name) && !again.includes(name))
        .map(quote)
        .join(", ");
      let added: number;
      let changed = 0;
      if (!before) {
        added = count(`SELECT count(*) AS n FROM ${current} AS live WHERE ${work}`);
        if (own !== "user")
          goes.push(
            `SELECT ${holds} FROM ${current} AS live WHERE ${work}${inOrder(keys("main", table))}`,
          );
      } else {
        const primary = keys("main", table);
        const oldPrimary = keys("past", table);
        if (!primary.length || JSON.stringify(primary) !== JSON.stringify(oldPrimary)) {
          if (count(`SELECT count(*) AS n FROM ${current}`)) result.unknown.push(table);
          goes.push(`SELECT ${holds} FROM ${current} AS live WHERE ${work}`);
          continue;
        }
        const same = primary.map((key) => `old.${quote(key)} IS live.${quote(key)}`).join(" AND ");
        const isNew = `SELECT count(*) AS n FROM ${current} AS live
           WHERE NOT EXISTS (SELECT 1 FROM past.${quote(table)} AS old WHERE ${same})`;
        const allAdded = count(isNew);
        added = lines.length ? count(`${isNew} AND ${work}`) : allAdded;
        const isThere = `EXISTS (SELECT 1 FROM past.${quote(table)} AS old WHERE ${same})`;
        // A new user is a sign-in's own. An import's rows are here though they are not counted: they
        // go as well, and only an edit changes them.
        if (own !== "user")
          goes.push(
            `SELECT ${holds} FROM ${current} AS live WHERE NOT ${isThere} AND ${work}${inOrder(primary)}`,
          );
        // The same columns in the same order: a row there before whose values differ now is an
        // edit the undo takes back. Otherwise those edits cannot be told apart, only said.
        const alike = JSON.stringify(names) === JSON.stringify(columns("past", table));
        goes.push(
          `SELECT ${holds} FROM ${current} AS live WHERE ${isThere}${
            alike ? ` EXCEPT SELECT ${holds} FROM past.${quote(table)}` : ""
          }${inOrder(primary)}`,
        );
        if (alike) {
          const list = names
            .filter((name) => !told.includes(name))
            .map(quote)
            .join(", ");
          changed =
            count(
              `SELECT count(*) AS n FROM (SELECT ${list} FROM ${current}
               EXCEPT SELECT ${list} FROM past.${quote(table)})`,
            ) - allAdded;
        } else if (count(`SELECT count(*) AS n FROM ${current}`)) result.reshaped.push(table);
        if (
          imported?.table === table &&
          ["created_at", "updated_at"].every((c) => names.includes(c))
        )
          added -= count(
            `${isNew} AND live.created_at = ? AND live.updated_at = ?`,
            imported.at,
            imported.at,
          );
      }
      // A new user came with a sign-in, which only a sign-in makes.
      if (own === "user") added = 0;
      if (added || changed) result.tables.push({ table, added, changed });
    }
    if (times && (result.tables.length || result.unknown.length || result.reshaped.length))
      result.held = heldDigest(goes, rowsOf(db), true);
    return result;
  } finally {
    db.close();
    if (migrated) rmSync(migrated, { force: true });
  }
}

/**
 * Whether the dev database's list of applied migrations has its end once more and the snapshot's list
 * is the whole beginning of it: putting that snapshot back is a way out. Not when one of the `known`
 * migrations was never applied: it was added by hand since, and Undo of the change would clash with it.
 * Reads both, changes neither.
 */
function snapshotBeforeRepeatHere(dir: string, id: string, known: number): boolean {
  try {
    const now = appliedIn(databasePath(dir));
    const before = appliedIn(snapshotPath(dir, id));
    const again = repeatedEnd(now);
    return (
      again !== undefined &&
      known <= again.length &&
      before.length <= again.length &&
      before.every(
        (row, i) =>
          row.hash === now[i]?.hash && Number(row.created_at) === Number(now[i]?.created_at),
      )
    );
  } catch {
    return false;
  }
}

/** The columns of a table that hold only the times the app writes by itself. */
function timesIn(times: OwnTimes | undefined, table: string, columns: string[]): string[] {
  if (!times || !Object.hasOwn(times, table)) return [];
  const own = times[table as keyof OwnTimes];
  return own.columns.every((c) => columns.includes(c)) ? own.times : [];
}

/** The table of `signIn` that a table is, by its name and its columns. */
function signInTable(
  signIn: SignInRows | undefined,
  table: string,
  columns: string[],
): keyof SignInRows | undefined {
  if (!signIn || !Object.hasOwn(signIn, table)) return undefined;
  const own = table as keyof SignInRows;
  return signIn[own].columns.every((c) => columns.includes(c)) ? own : undefined;
}

/** Whether a database has this table of `signIn`. */
const hasSignInTable = (
  db: DatabaseSync,
  schema: "main" | "today",
  signIn: SignInRows,
  table: keyof SignInRows,
) =>
  signInTable(
    signIn,
    table,
    (
      db.prepare("SELECT name FROM pragma_table_info(?, ?)").all(table, schema) as {
        name: string;
      }[]
    ).map(({ name }) => name),
  ) !== undefined;

/** Opens the snapshot `id` for reading beside `db`, as `today`. */
const attachToday = (db: DatabaseSync, dir: string, id: string) =>
  db
    .prepare("ATTACH DATABASE ? AS today")
    .run(`${pathToFileURL(snapshotPath(dir, id)).href}?mode=ro&immutable=1`);

/** The database as it was just before an undo, by its snapshot; none when there was no database. */
interface Today {
  snapshot?: string;
  signIn: SignInRows;
}

/**
 * Takes out of a copy about to be put back every session that today's database no longer has, so one
 * that was ended stays ended, and every sign-in code (docs/design/undo-sign-in.md §3). Without
 * today's sessions to compare with, all of them. Throws when it cannot.
 */
function dropEndedSessions(dir: string, path: string, { snapshot, signIn }: Today): void {
  const db = openThere(path);
  try {
    db.exec("PRAGMA trusted_schema = OFF");
    let known = false;
    try {
      if (snapshot) attachToday(db, dir, snapshot);
      known = snapshot !== undefined && hasSignInTable(db, "today", signIn, "session");
    } catch {}
    if (hasSignInTable(db, "main", signIn, "verification"))
      db.exec("DELETE FROM main.verification");
    if (hasSignInTable(db, "main", signIn, "session"))
      db.exec(
        `DELETE FROM main.session${known ? " WHERE NOT EXISTS (SELECT 1 FROM today.session AS t WHERE t.id = main.session.id AND t.token = main.session.token)" : ""}`,
      );
  } finally {
    db.close();
  }
}

/**
 * SQLite's own backup of one database into another, tried until it has the lock: `from`, `to` and
 * for how many milliseconds. node:sqlite has it as a promise only, so it runs in a child, which may
 * outlive a parent that was killed. It then writes nothing: `starters` are its ends of pipes to
 * whoever holds the project, looked at before each attempt and after the backup's first pages, when
 * it has the lock that keeps others from writing. While that one lives no other change can begin.
 * With `guarded`, nothing goes over what is not in `kept`, the copy of `to` that was made before (or
 * over anything at all, with none): it is compared (`check` is where `to` is copied to for that), and
 * looked at with each look above. If it is not as that copy has it, it is left alone (3).
 */
export const COPY_INTO = `const { DatabaseSync, backup } = require("node:sqlite");
const { createReadStream, fstatSync, openSync, readSync, statSync, writeSync } = require("node:fs");
const { createHash } = require("node:crypto");
const [from, to, ms, starters, guarded, kept, check] = process.argv.slice(1);
// Whoever started this holds the project, and the other ends of these pipes, which the system closes
// however it ends. Once it is gone the project is someone else's: nothing is written any more. What
// cannot be told counts as gone.
const started = () => {
  try {
    for (const fd of starters.split(",").map(Number)) {
      const pipe = fstatSync(fd);
      if (!pipe.isFIFO() && !pipe.isSocket()) process.exit(1);
      writeSync(fd, " ");
    }
  } catch {
    process.exit(1);
  }
};
const source = new DatabaseSync(from, { readOnly: true });
const end = Date.now() + Number(ms);
// Never closed: closing it here would let the backup's lock go.
const file = guarded ? openSync(to, "r") : undefined;
const live = guarded ? new DatabaseSync(to, { readOnly: true, timeout: Number(ms) }) : undefined;
const read = (db, name) => db.prepare("PRAGMA " + name).get()[name];
const hash = async (path) => {
  const sum = createHash("sha256");
  for await (const part of createReadStream(path)) sum.update(part);
  return sum.digest("hex");
};
// The backup shuts every reader out where there is no WAL, so there it is the header's own count of
// changes, read past SQLite.
const wal = live && read(live, "journal_mode") === "wal";
const changes = () => {
  if (wal) return read(live, "data_version");
  const header = Buffer.alloc(28);
  readSync(file, header, 0, 28, 0);
  // With a WAL since: what is written then does not show here, so the next try begins anew.
  if (header[18] === 2) process.exit(3);
  return header.readUInt32BE(24);
};
// Another file may have taken its place, which nothing here has looked at.
const same = () => {
  const [now, then] = [statSync(to, { bigint: true }), fstatSync(file, { bigint: true })];
  return now.ino === then.ino && now.dev === then.dev;
};
let first;
const look = () => {
  try {
    if (same() && changes() === first) return;
  } catch {}
  process.exit(3);
};
// In two steps or more: after the first the lock is held, and nothing is committed before the last.
const rate = Math.min(100, Math.max(1, read(source, "page_count") - 1));
const copy = () => {
  started();
  if (live) look();
  let locked = false;
  const progress = () => {
    if (locked) return;
    locked = true;
    // From here to the commit nobody else can write, so one that ends in between changes nothing.
    started();
    if (live) look();
  };
  backup(source, to, { rate, progress }).then(
    () => process.exit(0),
    () => (Date.now() < end ? setTimeout(copy, 50) : process.exit(1)),
  );
};
(async () => {
  if (live) {
    first = changes();
    if (kept) {
      live.exec("VACUUM INTO '" + check.replaceAll("'", "''") + "'");
      if ((await hash(check)) !== (await hash(kept))) process.exit(3);
    } else if (read(live, "page_count") !== 0) process.exit(3);
  }
  copy();
})().catch(() => process.exit(1));`;

/** Opens a database that is there. SQLite would make an empty one of a file that is gone. */
function openThere(path: string): DatabaseSync {
  const url = pathToFileURL(path);
  url.searchParams.set("mode", "rw");
  return new DatabaseSync(url, { timeout: BUSY_MS });
}

/** Whether a file can be read as a database: one that cannot is of no use to who has it open. */
function isDatabase(path: string): boolean {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(path, { timeout: BUSY_MS });
    db.prepare("SELECT count(*) FROM sqlite_master").get();
    return true;
  } catch (error) {
    // SQLITE_CORRUPT and SQLITE_NOTADB; anything else (a lock) says nothing of the file.
    return ![11, 26].includes((error as { errcode?: number }).errcode ?? 0);
  } finally {
    db?.close();
  }
}

/**
 * Puts a snapshot back as the dev database. Returns whether the snapshot existed. For an undo,
 * `today` is the database it takes the place of: who is no longer signed in there is not here either.
 * `over` is for a cut-off change: `mark` comes into the database with the snapshot, in the same
 * transaction, and stays through what is written after, so `databaseMark` tells that this snapshot
 * was put back; and it goes over nothing that is not in the snapshot `kept`, nor over a database that
 * was not there.
 */
function restoreDatabaseHere(
  dir: string,
  id: string,
  today?: Today,
  over?: { mark: number; kept: string },
): { restored: boolean; reopenNeeded?: boolean } {
  const source = snapshotPath(dir, id);
  if (!existsSync(source)) return { restored: false };
  const target = databasePath(dir);
  // Its own: a try that was killed may still have a child that reads what it was given. Left behind,
  // it goes with the snapshots that undo no longer reaches.
  const incoming = snapshotPath(dir, `incoming-${randomUUID()}`);
  const check = snapshotPath(dir, `compare-${randomUUID()}`);
  stopIfAlone(dir);
  copyFileSync(source, incoming);
  try {
    // Where there is none, over an empty one: made only if there still is none, and the child then
    // looks that it is still empty. SQLite itself drops what an earlier one left beside it.
    const none = !existsSync(target);
    if (none) {
      mkdirSync(dirname(target), { recursive: true });
      closeSync(openSync(target, "a"));
    }
    const readable = isDatabase(target);
    // Replaced only by the process that holds the project itself: a child could outlive it, and then
    // take away one that was mended since.
    if ((over || asChild()) && !readable) throw new Error("it cannot be read");
    if (today) dropEndedSessions(dir, incoming, today);
    if (readable) {
      const db = openThere(incoming);
      try {
        if (over) db.exec(`PRAGMA application_id = ${Math.trunc(over.mark)}`);
        // One page would go in with one step, past the look inside the lock: an empty database gets
        // a second one, unused.
        const pages = () => Number(db.prepare("PRAGMA page_count").get()?.page_count);
        if (pages() < 2) db.exec("CREATE TABLE second_page (x); DROP TABLE second_page");
        // One that gives free pages back at once (auto_vacuum) has lost it again.
        if (pages() < 2) throw new Error("the snapshot is empty and cannot be put back safely");
      } finally {
        db.close();
      }
      // Into the file that is there, in one transaction: an app that has it open reads the copy at
      // its next query, and what it writes from then on is in the file its next start opens.
      const run = spawnSync(
        process.execPath,
        [
          ...["-e", COPY_INTO, incoming, target, String(BUSY_MS), asChild() ? "1,2" : "1"],
          ...(over ? ["guarded", none ? "" : snapshotPath(dir, over.kept), check] : []),
        ],
        // As the project's user this is a child itself: its own starter reads its standard error.
        { ...childOptions(), stdio: ["ignore", "pipe", asChild() ? "inherit" : "ignore"] },
      );
      if (run.error) throw run.error;
      if (run.status === 3) throw new Error("something in it changed meanwhile");
      if (run.status !== 0) {
        stopIfAlone(dir);
        throw new Error("database is locked");
      }
    } else {
      // Beside it first: the snapshots may be on another file system.
      copyFileSync(incoming, `${target}.incoming`);
      for (const suffix of ["-wal", "-shm"]) rmSync(`${target}${suffix}`, { force: true });
      renameSync(`${target}.incoming`, target);
    }
  } finally {
    rmSync(incoming, { force: true });
    rmSync(check, { force: true });
  }
  try {
    reopenDatabase(dir);
  } catch {
    // The restore is complete. A notification failure must not make a retry restore it again.
    return { restored: true, reopenNeeded: true };
  }
  return { restored: true };
}

/**
 * How many who were signed in just before an undo (the snapshot `id`) are not after it, in an app
 * that still has sign-in: they sign in again. 0 when it cannot be told.
 */
function signInsGoneHere(dir: string, id: string, signIn: SignInRows): number {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(databasePath(dir), { readOnly: true, timeout: BUSY_MS });
    attachToday(db, dir, id);
    if (
      !hasSignInTable(db, "main", signIn, "session") ||
      !hasSignInTable(db, "today", signIn, "session")
    )
      return 0;
    const row = db
      .prepare(
        "SELECT count(*) AS n FROM today.session AS t WHERE t.expires_at > ? AND NOT EXISTS (SELECT 1 FROM main.session AS s WHERE s.id = t.id AND s.token = t.token)",
      )
      .get(Date.now()) as { n: number };
    return Number(row.n);
  } catch {
    return 0;
  } finally {
    db?.close();
  }
}

/** How many records of a snapshot have a value (or this one) in each of these columns, or are in a table that goes. */
function countInSnapshotHere(
  dir: string,
  id: string,
  gone: { table: string; column?: string; value?: string }[],
): number[] {
  const db = new DatabaseSync(snapshotPath(dir, id), { readOnly: true, timeout: BUSY_MS });
  try {
    return gone.map(({ table, column, value }) => {
      try {
        const what = column === undefined ? "*" : `"${column}"`;
        const where = value === undefined ? "" : ` WHERE ${what} = ?`;
        const row = db
          .prepare(`SELECT count(${what}) AS n FROM "${table}"${where}`)
          .get(...(value === undefined ? [] : [value]));
        return Number((row as { n: number }).n);
      } catch {
        // Not in the copy, which may be from before the migration that made it.
        return 0;
      }
    });
  } finally {
    db.close();
  }
}

/**
 * Ends every session of these users in the dev database: the app answers their next request as
 * nobody's. Their user rows stay, since records may name them. Returns how many sessions ended.
 */
function endSessionsHere(dir: string, users: string[]): number {
  if (!users.length || !existsSync(databasePath(dir))) return 0;
  const db = new DatabaseSync(databasePath(dir), { timeout: BUSY_MS });
  try {
    // An app without sign-in has no such table.
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'session'").get())
      return 0;
    db.exec("BEGIN IMMEDIATE");
    const ended = Number(
      db
        .prepare(`DELETE FROM session WHERE user_id IN (${users.map(() => "?").join(", ")})`)
        .run(...users).changes,
    );
    // Thrown out of here, the transaction is taken back as the database closes.
    stopIfAlone(dir);
    db.exec("COMMIT");
    return ended;
  } finally {
    db.close();
  }
}

/**
 * Keeps the copy `id` for the person a message names it to, under a name `pruneSnapshots` spares.
 * Returns the name to say: `id` itself when that could not be done.
 */
function keepForPersonHere(dir: string, id: string): string {
  const name = `failed-${id}`;
  const [from, to] = [snapshotPath(dir, id), snapshotPath(dir, name)];
  stopIfAlone(dir);
  try {
    if (existsSync(to)) return name;
    try {
      // The same file under a second name: it takes no room, and a copy is never written to.
      linkSync(from, to);
    } catch {
      copyFileSync(from, to);
    }
    return name;
  } catch {
    rmSync(to, { force: true });
    return id;
  }
}

/**
 * Deletes the snapshots undo can no longer reach: all but those `keep` names (the snapshots of
 * the latest changes). The one kept while a held fix is open (fix-open.ts) is never one of them:
 * it is what the dev data goes back to. Those a message named to a person (TOLD) stay within their
 * limit. Returns how many it deleted.
 */
function pruneSnapshotsHere(dir: string, keep: Set<string>): number {
  const folder = join(dir, "data", ".smithable", "snapshots");
  if (!existsSync(folder)) return 0;
  const files = readdirSync(folder).filter((f) => f.endsWith(".db") && !f.startsWith("fix-open-"));
  const told = files
    .filter((f) => TOLD.test(f))
    .map((f) => ({ f, at: statSync(join(folder, f)).mtimeMs }))
    .filter(({ at }) => at > Date.now() - TOLD_DAYS * 86_400_000)
    .sort((a, b) => b.at - a.at)
    .slice(0, TOLD_KEPT)
    .map(({ f }) => f);
  const old = files.filter((f) => !keep.has(f.slice(0, -3)) && !told.includes(f));
  for (const f of old) {
    // A later change may need what is there now.
    stopIfAlone(folder);
    rmSync(join(folder, f), { force: true });
  }
  return old.length;
}

/**
 * Whether a migration ran on the dev database since the snapshot of a change that was not kept; if
 * none did and the snapshot is `unused`, it is deleted. Under the lock an app's start migrates with
 * (src/db/index.ts), so none runs in between; one at work is waited for, as long as another start
 * waits. Undefined, and nothing deleted, when the lock could not be had.
 */
function settleSnapshotHere(dir: string, id: string, unused: boolean): boolean | undefined {
  let turn: DatabaseSync | undefined;
  try {
    const beside = dirname(realpathSync(databasePath(dir)));
    turn = new DatabaseSync(join(beside, "migrating.lock"), { timeout: 60_000 });
    turn.exec("BEGIN EXCLUSIVE");
    const migrated = migratedSinceHere(dir, id);
    if (unused && !migrated) {
      stopIfAlone(dir);
      rmSync(snapshotPath(dir, id), { force: true });
    }
    return migrated;
  } catch {
    return undefined;
  } finally {
    turn?.close();
  }
}

/** How many rows of a table have a value (or no value) in a column; undefined without a database. */
/** How many records hold one value in a column; undefined without a database. */
function countValueHere(
  dir: string,
  table: string,
  column: string,
  value: string,
): number | undefined {
  if (!existsSync(databasePath(dir))) return undefined;
  const db = new DatabaseSync(databasePath(dir), { readOnly: true, timeout: BUSY_MS });
  try {
    const row = db
      .prepare(`SELECT count(*) AS n FROM "${table}" WHERE "${column}" = ?`)
      .get(value) as { n: number };
    return Number(row.n);
  } catch {
    return undefined;
  } finally {
    db.close();
  }
}

function countValuesHere(
  dir: string,
  table: string,
  column: string,
): { total: number; filled: number } | undefined {
  if (!existsSync(databasePath(dir))) return undefined;
  const db = new DatabaseSync(databasePath(dir), { readOnly: true, timeout: BUSY_MS });
  try {
    const row = db
      .prepare(`SELECT count(*) AS total, count("${column}") AS filled FROM "${table}"`)
      .get() as { total: number; filled: number };
    return { total: Number(row.total), filled: Number(row.filled) };
  } catch {
    return undefined;
  } finally {
    db.close();
  }
}

/**
 * What a query finds, for heldDigest. JSON has no whole number this large and no infinity: such a one
 * is told by its text, apart from a text that says the same.
 */
const rowsOf = (db: DatabaseSync) =>
  function* (query: string) {
    const found = db.prepare(query);
    found.setReadBigInts(true);
    for (const row of found.iterate())
      yield Object.values(row).map((v) => {
        if (typeof v === "bigint")
          return Number.isSafeInteger(Number(v)) ? Number(v) : { n: `${v}` };
        return typeof v === "number" && !Number.isFinite(v) ? { n: `${v}` } : v;
      });
  };

/** The records a change takes a value from (heldDigest), all read at one moment. */
function heldRecordsHere(dir: string, queries: string[], strict = false): string {
  if (!queries.length || !existsSync(databasePath(dir))) return heldDigest([], () => []);
  const db = new DatabaseSync(databasePath(dir), { readOnly: true, timeout: BUSY_MS });
  try {
    db.exec("BEGIN");
    return heldDigest(queries, rowsOf(db), strict);
  } finally {
    db.close();
  }
}

/** The counts of a trashQuery: the records that would go for good (held 0) and those that cannot. */
function countTrashHere(
  dir: string,
  query: string,
  select = "SELECT `t`, 0 AS `held`, count(*) AS `n` FROM `gone` GROUP BY `t` UNION ALL SELECT `t`, 1, count(*) FROM `held` GROUP BY `t`",
): { t: string; held: number; n: number }[] | undefined {
  if (!existsSync(databasePath(dir))) return undefined;
  const db = new DatabaseSync(databasePath(dir), { readOnly: true, timeout: BUSY_MS });
  try {
    const rows = db.prepare(`${query} ${select}`).all() as { t: string; held: number; n: number }[];
    return rows.map(({ t, held, n }) => ({ t, held: Number(held), n: Number(n) }));
  } catch {
    return undefined;
  } finally {
    db.close();
  }
}

/**
 * How many rows of a table have a column outside bounds, as a number or as a text's length;
 * undefined without a database. Bounds are given in the column's own units.
 */
function countOutsideHere(
  dir: string,
  table: string,
  column: string,
  bounds: { min?: number; max?: number; length?: boolean },
): number | undefined {
  if (!existsSync(databasePath(dir))) return undefined;
  const value = bounds.length ? `length("${column}")` : `"${column}"`;
  const where = [
    bounds.min !== undefined ? `${value} < ?` : "",
    bounds.max !== undefined ? `${value} > ?` : "",
  ].filter(Boolean);
  if (!where.length) return 0;
  const db = new DatabaseSync(databasePath(dir), { readOnly: true, timeout: BUSY_MS });
  try {
    const params = [bounds.min, bounds.max].filter((b): b is number => b !== undefined);
    const row = db
      .prepare(
        `SELECT count(*) AS n FROM "${table}" WHERE "${column}" IS NOT NULL AND (${where.join(" OR ")})`,
      )
      .get(...params) as { n: number };
    return Number(row.n);
  } catch {
    return undefined;
  } finally {
    db.close();
  }
}

/** Whether the dev database still has records an import added, as it added them or edited since. */
export function importedThere(dir: string, { table, at }: ImportedRows): boolean {
  const db = new DatabaseSync(databasePath(dir), { readOnly: true, timeout: BUSY_MS });
  try {
    const name = table.replaceAll('"', '""');
    return db.prepare(`SELECT 1 FROM "${name}" WHERE created_at = ? LIMIT 1`).get(at) !== undefined;
  } catch {
    // The table is gone, and its records with it.
    return false;
  } finally {
    db.close();
  }
}

// Run as the project's user where one is configured (as-project.ts).
export const roleHolders = asProject("roleHolders", roleHoldersHere);
export const snapshotDatabase = asProject("snapshotDatabase", snapshotDatabaseHere);
export const newestCutOff = asProject("newestCutOff", newestCutOffHere);
export const keepCutOff = asProject("keepCutOff", keepCutOffHere);
export const databaseMark = asProject("databaseMark", databaseMarkHere);
export const tellCutOff = asProject("tellCutOff", tellCutOffHere);
export const copyForTrial = asProject("copyForTrial", copyForTrialHere);
export const dropTrial = asProject("dropTrial", dropTrialHere);
export const sweepTrials = asProject("sweepTrials", sweepTrialsHere);
export const databaseText = asProject("databaseText", databaseTextHere);
export const replayedMigrations = asProject("replayedMigrations", replayedMigrationsHere);
export const snapshotRows = asProject("snapshotRows", snapshotRowsHere);
export const migrationsWait = asProject("migrationsWait", migrationsWaitHere);
export const addedByHand = asProject("addedByHand", addedByHandHere);
export const migratedSince = asProject("migratedSince", migratedSinceHere);
export const snapshotBeforeRepeat = asProject("snapshotBeforeRepeat", snapshotBeforeRepeatHere);
const restoreAsProject = asProject("restoreDatabase", restoreDatabaseHere);
export function restoreDatabase(
  dir: string,
  id: string,
  today?: Today,
  warn: (line: string) => void = (line) => process.emitWarning(line),
  over?: { mark: number; kept: string },
): boolean {
  const { restored, reopenNeeded } = restoreAsProject(dir, id, today, over);
  if (reopenNeeded) warn(REOPEN_WARNING);
  return restored;
}
export const signInsGone = asProject("signInsGone", signInsGoneHere);
export const countInSnapshot = asProject("countInSnapshot", countInSnapshotHere);
export const endSessions = asProject("endSessions", endSessionsHere);
export const keepForPerson = asProject("keepForPerson", keepForPersonHere);
export const settleSnapshot = asProject("settleSnapshot", settleSnapshotHere);
export const pruneSnapshots = asProject("pruneSnapshots", pruneSnapshotsHere);
export const countValue = asProject("countValue", countValueHere);
export const countValues = asProject("countValues", countValuesHere);
export const countOutside = asProject("countOutside", countOutsideHere);
export const countTrash = asProject("countTrash", countTrashHere);
export const heldRecords = asProject("heldRecords", heldRecordsHere);
