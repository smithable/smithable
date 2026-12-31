// The app's own tools run in this process (T991): the route generator, drizzle-kit's API on the
// app's schema, and its migrator, each loaded from the project. Studio holding a secret never
// calls these itself: they run in the project worker (project-worker.ts), a child without them.
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  changeLines,
  choiceValueSql,
  convertColumns,
  copyKeptColumns,
  dropTakenColumn,
  dropTakenTables,
  emptyTrashSql,
  fillColumns,
  goneFirst,
  inSnapshot,
  inTurn,
  rebuiltFor,
  renameColumnSql,
  renameInSnapshot,
  renameModelInSnapshot,
  renameModelSql,
  wholeReferences,
} from "@smithable/adapter-tanstack";
import { addedByHandHere } from "./database.js";
import type { MigrationPlan } from "./generate.js";
import { heldDigest, RECORDS_CHANGED } from "./held-records.js";
import { looseColumnsHere } from "./loose-columns.js";
import { refusedAtStart } from "./publish-drops.js";
import { REPEATED_MIGRATIONS, repeatedEnd } from "./repeated-migrations.js";
import { nothingSql, takenBack, takesBackLine } from "./taken-back.js";

/** Where a step says why it failed. */
export interface Say {
  err(text: string): void;
}

/**
 * A package's ES module entry (its exports' "import"), where `resolve` gives the CommonJS one:
 * TanStack's CommonJS build warns of a circular require on every command that loads it.
 */
function esmEntry(from: string, name: string): string {
  const load = createRequire(from);
  const manifest = load.resolve(`${name}/package.json`);
  const entry = JSON.parse(readFileSync(manifest, "utf8")).exports?.["."]?.import;
  const file = typeof entry === "string" ? entry : entry?.default;
  return file ? join(dirname(manifest), file) : load.resolve(name);
}

/** What a tool says of its failure; what the project's code throws need not turn into words. */
function reason(error: unknown): string {
  try {
    return `${error instanceof Error ? error.message : error}`;
  } catch {
    return "no reason given";
  }
}

/**
 * Writes the route tree in this process with the app's own router generator (what `tsr
 * generate` runs; tsr.config.json is read the same way): about 0.05 s instead of 2 s for a
 * process in a sandbox. False if it can't be loaded here, so the caller runs tsr.
 */
export async function routeTree(dir: string, io: Say): Promise<boolean> {
  const root = resolve(dir);
  let generator: string;
  try {
    const cli = createRequire(join(root, "package.json")).resolve(
      "@tanstack/router-cli/package.json",
    );
    generator = esmEntry(cli, "@tanstack/router-generator");
  } catch {
    return false;
  }
  try {
    const { Generator, getConfig } = (await import(pathToFileURL(generator).href)) as {
      Generator: new (options: { config: unknown; root: string }) => { run(): Promise<void> };
      getConfig(inline: object, root: string): unknown;
    };
    await new Generator({ config: getConfig({}, root), root }).run();
    return true;
  } catch (error) {
    // The generator's own reason, before tsr tries the same and usually says less.
    io.err(`The route generator failed: ${reason(error)}\n`);
    return false;
  }
}

/**
 * Creates the migration for an operation's schema change in this process, with the app's own
 * drizzle-kit: its programmatic API gives the same SQL and snapshot as its command line,
 * which costs about 2 s to start in a sandboxed hosted workspace. The files are the ones the
 * command line writes (SQL, snapshot, journal), so drizzle-kit carries on after detach.
 * Renames are the same custom SQL as on the command line. Undefined when this doesn't apply
 * (a project's first migration, a full generate) or didn't work here: the caller then runs
 * the command line.
 */
let schemaVersion = 0;

/**
 * The app's schema, fresh each time (the file has just changed). Node strips its types itself,
 * and a new query string makes a new module while drizzle-orm stays loaded: milliseconds, where
 * tsx takes a quarter of a second (seconds in a sandbox). tsx remains for a schema Node cannot
 * load that way.
 */
