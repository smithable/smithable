// Smithable app kit: what a new version's migrations take from the records people saved, record by
// record: a total would hide the one that goes behind another that comes in or is filled in.
import { createHash, type Hash, randomUUID } from "node:crypto";
import type Database from "better-sqlite3";

/**
 * A table's name, or a column's after its table's and a dot, in small letters, as SQLite compares them, and
 * with what is no plain letter, digit or line written as in a link: so no name reads as another.
 */
export const plain = (name: string) =>
  encodeURIComponent(name)
    .replace(/[.!~*'()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)
    .toLowerCase();
export const columnKey = (table: string, column: string) => `${plain(table)}.${plain(column)}`;
const parts = (key: string) => key.split(".").map(decodeURIComponent) as [string, string];
export const shown = (key: string) => decodeURIComponent(key);

/** A column's key after a migration, before it, and when this start began. */
export interface Column {
  now: string;
  before: string;
  saved: string;
}
export interface Step {
  statements: string[];
  columns: Column[];
}
/** What goes, in how many records, and a mark of which they are and what they had. */
export interface Loss {
  name: string;
  n: number;
  mark: string;
}

/** How the records that lose their value are found, by "was" and "now", its value before and after. */
interface Check {
  lost: string;
  /** Those a required field has no value for. */
  without?: string;
}
/** A value as text: a whole number reads 8 in a column of either kind of number. */
function asText(value: string) {
  return `CASE WHEN typeof(${value}) = 'real' AND ${value} = CAST(${value} AS INTEGER) THEN CAST(CAST(${value} AS INTEGER) AS TEXT) ELSE CAST(${value} AS TEXT) END`;
}
// A migration says it for each column whose values it makes into others. What another one does to
// the same column, with nothing said, takes every value that is not as it was.
const SAID = /^-- Changes (\{.*\})$/gm;
const ANY: Check = {
  lost: `trim("was") <> '' AND ${asText('"now"')} IS NOT ${asText('"was"')}`,
};
const saidBy = (statements: string[]) =>
  new Map(
    [...statements.join("\n").matchAll(SAID)].map(([, line = ""]) => {
      const { column, ...check } = JSON.parse(line) as Check & { column: string };
      const [table = "", name = ""] = column.split(".");
      return [columnKey(table, name), check as Check];
    }),
  );
// One statement that leaves every record as it is, but for a column it takes out.
const LEAVES =
  /^\s*(?:--[^\n]*\n\s*)*(?:ALTER TABLE (?:`[^`]+`|"[^"]+"|\w+) (?:ADD|RENAME|DROP)|CREATE (?:UNIQUE )?INDEX|DROP INDEX|CREATE TABLE)\b[^;]*;?\s*$/i;

type Reads = Pick<Database.Database, "prepare">;
type Row = Record<string, string | number | null>;

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;
// Only plain letters are the same to SQLite in capitals: Å is not å.
// Asked as a PRAGMA statement: a table of the owner's can bear the name pragma_table_info.
const infoOf = (db: Reads, table: string) =>
  (
    db.prepare(`PRAGMA main.table_info(${quoted(table)})`).all() as { name: string; pk: number }[]
  ).map(({ name, pk }) => ({ name: name.replace(/[A-Z]/g, (c) => c.toLowerCase()), pk }));
const columnsOf = (db: Reads, table: string) => infoOf(db, table).map(({ name }) => name);
/** A value, or none for a blank one: byte by byte, whatever the column takes to be the same. */
const filled = (value: string) => `nullif(${value} COLLATE BINARY, '')`;
/** Whether an id of its own, one that is read as it is, finds each record, whatever the table says of its ids. */
function apart(db: Reads, table: string) {
  if (!columnsOf(db, table).includes("id")) return false;
  const most = Number.MAX_SAFE_INTEGER;
  const odd = `id IS NULL OR (typeof(id) = 'integer' AND id NOT BETWEEN -${most} AND ${most})`;
  const { ids, n } = db
    .prepare(
      `SELECT count(DISTINCT CASE WHEN NOT (${odd}) THEN id END) AS ids, count(*) AS n FROM main.${quoted(table)}`,
    )
    .get() as { ids: number; n: number };
  return ids === n;
}
/** Whether a record is found by its id without reading the whole table. */
const keyed = (db: Reads, table: string) =>
  infoOf(db, table).some(({ name, pk }) => name === "id" && pk === 1);
const rows = (db: Reads, sql: string) => db.prepare(sql).iterate() as IterableIterator<Row>;

function tally() {
  const found = new Map<string, { n: number; mark: Hash }>();
  return {
    add(name: string, row: unknown, n = 1) {
      const loss = found.get(name) ?? { n: 0, mark: createHash("sha256") };
      found.set(name, loss);
      loss.n += n;
      loss.mark.update(`${JSON.stringify(row)}\n`);
    },
    losses: (order: string[]): Loss[] =>
      [...found]
        .map(([name, { n, mark }]) => ({ name, n, mark: mark.digest("hex").slice(0, 8) }))
        .sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name)),
  };
}

/** Follows what the migrations of one start do, in the transaction they run in. */
export function changedValues(db: Pick<Database.Database, "exec" | "prepare">, steps: Step[]) {
  // The columns some migration speaks of are followed through each of them; the rest are compared once.
  const followed = new Set(
    steps.flatMap(({ statements, columns }) => {
      const said = saidBy(statements);
      return columns.filter(({ now }) => said.has(now)).map(({ saved }) => saved);
    }),
  );
  // Names no table of the app has: SQLite would read one of the same name here in its place.
  const own = `__${randomUUID().slice(0, 8)}`;
  const [LOST, NONE, NOW] = [`temp.${own}_lost`, `temp.${own}_none`, `temp.${own}_now`];
  db.exec(`CREATE TABLE ${LOST} (name, id); CREATE TABLE ${NONE} (name, id)`);

  /** Called before a migration's statements run; what it gives, once they have. */
  function watch({ statements, columns }: Step) {
    const said = saidBy(statements);
    const kept = columns
      .filter(({ saved }) => followed.has(saved))
      .map((column, i) => ({ ...column, was: `temp.${own}_was_${i}` }));
    for (const { before, was } of kept) {
      const [table, column] = parts(before);
      db.exec(
        `CREATE TABLE ${was} (id, was); INSERT INTO ${was} SELECT id, ${quoted(column)} FROM main.${quoted(table)} WHERE ${quoted(column)} IS NOT NULL`,
      );
    }
    return () => {
      for (const { now, saved, was } of kept) {
        const [table, column] = parts(now);
        const check = said.get(now) ?? ANY;
        const both = `WITH "__both" AS (SELECT k.id AS id, k.was AS "was", t.${quoted(column)} COLLATE BINARY AS "now", t.id IS NULL AS away FROM ${was} k LEFT JOIN main.${quoted(table)} t ON t.id = k.id)`;
        try {
          // Those too whose value an earlier one of this start's migrations has cleared.
          if (check.without)
            db.prepare(
              `${both} INSERT INTO ${NONE} SELECT ?, id FROM "__both" WHERE NOT away AND (${check.without})
              UNION SELECT ?, id FROM main.${quoted(table)} WHERE id IN (SELECT id FROM ${LOST} WHERE name = ?) AND id NOT IN (SELECT id FROM ${was})`,
            ).run(saved, saved, saved);
          // One that is away may come back with another value, or none.
          db.prepare(
            `${both} INSERT INTO ${LOST} SELECT ?, id FROM "__both" WHERE CASE WHEN away THEN trim("was") <> '' ELSE (${check.lost}) END`,
          ).run(saved);
        } catch (cause) {
          throw new Error(
            `What this version does to the values in ${shown(saved)} could not be checked. Nothing has changed yet.`,
            { cause },
          );
        }
        db.exec(`DROP TABLE ${was}`);
      }
    };
  }

  /**
   * What the migrations took, once they have run. `was` still reads the database as it was, `names`
   * has what is left by its name now and the one it was saved under, `goes` what they take out, and
   * `known` what the app's own migrations had made.
   */
  function losses(was: Reads, names: Map<string, string>, goes: string[], known: string[]) {
    const [deletes, changes] = [tally(), tally()];
    // Each value whole: quote() ends a text at a character 0.
    const exact = (c: string, as = c) =>
      `CASE typeof(${c}) WHEN 'text' THEN 'x' || hex(${c}) ELSE quote(${c}) END AS ${as}`;
    const what = (table: string, columns: string[]) =>
      `SELECT ${columns.map((c) => exact(quoted(c))).join(", ")} FROM main.${quoted(table)}`;
    const some = (column: string) => `${filled(quoted(column))} IS NOT NULL`;
    /** The saved values of the records listed there, without those a migration put in itself: they were nobody's. */
    function* listed(list: string, name: string) {
      const [table, column] = parts(name);
      const value = was.prepare(`${what(table, ["id", column])} WHERE id = ? AND ${some(column)}`);
      const ids = `SELECT DISTINCT id FROM ${list} WHERE name = ? AND id IN (SELECT id FROM main.${quoted(shown(nowOf.get(plain(table)) ?? plain(table)))}) ORDER BY id`;
      for (const { id = null } of db.prepare(ids).iterate(name) as IterableIterator<Row>) {
        const had = value.get(id);
        if (had) yield had;
      }
    }
    const nowOf = new Map([...names].map(([now, saved]) => [saved, now]));
    const namesIn = (list: string) =>
      (db.prepare(`SELECT DISTINCT name FROM ${list}`).all() as { name: string }[]).map(
        ({ name }) => name,
      );
    for (const name of namesIn(NONE)) {
      let n = 0;
      for (const _ of listed(NONE, name)) n += 1;
      if (n > 0)
        throw new Error(
          `This version needs a value in ${shown(name)} that ${n === 1 ? "1 record does" : `${n} records do`} not have: what is there does not fit. Nothing has changed yet. Start the version from before again and correct ${n === 1 ? "it" : "them"} there.`,
        );
    }
    const whole = (name: string) => {
      const [table, column] = parts(name);
      const all = columnsOf(was, table);
      // With the time a record was put in the trash goes that it is there, so the record itself.
      const columns =
        column && column !== "deleted_at" && apart(was, table)
          ? all.filter((c) => c === "id" || c === column)
          : all;
      if (!columns.includes(column ?? columns[0] ?? "")) return;
      const where = column ? ` WHERE ${some(column)}` : "";
      for (const row of rows(was, what(table, columns) + where)) deletes.add(name, row);
    };
    // What the statements took out, whether or not they were read right.
    const out = new Set(goes);
    for (const [now, saved] of names) {
      const [table, column] = parts(now);
      const has = columnsOf(db, table);
      if (has.length === 0 ? !column : column && !has.includes(column)) out.add(saved);
    }
    for (const name of out) whole(name);

    const triggers = db.prepare("SELECT 1 FROM main.sqlite_master WHERE type = 'trigger'").get();
    const tables =
      !triggers && steps.every((s) => s.statements.every((text) => LEAVES.test(text)))
        ? []
        : [...names].filter(([now]) => !now.includes("."));
    for (const [now, saved] of tables) {
      const [table, from] = [shown(now), shown(saved)];
      const [had, has] = [columnsOf(was, from), columnsOf(db, table)];
      const columns = [...names].flatMap(([to, key]) => {
        const [column, left] = [parts(key)[1], parts(to)[1]];
        return to.startsWith(`${now}.`) &&
          had.includes(column) &&
          has.includes(left) &&
          !followed.has(key)
          ? [{ key, column, left: quoted(left) }]
          : [];
      });
      // One that is no longer there is said above; one that was not there had nothing.
      if (has.length === 0 || had.length === 0) continue;
      if (apart(was, from) && apart(db, table)) {
        // Its trash goes, and is asked about as that. A column of that name the owner made may mean anything.
        const bin = `${saved}.deleted_at`;
        const trash = known.includes(bin) && out.has(bin) ? some("deleted_at") : "0";
        const text = (values: string[]) =>
          values.map((v, i) => `, ${asText(filled(v))} AS c${i}`).join("");
        const now = `SELECT id AS id${text(columns.map((c) => c.left))} FROM main.${quoted(table)}`;
        const quick = keyed(db, table);
        if (!quick)
          db.exec(`CREATE TABLE ${NOW} AS ${now}; CREATE INDEX ${NOW}_id ON ${own}_now (id)`);
        const left = db.prepare(`${quick ? now : `SELECT * FROM ${NOW}`} WHERE id = ?`);
        // The app's own tables, which follow its names, have no such time.
        const people = had.includes("updated_at");
        const before = `SELECT id AS id, ${trash} AS trashed${text(columns.map((c) => quoted(c.column)))}${had.map((c, i) => `, ${exact(quoted(c), `x${i}`)}`).join("")} FROM main.${quoted(from)} ORDER BY id`;
        const at = had.indexOf("id");
        for (const row of rows(was, before)) {
          const id = row.id ?? null;
          const after = left.get(id) as Row | undefined;
          if (!after) {
            if (!row.trashed)
              deletes.add(
                saved,
                had.map((_, i) => row[`x${i}`]),
              );
            continue;
          }
          for (const [i, { key, column }] of columns.entries()) {
            const [then, is] = [row[`c${i}`] ?? null, after[`c${i}`] ?? null];
            if (then === null || then === is) continue;
            const saw = [row[`x${at}`], row[`x${had.indexOf(column)}`]];
            if (is === null) deletes.add(key, saw);
            else if (people && column !== "updated_at") changes.add(key, saw);
          }
        }
        if (!quick) db.exec(`DROP TABLE ${NOW}`);
      } else {
        // Where no id tells the records apart there are only the totals, and the mark is of all that is there.
        const totals = (reads: Reads, name: string, values: string[]) =>
          Object.values(
            reads
              .prepare(
                `SELECT count(*) AS n${values.map((v, i) => `, count(${filled(v)}) AS c${i}`).join("")} FROM main.${quoted(name)}`,
              )
              .get() as Record<string, number>,
          );
        const before = totals(
          was,
          from,
          columns.map((c) => quoted(c.column)),
        );
        const after = totals(
          db,
          table,
          columns.map((c) => c.left),
        );
        let all: string | undefined;
        for (const [i, name] of [saved, ...columns.map((c) => c.key)].entries()) {
          const n = (before[i] ?? 0) - (after[i] ?? 0);
          if (n <= 0) continue;
          if (all === undefined) {
            const mark = createHash("sha256");
            for (const row of rows(was, what(from, had))) mark.update(`${JSON.stringify(row)}\n`);
            all = mark.digest("hex");
          }
          deletes.add(name, [n, all], n);
        }
      }
    }

    // The values followed, by what they were before any of the migrations.
    for (const name of namesIn(LOST)) {
      // What goes with its column, its table or its record is said there.
      if (out.has(name) || out.has(name.split(".")[0] ?? "")) continue;
      for (const had of listed(LOST, name)) changes.add(name, had);
    }
    db.exec(`DROP TABLE ${LOST}; DROP TABLE ${NONE}`);
    const order = [...out, ...names.values()];
    return { deletes: deletes.losses(order), changes: changes.losses(order) };
  }
  return { watch, losses };
}
