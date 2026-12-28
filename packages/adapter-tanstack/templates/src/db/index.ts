// Smithable app kit: opens the SQLite database under DATA_DIR and applies pending migrations.
import { createHash, randomUUID } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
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
    .prepare(
      "select 1 from main.sqlite_master where type = 'table' and name = '__drizzle_migrations'",
    )
    .get();
  const rows = has
    ? (sqlite
        .prepare("select hash, created_at from main.__drizzle_migrations order by rowid")
        .all() as {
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
    .prepare(
      "select 1 from main.sqlite_master where type = 'table' and name = '__drizzle_migrations'",
    )
    .get();
  if (!has) return undefined;
  return (
    sqlite.prepare("select count(*) as n from main.__drizzle_migrations").get() as { n: number }
  ).n;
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
  for (let i = applied; i < files.length; i++) {
    const back = /^-- Takes back ([\w, -]+)\n/.exec(files[i]?.sql[0] ?? "")?.[1]?.split(", ") ?? [];
    const last = open.slice(open.length - back.length);
    if (back.length > 0 && last.map((j) => journal.entries[j]?.tag).join() === back.join()) {
      open.length -= back.length;
      for (const j of [...last, i]) skipped.add(j);
    } else open.push(i);
  }
  return { applied, files, tags: journal.entries.map((e) => e.tag), open, skipped };
}

// Whether SQL begins or ends a transaction, or may: a migration has no use for a parameter, and
// SQLite takes nearly anything as part of one's name.
const endsIt = (sql: string): boolean =>
  statements(sql).some((s) => /^(?:begin|commit|end|rollback)\b|(?:^| )\?(?: |$)/.test(s));

function checkReferences() {
  const broken = sqlite.pragma("foreign_key_check") as unknown[];
  if (broken.length > 0) throw new Error(`A migration left ${broken.length} broken references.`);
}

// The earlier copy waits under the number of migrations the database had. Still that many: the start
// that put it there did not get through, so it is put back. What else a start left goes.
function putBack(applied: number) {
  const folder = dirname(AGREED);
  const copy = join(folder, "before-migration.db");
  const earlier = `${copy}.${applied}`;
  if (existsSync(earlier) && statSync(earlier).size > 0) renameSync(earlier, copy);
  else if (existsSync(earlier)) rmSync(copy, { force: true }); // There was none.
  for (const name of readdirSync(folder))
    if (/^before-migration\.db\.(\d+|new)$/.test(name)) rmSync(join(folder, name));
}

// Applies what is to come, in one transaction that holds off every other writer: what is checked and
// copied is what is migrated, and a migration that fails leaves nothing, on a new database too.
function applyPending() {
  const run = toRun();
  const { applied, files, skipped } = run;
  const expected = process.env.SMITHABLE_CHANGE_MIGRATIONS;
  // Another database is neither looked at nor copied, so none is opened: said before anything runs.
  for (const [i, file] of files.entries())
    if (
      i >= applied &&
      !skipped.has(i) &&
      file.sql.flatMap(statements).some((s) => /^(?:at|de)tach\b/.test(s))
    )
      throw new Error(
        `The migration ${run.tags[i]} attaches another database, and what it deletes there could not be seen or taken back. Nothing has changed. Take that statement out: a migration works on the app's own database only.`,
      );
  const folder = dirname(AGREED);
  const earlier = join(folder, `before-migration.db.${applied}`);
  if (files.length <= applied) return;
  const apply = sqlite.transaction(() => {
    const fresh =
      applied === 0 && tablesIn(sqlite).every((name) => name === "__drizzle_migrations");
    if (expected !== undefined) {
      const { from, hashes } = JSON.parse(expected) as { from: number; hashes: string[] };
      const live = appliedCount() ?? 0;
      if (live !== applied || (!fresh && live < from))
        throw new Error(
          "The development database has not applied the migrations before this change. Nothing was applied; make the change again.",
        );
      if (
        files
          .slice(from)
          .map((file) => file.hash)
          .join() !== hashes.join()
      )
        throw new Error(
          "The change's migration was edited while the change was being made. Nothing was applied; make the change again.",
        );
      checkMigrations(false);
    }
    sqlite.exec(
      "CREATE TABLE IF NOT EXISTS main.__drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)",
    );
    const list = sqlite.prepare(
      "insert into main.__drizzle_migrations (hash, created_at) values (?, ?)",
    );
    const check = deletes(run);
    for (const [i, file] of files.entries()) {
      if (i < applied) continue;
      for (const statement of skipped.has(i) ? [] : file.sql) {
        if (endsIt(statement))
          throw new Error(
            `The migration ${run.tags[i]} begins or ends a transaction, or holds a parameter (? or $name), so it could not be taken back when it fails. Take that out: the app runs every migration in one of its own.`,
          );
        sqlite.exec(statement);
      }
      list.run(file.hash, file.folderMillis);
    }
    checkMigrations(true);
    checkReferences();
    const agreed = check();
    // The copy last: whatever fails before it leaves the earlier one. The yes on a line of its own,
    // also after one that a stop cut short.
    if (agreed) appendFileSync(AGREED, `\n${agreed}\n`, { flush: true });
    if (!fresh) keepCopy(earlier);
  });
  const used = existsSync(AGREED) ? statSync(AGREED).size : 0;
  try {
    apply.immediate();
  } catch (error) {
    // The last step can fail too (a full disk). Nothing was deleted, so a yes given stays good.
    if (existsSync(AGREED)) truncateSync(AGREED, used);
    putBack(applied);
    throw error;
  }
  rmSync(earlier, { force: true });
}

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;

// The database's own tables: not a temporary one, nor what a search index keeps for itself. Asked
// as PRAGMA statements: a table of the owner's can bear the name pragma_table_list.
const tablesIn = (handle: Database.Database) =>
  (handle.pragma("main.table_list") as { name: string; type: string }[])
    .filter(({ name, type }) => /^(?:table|virtual)$/.test(type) && !/^sqlite_/i.test(name))
    .map(({ name }) => name);

const columnsOf = (handle: Database.Database, table: string) =>
  (handle.pragma(`main.table_info(${quoted(table)})`) as { name: string }[]).map(
    ({ name }) => name,
  );

// A column's value when it is not blank: byte by byte, whatever the column takes to be the same.
const filled = (column: string) => `nullif(${quoted(column)} collate binary, '')`;

// A table's name, or a column's after its table's and a dot, with what is not a plain letter, digit
// or line written as in a link, in small letters as SQLite compares them: so no name reads as another, in the SQL, the counts or the setting.
const plain = (name: string) =>
  encodeURIComponent(name)
    .replace(/[.!~*'()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)
    .toLowerCase();
const columnKey = (table: string, column: string) => `${plain(table)}.${plain(column)}`;

// One SQL token, as SQLite reads it: a space or a comment, a text or a quoted name, a word, a
// parameter's sign, or another sign.
const TOKEN =
  /([ \t\n\v\f\r\uFEFF]+|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|'((?:[^']|'')*)'|"((?:[^"]|"")*)"|`((?:[^`]|``)*)`|\[([^\]]*)\]|([\w\u0080-\uFFFF][\w$\u0080-\uFFFF]*)|([$@#:])|[\s\S]/g;

// The statements in SQL, each on one line with its words and names written plainly and one space
// between them. A trigger's own statements are part of it: it ends where SQLite ends it, at an END
// that begins a statement. A parameter is a ?: what follows one is not read as SQLite does.
function statements(sql: string): string[] {
  const all: string[] = [];
  let words: string[] = [];
  const end = () => {
    if (words.length) all.push(words.join(" ").replaceAll(" . ", "."));
    words = [];
  };
  for (const [sign, space, text, a, b, c, word, parameter] of sql.matchAll(TOKEN)) {
    if (space !== undefined) continue;
    const name =
      text?.replaceAll("''", "'") ??
      a?.replaceAll('""', '"') ??
      b?.replaceAll("``", "`") ??
      c ??
      word;
    if (parameter) words.push("?");
    else if (sign !== ";") words.push(name === undefined ? sign : plain(name) || "''");
    else if (
      /^create (?:temp(?:orary)? )?trigger /.test(words.slice(0, 4).join(" ")) &&
      words.slice(-2).join(" ") !== "; end"
    )
      words.push(sign);
    else end();
  }
  end();
  return all;
}

// What the tables hold: their records, and the values (not blank) in each column.
function held(): Map<string, number> {
  const found = new Map<string, number>();
  for (const table of tablesIn(sqlite)) {
    const columns = columnsOf(sqlite, table);
    const row = sqlite
      .prepare(
        `select count(*) as n${columns.map((c, i) => `, count(${filled(c)}) as c${i}`).join("")} from main.${quoted(table)}`,
      )
      .get() as Record<string, number>;
    found.set(plain(table), row.n ?? 0);
    for (const [i, column] of columns.entries())
      found.set(columnKey(table, column), row[`c${i}`] ?? 0);
  }
  return found;
}

// Of a table that lost records: how many went that were not in a trash that goes, and the values
// that the ones still there had before (read on a connection of its own, which sees the database
// as it was). Undefined for a table whose records no id tells apart.
function survivors(table: string, now: string, trash: boolean) {
  const reader = connect(join(dataDir, "db", "app.db"));
  try {
    const columns = columnsOf(reader, table);
    if (!columns.includes("id") || !columnsOf(sqlite, now).includes("id")) return undefined;
    const apart = (handle: Database.Database, name: string) =>
      (
        handle
          .prepare(`select count(*) = count(distinct quote(id)) as apart from main.${quoted(name)}`)
          .get() as { apart: number }
      ).apart === 1;
    if (!apart(reader, table) || !apart(sqlite, now)) return undefined;
    const left = new Set(
      sqlite
        .prepare(`select quote(id) as id from main.${quoted(now)}`)
        .pluck()
        .iterate(),
    );
    const values = new Map(columns.map((column) => [plain(column), 0]));
    let gone = 0;
    let all = 0;
    const flags = columns.map((c, i) => `, ${filled(c)} is not null as c${i}`).join("");
    for (const row of reader
      .prepare(
        `select quote(id) as id, ${trash ? `${filled("deleted_at")} is not null` : "0"} as trashed${flags} from main.${quoted(table)}`,
      )
      .iterate() as Iterable<Record<string, unknown>>) {
      if (left.has(row.id))
        for (const [i, c] of columns.entries())
          values.set(plain(c), (values.get(plain(c)) ?? 0) + Number(row[`c${i}`]));
      else {
        all += 1;
        if (!row.trashed) gone += 1;
      }
    }
    return { gone, all, values };
  } finally {
    reader.close();
  }
}

// A version that deletes what people saved here starts only when that was agreed to: a table or a
// column that goes with something in it, or one that holds less once the migrations have run.
// MIGRATION_DELETES agrees to those it names, for this very plan: how many migrations the database
// has, and the name and text of each, those to come too. Any other plan, or another table or
// column, is asked again. Each yes counts once: the used ones are kept beside the database, so an
// older copy put back is not emptied by a yes from before. Called before the migrations run, and
// what it gives after them, in the same transaction: a refusal leaves everything as it was, the
// copy from before the last migration too.
const AGREED = join(dirname(realpathSync(join(dataDir, "db", "app.db"))), "agreed-deletes");
function deletes({ applied, files, tags, open }: ReturnType<typeof toRun>) {
  const shape = (i: number) => {
    const { tables } = JSON.parse(
      readFileSync(`drizzle/meta/${String(i).padStart(4, "0")}_snapshot.json`, "utf8"),
    ) as { tables: Record<string, { name: string; columns: Record<string, { name: string }> }> };
    return Object.values(tables).flatMap(({ name, columns }) => [
      plain(name),
      ...Object.values(columns).map((column) => columnKey(name, column.name)),
    ]);
  };
  // Each table and column by its name on the way, and the one the database has it under.
  const before = held();
  const known = applied > 0 ? shape(applied - 1) : [];
  // What the owner's own migrations made is in no snapshot.
  const extra = new Set([...before.keys()].filter((key) => !known.includes(key)));
  const names = new Map([...known, ...extra].map((name) => [name, name]));
  const under = (key: string) => [...names].filter(([k]) => k === key || k.startsWith(`${key}.`));
  const goes: string[] = [];
  const drop = (key: string) => {
    const name = names.get(key);
    if (name) goes.push(name);
    // What the owner's own made in a table of the app's is named as well: nothing else tells of it.
    if (name && known.includes(name))
      goes.push(...under(key).flatMap(([, n]) => (known.includes(n) ? [] : [n])));
    for (const [k] of under(key)) names.delete(k);
  };
  const takesPlace = (sql: string, table: string, all: string[]) => {
    const bare = (s: string) => s.replaceAll(" main.", " ");
    const [, made = "", to] = /^alter table (\S+) rename to (\S+)$/.exec(bare(sql)) ?? [];
    const starts = [`insert into ${made} `, `create table ${made} as `];
    const filled = (s: string) =>
      starts.some((start) => bare(s).startsWith(start)) && bare(s).endsWith(` from ${table}`);
    return to === table && !names.has(made) && (made === `__new_${table}` || all.some(filled));
  };
  const temporary = new Set<string>();
  for (const i of open) {
    // Each piece by itself: SQLite reads them so.
    const all = (files[i]?.sql ?? []).flatMap(statements);
    const moved = new Set<string>();
    for (const sql of all) {
      const made =
        /^create (?:temp(?:orary)? table (?:if not exists )?(?:temp\.)?|(?:virtual )?table (?:if not exists )?temp\.)(\S+)/.exec(
          sql,
        )?.[1];
      if (made) temporary.add(made);
      const [, dropped, altered, column, to, gone] =
        /^drop table (?:if exists )?(\S+)$|^alter table (\S+) (?:rename (?:(?:column )?(\S+) )?to (\S+)|drop (?:column )?(\S+))$/.exec(
          sql,
        ) ?? [];
      const [table = "", schema] = (dropped ?? altered ?? "").split(".").reverse();
      // A temporary table goes before the one of its name, as in SQLite, and holds nothing kept.
      if (schema ? schema === "temp" : temporary.has(table)) {
        if (dropped || (to && !column)) temporary.delete(table);
        if (to && !column) temporary.add(to);
        continue;
      }
      if (!table || (schema && schema !== "main")) continue;
      // A table rebuilt is dropped once its rows are in the new one, which then takes its name.
      if (dropped && !all.some((s) => takesPlace(s, table, all))) drop(table);
      // One these migrations made holds nothing that was there before, but what it was given.
      if (dropped || !names.has(table)) continue;
      if (gone) drop(`${table}.${gone}`);
      if (!to) continue;
      const [from, now] = column ? [`${table}.${column}`, `${table}.${to}`] : [table, to];
      // One on the name went before the rename; a rename may be of capitals only.
      if (now !== from) drop(now);
      for (const [key, name] of under(from)) {
        names.delete(key);
        names.set(now + key.slice(from.length), name);
        moved.add(now + key.slice(from.length));
      }
    }
    const left = new Set(shape(i));
    for (const [key, name] of [...names]) {
      if (left.has(key)) continue;
      // Renamed by the owner's own SQL, which no snapshot tells of: followed as what is theirs.
      if (moved.has(key)) extra.add(name);
      if (!extra.has(name)) drop(key);
    }
  }
  /** The yes that was used, to be kept with the used ones. */
  return (): string | undefined => {
    const after = held();
    const lost = new Map(goes.map((name) => [name, before.get(name) ?? 0]));
    for (const [now, name] of names) {
      if (now.includes(".")) continue;
      const fewer = (before.get(name) ?? 0) - (after.get(now) ?? 0);
      const kept =
        fewer > 0
          ? survivors(
              decodeURIComponent(name),
              decodeURIComponent(now),
              // One the owner's own SQL made may mean anything.
              known.includes(`${name}.deleted_at`) && goes.includes(`${name}.deleted_at`),
            )
          : undefined;
      lost.set(name, kept?.gone ?? fewer);
      for (const [column, was] of under(now)) {
        if (column === now) continue;
        // Records that got another id are not told from those that went: then all values count.
        const had =
          (kept?.all === fewer ? kept.values : undefined)?.get(was.slice(name.length + 1)) ??
          before.get(was) ??
          0;
        lost.set(was, had - (after.get(column) ?? 0));
      }
    }
    const says = [...lost].filter(([, n]) => n > 0);
    // Under another name it has another list of the used ones.
    if (says.length > 0 && statSync(join(dataDir, "db", "app.db")).nlink > 1)
      throw new Error(
        "This version deletes what people have saved, and the database file has a second name (a hard link), so a yes to it could be used twice. Nothing has changed. Remove the other name, or make a copy of the file, and start again.",
      );
    const list = says
      .map(([name, n]) => `${decodeURIComponent(name)} (${n === 1 ? "1 record" : `${n} records`})`)
      .join(", ");
    const plan = (from: number) =>
      createHash("sha256")
        .update([from, ...files.map((f, i) => `${tags[i]} ${f.hash}`)].join("\n"))
        .digest("hex")
        .slice(0, 32);
    const [yes = "", agreed = ""] = (process.env.MIGRATION_DELETES ?? "").split(":");
    const used = existsSync(AGREED) ? readFileSync(AGREED, "utf8").split("\n") : [];
    const counts =
      // Given for a database with fewer of them it covers more than is still to run here: an older
      // version was put back on this one.
      Array.from({ length: applied + 1 }, (_, from) => plan(from)).includes(yes.slice(0, 32)) &&
      /^\.[0-9a-f]{8}$/.test(yes.slice(32)) &&
      !used.includes(yes);
    if (says.every(([name]) => counts && agreed.split(",").includes(name)))
      return counts ? yes : undefined;
    throw new Error(
      `This version deletes ${list}, and they do not come back. Nothing has changed yet. To delete them, start it with MIGRATION_DELETES=${plan(applied)}.${randomUUID().slice(0, 8)}:${says.map(([name]) => name).join(",")}`,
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
    const has = columnsOf(sqlite, table);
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
function keepCopy(earlier: string) {
  const copy = join(dirname(AGREED), "before-migration.db");
  rmSync(`${copy}.new`, { force: true });
  // On a connection of its own: SQLite makes no copy inside a transaction.
  const reader = connect(join(dataDir, "db", "app.db"));
  try {
    reader.exec(`VACUUM INTO '${copy.replace(/'/g, "''")}.new'`);
  } finally {
    reader.close();
  }
  if (existsSync(copy)) renameSync(copy, earlier);
  else writeFileSync(earlier, "");
  renameSync(`${copy}.new`, copy);
}

// The migrator reads what is applied before its transaction begins, so two processes that start
// in the same moment could both apply the same migration. One at a time: the others wait here,
// and the lock goes with its process however that ends.
// Beside the database itself, wherever a link to it stands.
const turn = new Database(join(dirname(AGREED), "migrating.lock"), { timeout: 60_000 });

// Some changes rebuild a table (e.g. making a column required). SQLite only lets a migration do
// that with foreign keys off, and ignores switching them off inside the migration's transaction;
// so they are off around it, and every reference is checked afterwards.
sqlite.pragma("foreign_keys = OFF");
try {
  turn.exec("BEGIN EXCLUSIVE");
  putBack(appliedCount() ?? 0);
  checkMigrations(false);
  applyPending();
  checkMigrations(true);
  checkReferences();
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