async function importSchema(load: NodeJS.Require, path: string): Promise<unknown> {
  const url = pathToFileURL(path).href;
  try {
    return await import(`${url}?v=${++schemaVersion}`);
  } catch {
    const { tsImport } = (await import(pathToFileURL(load.resolve("tsx/esm/api")).href)) as {
      tsImport(url: string, parent: string): Promise<unknown>;
    };
    return tsImport(url, import.meta.url);
  }
}

/**
 * Loads what an operation's tools use (drizzle-kit's API, drizzle-orm through the schema, the
 * router generator) ahead of the first operation, which otherwise pays seconds for it in a
 * sandbox. Studio calls it once it has started; failures only mean no head start.
 */
export async function warmTools(dir: string): Promise<void> {
  const root = resolve(dir);
  const load = createRequire(join(root, "package.json"));
  try {
    load("drizzle-kit/api");
    await importSchema(load, join(root, "src/db/schema.ts"));
    const cli = load.resolve("@tanstack/router-cli/package.json");
    await import(pathToFileURL(esmEntry(cli, "@tanstack/router-generator")).href);
  } catch {}
}

export async function createMigration(
  dir: string,
  say: Say,
  migration?: MigrationPlan,
): Promise<boolean | undefined> {
  const root = resolve(dir);
  const meta = join(root, "drizzle", "meta");
  if (!migration || !existsSync(join(meta, "_journal.json"))) return undefined;
  try {
    const load = createRequire(join(root, "package.json"));
    const api = load("drizzle-kit/api") as {
      generateSQLiteDrizzleJson(
        imports: unknown,
        prevId: string,
        casing: string,
      ): Promise<Snapshot>;
      generateSQLiteMigration(prev: Snapshot, cur: Snapshot): Promise<string[]>;
    };
    const listed = readFileSync(join(meta, "_journal.json"), "utf8");
    const journal = JSON.parse(listed) as {
      entries: { idx: number; version: string; when: number; tag: string; breakpoints: boolean }[];
    };
    const last = journal.entries.at(-1);
    if (!last) return undefined;
    const numbered = (idx: number) => String(idx).padStart(4, "0");
    const prev = JSON.parse(
      readFileSync(join(meta, `${numbered(last.idx)}_snapshot.json`), "utf8"),
    ) as Snapshot;
    const schema = await importSchema(load, join(root, "src/db/schema.ts"));
    const current = await api.generateSQLiteDrizzleJson(schema, prev.id, "snake_case");
    // Renamed models and columns first, as RENAME statements, each on the snapshot as the one
    // before it left it; then what else differs, against that renamed snapshot, so drizzle-kit
    // never sees a rename as a drop and an add. A rename back onto a name a newer column has
    // taken (an older version applied) drops that column first.
    const statements: string[] = [];
    let base = JSON.stringify(prev);
    const tags = journal.entries.map((e) => e.tag);
    const diff = async (from: string, to: Snapshot) => {
      const sql = await api.generateSQLiteMigration(JSON.parse(from) as Snapshot, to);
      const fills = [...(migration.fill ?? [])];
      if (sql.some((s) => s.includes("`__new_")))
        fills.push(...looseColumnsHere(root, tags, from, statements));
      return sql.map((s) => fillColumns(copyKeptColumns(wholeReferences(s, to), from), fills));
    };
    const first = base;
    for (const m of inTurn(migration.models ?? [], undefined, (name) => inSnapshot(first, name))) {
      // A newer model on the name goes first (an older version applied).
      const occupied = dropTakenTables(base, m.from, m.to);
      if (occupied) {
        statements.push(...(await diff(base, JSON.parse(occupied) as Snapshot)));
        base = occupied;
      }
      statements.push(...renameModelSql(base, m.from, m.to));
      base = renameModelInSnapshot(base, m.from, m.to);
    }
    const fieldsFirst = base;
    const inUse = (name: string, r: (typeof migration.renames)[number]) =>
      inSnapshot(fieldsFirst, r.model, name, r.reference);
    for (const r of inTurn(migration.renames, (r) => r.model, inUse)) {
      const taken = dropTakenColumn(base, r.model, r.to, r.reference);
      if (taken) {
        statements.push(...(await diff(base, JSON.parse(taken.snapshot) as Snapshot)));
        base = taken.snapshot;
      }
      statements.push(...renameColumnSql(base, r.model, r.from, r.to, r.reference));
      base = renameInSnapshot(base, r.model, r.from, r.to, r.reference);
    }
    // What goes before what comes, when drizzle-kit would otherwise ask if they are one renamed.
    // A trash that goes is emptied while its columns still say what is in it.
    statements.push(...emptyTrashSql(base, current, migration.kinds ?? {}));
    const settled = goneFirst(base, current as unknown as Parameters<typeof goneFirst>[1]);
    if (settled) {
      statements.push(...(await diff(base, JSON.parse(settled) as Snapshot)));
      base = settled;
    }
    statements.push(
      ...convertColumns(
        await diff(rebuiltFor(base, migration.converts), current),
        migration.converts,
        migration.fill,
      ),
      ...valueSql(migration),
    );
    const known = journal.entries.length;
    const line = takesBackLine(root, known, migration.takesBack, current.tables);
    if (statements.length === 0 && line) statements.push(...nothingSql(current.tables));
    if (statements.length === 0) return true;
    const changes = changeLines(migration.converts, migration.fill, migration.values);
    const idx = last.idx + 1;
    const tag = `${numbered(idx)}_${migration.name}`;
    // Keys in the order the command line writes them.
    const snapshot = {
      version: current.version,
      dialect: current.dialect,
      id: current.id,
      prevId: current.prevId,
      tables: current.tables,
      views: current.views,
      enums: current.enums,
      _meta: { schemas: {}, tables: current._meta.tables, columns: current._meta.columns },
      internal: current.internal,
    };
    // Whole before the journal lists it: the app's server may start at any moment and apply it, and
    // a file that changes after that is no longer what the database applied (T5786). The journal is
    // renamed into place, never read half; where that fails, the files it does not list go (T5796).
    const sql = join(root, "drizzle", `${tag}.sql`);
    const shape = join(meta, `${numbered(idx)}_snapshot.json`);
    const beside = join(meta, "_journal.json.new");
    // Later than the one before even if the clock was put back since: the migrator skips an older one.
    journal.entries.push({
      idx,
      version: last.version,
      when: Math.max(Date.now(), last.when + 1),
      tag,
      breakpoints: true,
    });
    const list = () => {
      try {
        writeFileSync(sql, line + changes + statements.join("--> statement-breakpoint\n"));
        writeFileSync(shape, JSON.stringify(snapshot, null, 2));
        writeFileSync(beside, JSON.stringify(journal, null, 2));
        renameSync(beside, join(meta, "_journal.json"));
      } catch (error) {
        for (const path of [sql, shape, beside]) rmSync(path, { force: true });
        throw error;
      }
    };
    if (migration.agreed) {
      const unlist = () => {
        writeFileSync(beside, listed);
        renameSync(beside, join(meta, "_journal.json"));
        for (const path of [sql, shape]) rmSync(path, { force: true });
      };
      return applyMigrations(dir, say, migration, { list, unlist });
    }
    list();
    return true;
  } catch (error) {
    say.err(
      `The migration could not be made here (${reason(error)})${migration.agreed ? "" : "; drizzle-kit's own command is run instead"}.\n`,
    );
    return undefined;
  }
}

/** What a migration run says when the applied history is not the journal's, and what to do. */
const RECOVERY =
  "Pause schema changes, keep the project and its database together, and ask for a reviewed recovery on a copy.";

/**
 * Why the database's applied migrations (in the order applied) cannot go on with the journal's
 * (what the installed migrator read, in journal order), or undefined when they can. Drizzle applies
 * a migration only if its time is later than the newest applied one, so a pending entry that is
 * not is skipped without a word: refused here, with its tag. Applied must be a prefix of the
 * journal in order (hash and time); a pending tail is fine. With `complete` every entry must be
 * applied. A ledger longer than the journal (an older build started again on the database a newer
 * one migrated, which the hosting allows after an additive migration) is refused here, in
 * development, and allowed with `longerOk`, as the app's startup does: the journal's own entries
 * must still be its first ones. A list whose end is applied once more has a code of its own, and no
 * recovery is named for it: there is none but Undo (op-apply.ts says when). Nothing is replayed,
 * adjusted or edited. The app's startup (templates/src/db/index.ts)
 * carries the same rule.
 */
export function migrationProblem(
  rows: { hash: string; created_at: number | string }[],
  files: { hash: string; folderMillis: number; tag: string }[],
  complete: boolean,
  longerOk = false,
): string | undefined {
  const stop = (tag: string, why: string) =>
    `Migration ${tag} ${why}; the change is stopped. ${RECOVERY}`;
  for (const [i, row] of rows.entries()) {
    const file = files[i];
    if (!file && longerOk) break;
    if (file && row.hash === file.hash && Number(row.created_at) === file.folderMillis) continue;
    const again = repeatedEnd(rows);
    // Only the refused change's own migration may be waiting, not more of the journal.
    if (again?.length === i && files.length - i <= 1) {
      const tags = files.slice(again.from, i).map((f) => f.tag);
      const what =
        tags.length > 1 ? `Migrations ${tags.join(", ")} are` : `Migration ${tags[0]} is`;
      return `${what} listed more than once as applied (${REPEATED_MIGRATIONS}); the change is stopped.`;
    }
    // Refused either way; the same row again has a plainer name (T5057).
    const last = rows[i - 1];
    if (last && row.hash === last.hash && Number(row.created_at) === Number(last.created_at))
      return stop(files[i - 1]?.tag ?? `#${i - 1}`, "is listed more than once as applied");
    if (!file) return stop(`#${i}`, "is applied in the database but not in the journal");
    return stop(file.tag, "is not what the database applied at its place in the journal");
  }
  const newest = Math.max(-Infinity, ...rows.map((r) => Number(r.created_at)));
  for (const file of files.slice(rows.length))
    if (file.folderMillis <= newest)
      return stop(file.tag, "is older than one already applied, so it would be skipped");
  const first = files[rows.length];
  if (complete && first) return stop(first.tag, "was not applied");
  return undefined;
}

/** A drizzle-kit SQLite snapshot, as far as Smithable reads it. */
interface Snapshot {
  version: string;
  dialect: string;
  id: string;
  prevId: string;
  tables: unknown;
  views: unknown;
  enums: unknown;
  _meta: { tables: unknown; columns: unknown };
  internal: unknown;
}

/**
 * Applies pending migrations to the dev database in this process, with the app's own
 * installed Drizzle and SQLite driver, exactly as the kit's src/db/index.ts does at startup
 * (foreign keys off around it, every reference checked after). Starting a process for it
 * costs about 2 s in a sandboxed hosted workspace. False if a migration left broken
 * references; undefined if this didn't work here, so the caller falls back to that process.
 * One that is still to be listed is so while the app's server cannot start on it, and no longer is
 * when it was not applied.
 */
export function applyMigrations(
  dir: string,
  io: Say,
  migration?: MigrationPlan,
  own?: { list(): void; unlist(): void },
): boolean | undefined {
  let undo: (() => void) | undefined;
  let sqlite: (Ledger & { pragma(s: string): unknown; close(): void }) | undefined;
  let turn: { exec(s: string): unknown; close(): void } | undefined;
  try {
    const load = createRequire(join(resolve(dir), "package.json"));
    const Database = load("better-sqlite3");
    const data = resolve(dir, process.env.DATA_DIR ?? "data");
    mkdirSync(join(data, "db"), { recursive: true });
    sqlite = new Database(join(data, "db", "app.db"));
    sqlite?.pragma("journal_mode = WAL");
    sqlite?.pragma("foreign_keys = OFF");
    const folder = join(resolve(dir), "drizzle");
    const { readMigrationFiles } = load("drizzle-orm/migrator") as {
      readMigrationFiles(c: { migrationsFolder: string }): MigrationFile[];
    };
    const files = () => readMigrationFiles({ migrationsFolder: folder });
    const check = (complete: boolean) =>
      checkLedger(sqlite as unknown as Ledger, files(), journalTags(folder), complete);
    // The app's server may start in this moment and migrate too: one at a time, as it does itself.
    const beside = dirname(realpathSync(join(data, "db", "app.db")));
    turn = new Database(join(beside, "migrating.lock"), { timeout: 60_000 });
    turn?.exec("BEGIN EXCLUSIVE");
    if (own) {
      own.list();
      undo = own.unlist;
    }
    // A start that was cut short left the earlier copy under another name: the app's own start puts it
    // back. It also refuses a migration that opens another database or ends its transaction.
    const db = sqlite as unknown as Ledger;
    if (
      readdirSync(beside).some((name) => /^before-migration\.db\.\d+$/.test(name)) ||
      files()
        .slice(appliedRows(db).length)
        .some((f) => f.sql.some(refusedAtStart))
    )
      return undefined;
    // Before any migration SQL runs, and after: a refusal is final, the app's own startup does not retry it.
    const applied = appliedRows(db).length;
    const before = check(false);
    if (before) {
      io.err(`${before}\n`);
      return false;
    }
    const read = files();
    const start = () => {
      if (migration?.agreed) {
        if (appliedRows(db).length !== applied)
          throw new Error("the app migrated in the same moment");
        // createMigration already checked the agreed records when it applied the listed migration.
        if (applied === read.length) return;
      }
      // Again under the lock: it may have come while this waited, and only the app's own start looks.
      const hand = addedByHandHere(dir);
      if (hand) {
        if (migration?.agreed)
          throw new Refused(
            `Something was added by hand to the development database (${hand.what}). The agreed change was stopped before applying it. Take that out of the database, or make it part of the app, and try again.`,
          );
        throw new ByHand();
      }
      if (migration?.agreed) {
        const { queries, held: expected, strict } = migration.agreed;
        const held = heldDigest(queries, (query) => db.prepare(query).iterate(), strict);
        if (held !== expected)
          throw new Error(`other records would lose a value now (${RECORDS_CHANGED})`);
      }
    };
    const changed = migration?.listed && notAsListed(migration.listed, read);
    if (changed) throw new Refused(changed);
    applyAll(db, read, journalTags(folder), migration, start, () => {
      const after = check(true);
      if (after) throw new Refused(after);
      const broken = sqlite?.pragma("foreign_key_check") as unknown[];
      if (broken.length > 0)
        throw new Refused(`A migration left ${broken.length} broken references.`);
    });
    undo = undefined;
    return true;
  } catch (error) {
    if (error instanceof ByHand) return undefined;
    if (error instanceof Refused) {
      io.err(`${error.message}\n`);
      return false;
    }
    // The app's own startup tries next; if it fails too, this is what the database said first.
    if (sqlite)
      io.err(
        `Applying the migrations in this process failed: ${error instanceof Error ? error.message : String(error)}\n`,
      );
    return undefined;
  } finally {
    try {
      undo?.();
    } catch {
      // The change that failed puts its files back as well.
    }
    sqlite?.pragma("foreign_keys = ON");
    sqlite?.close();
    turn?.close();
  }
}

interface Ledger {
  exec(s: string): unknown;
  prepare(s: string): {
    all(): { hash: string; created_at: number }[];
    get(): unknown;
    run(...values: unknown[]): unknown;
    iterate(): Iterable<object>;
  };
  transaction(run: () => void): { immediate(): void };
}

/** A migration as the installed migrator reads it. */
interface MigrationFile {
  sql: string[];
  hash: string;
  folderMillis: number;
}

/** Why a change does not apply its own migrations: they are no longer as they were written. */
function notAsListed(
  listed: NonNullable<MigrationPlan["listed"]>,
  files: { hash: string }[],
): string | undefined {
  const same = files.slice(listed.from).map((f) => f.hash);
  return same.join() === listed.hashes.join()
    ? undefined
    : "The change's migration was edited while the change was being made. Nothing was applied; make the change again.";
}

/** What the migrations left is not right: nothing of them stays, and the app's own start is not tried. */
class Refused extends Error {}
/** The database has something made by hand, which these migrations may delete. */
class ByHand extends Error {}

/**
 * Applies what is still to come as the app's own start does: in one transaction, which no other
 * writer gets into, with what `start` looks at before and `check` afterwards. A change and the undo that takes it back, both still to come, are listed as
 * applied and not run (taken-back.ts); without `tags` everything runs.
 */
function applyAll(
  db: Ledger,
  files: MigrationFile[],
  tags: string[],
  migration: MigrationPlan | undefined,
  start: () => void,
  check: () => void,
): void {
  const apply = db.transaction(() => {
    const rows = appliedRows(db);
    const before = migrationProblem(
      rows,
      files.map((f, i) => ({ ...f, tag: tags[i] ?? `#${i}` })),
      false,
    );
    if (before) throw new Refused(before);
    if (migration?.listed && rows.length < migration.listed.from) {
      const hasData = Boolean(
        db
          .prepare(
            "SELECT 1 FROM main.sqlite_master WHERE type = 'table' AND name NOT GLOB 'sqlite_*' AND name <> '__drizzle_migrations' LIMIT 1",
          )
          .get(),
      );
      if (rows.length > 0 || hasData)
        throw new Refused(
          "The development database has not applied the migrations before this change. Nothing was applied; make the change again.",
        );
    }
    start();
    const skipped = migration?.trial
      ? new Set<number>()
      : takenBack(
          files.map((f, i) => ({ tag: tags[i] ?? "", sql: f.sql[0] ?? "" })),
          rows.length,
        ).skipped;
    db.exec(
      "CREATE TABLE IF NOT EXISTS __drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)",
    );
    const list = db.prepare("insert into __drizzle_migrations (hash, created_at) values (?, ?)");
    for (const [i, file] of files.entries()) {
      if (i < rows.length) continue;
      if (!skipped.has(i)) for (const statement of file.sql) db.exec(statement);
      list.run(file.hash, file.folderMillis);
    }
    check();
  });
  apply.immediate();
}

const appliedRows = (db: Ledger) =>
  db.prepare("select name from sqlite_master where name = '__drizzle_migrations'").get()
    ? db.prepare("select hash, created_at from __drizzle_migrations order by rowid").all()
    : [];

function journalTags(folder: string): string[] {
  const journal = JSON.parse(readFileSync(join(folder, "meta", "_journal.json"), "utf8")) as {
    entries: { tag: string }[];
  };
  return journal.entries.map((e) => e.tag);
}

function checkLedger(
  db: Ledger,
  read: { hash: string; folderMillis: number }[],
  tags: string[],
  complete: boolean,
): string | undefined {
  const files = read.map((f, i) => ({ ...f, tag: tags[i] ?? `#${i}` }));
  return migrationProblem(appliedRows(db), files, complete);
}

/**
 * Whether every journal entry is in the dev database, read only (nothing is applied, adjusted or
 * created): true when the ledger is the journal exactly, false (with the reason said) when not,
 * undefined when it could not be read here, which is not a success. The positive check after the
 * app's own startup ran the migrations in a process of its own.
 */
export function verifyMigrations(dir: string, io: Say): boolean | undefined {
  let sqlite: { close(): void } | undefined;
  try {
    const load = createRequire(join(resolve(dir), "package.json"));
    const Database = load("better-sqlite3");
    const { readMigrationFiles } = load("drizzle-orm/migrator") as {
      readMigrationFiles(c: { migrationsFolder: string }): { hash: string; folderMillis: number }[];
    };
    const folder = join(resolve(dir), "drizzle");
    const file = join(resolve(dir, process.env.DATA_DIR ?? "data"), "db", "app.db");
    sqlite = new Database(file, { readonly: true, fileMustExist: true });
    const problem = checkLedger(
      sqlite as unknown as Ledger,
      readMigrationFiles({ migrationsFolder: folder }),
      journalTags(folder),
      true,
    );
    if (problem) io.err(`${problem}\n`);
    return !problem;
  } catch {
    return undefined;
  } finally {
    sqlite?.close();
  }
}

/** The SQL that gives records holding a choice value that goes the new one. */
export function valueSql(migration: MigrationPlan | undefined): string[] {
  return (migration?.values ?? []).map((v) => choiceValueSql(v.model, v.field, v.from, v.to));
}
