// Smithable app kit: what a new version's migrations take from the records people saved, record by
// record: a total would hide the one that goes behind another that comes in or is filled in.
import { createHash, type Hash } from "node:crypto";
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
const columnsOf = (db: Reads, table: string) =>
  (
    db.prepare("SELECT name FROM pragma_table_info(?, 'main')").all(table) as { name: string }[]
  ).map(({ name }) => name.replace(/[A-Z]/g, (c) => c.toLowerCase()));
const count = (db: Reads, table: string, where = "") =>
  (db.prepare(`SELECT count(*) AS n FROM main.${quoted(table)}${where}`).get() as { n: number }).n;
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
  db
    .prepare("SELECT 1 FROM pragma_table_info(?, 'main') WHERE pk = 1 AND lower(name) = 'id'")
    .get(table) !== undefined;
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
  db.exec(`CREATE TABLE temp."__lost" (name, id); CREATE TABLE temp."__none" (name, id)`);

  /** Called before a migration's statements run; what it gives, once they have. */
  function watch({ statements, columns }: Step) {
    const said = saidBy(statements);
    const kept = columns
      .filter(({ saved }) => followed.has(saved))
      .map((column, i) => ({ ...column, was: `temp."__was_${i}"` }));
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
        const both = `WITH "__both" AS (SELECT k.id AS id, k.was AS "was", t.${quoted(column)} AS "now", t.id IS NULL AS away FROM ${was} k LEFT JOIN main.${quoted(table)} t ON t.id = k.id)`;
        try {
          // Those too whose value an earlier one of this start's migrations has cleared.
          if (check.without)
            db.prepare(
              `${both} INSERT INTO temp."__none" SELECT ?, id FROM "__both" WHERE NOT away AND (${check.without})
              UNION SELECT ?, id FROM main.${quoted(table)} WHERE id IN (SELECT id FROM temp."__lost" WHERE name = ?) AND id NOT IN (SELECT id FROM ${was})`,
            ).run(saved, saved, saved);
          // One that is away may come back with another value, or none.
          db.prepare(
            `${both} INSERT INTO temp."__lost" SELECT ?, id FROM "__both" WHERE CASE WHEN away THEN trim("was") <> '' ELSE (${check.lost}) END`,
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
   * has what is left by its name now and the one it was saved under, and `goes` what they take out.
   */
  function losses(was: Reads, names: Map<string, string>, goes: string[]) {
    const [deletes, changes] = [tally(), tally()];
    // Each value whole: quote() ends a text at a character 0.
    const exact = (c: string) =>
      `CASE typeof(${c}) WHEN 'text' THEN 'x' || hex(${c}) ELSE quote(${c}) END AS ${c}`;
    const what = (table: string, columns: string[]) =>
      `SELECT ${columns.map((c) => exact(quoted(c))).join(", ")} FROM main.${quoted(table)}`;
    const some = (column: string) => `nullif(${quoted(column)}, '') IS NOT NULL`;
    /** The saved values of the records listed there, without those a migration put in itself: they were nobody's. */
    function* listed(list: "__lost" | "__none", name: string) {
      const [table, column] = parts(name);
      const value = was.prepare(`${what(table, ["id", column])} WHERE id = ? AND ${some(column)}`);
      const ids = `SELECT DISTINCT id FROM temp.${list} WHERE name = ? AND id IN (SELECT id FROM main.${quoted(shown(nowOf.get(plain(table)) ?? plain(table)))}) ORDER BY id`;
      for (const { id = null } of db.prepare(ids).iterate(name) as IterableIterator<Row>) {
        const had = value.get(id);
        if (had) yield had;
      }
    }
    const nowOf = new Map([...names].map(([now, saved]) => [saved, now]));
    const namesIn = (list: string) =>
      (db.prepare(`SELECT DISTINCT name FROM temp.${list}`).all() as { name: string }[]).map(
        ({ name }) => name,
      );
    for (const name of namesIn("__none")) {
      const n = [...listed("__none", name)].length;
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
      if (has.length === 0) continue;
      if (apart(was, from) && apart(db, table)) {
        // Its trash goes, and is asked about as that.
        const trash = out.has(`${saved}.deleted_at`) ? some("deleted_at") : "0";
        const text = (values: string[]) =>
          values.map((v, i) => `, ${asText(`nullif(${v}, '')`)} AS c${i}`).join("");
        const now = `SELECT id${text(columns.map((c) => c.left))} FROM main.${quoted(table)}`;
        const own = keyed(db, table);
        if (!own)
          db.exec(
            `CREATE TABLE temp."__now" AS ${now}; CREATE INDEX temp."__now_id" ON "__now" (id)`,
          );
        const left = db.prepare(`${own ? now : 'SELECT * FROM temp."__now"'} WHERE id = ?`);
        const record = was.prepare(`${what(from, had)} WHERE id = ?`);
        const value = columns.map((c) =>
          was.prepare(`${what(from, ["id", c.column])} WHERE id = ?`),
        );
        // The app's own tables, which follow its names, have no such time.
        const people = had.includes("updated_at");
        const before = `SELECT id, ${trash} AS trashed${text(columns.map((c) => quoted(c.column)))} FROM main.${quoted(from)} ORDER BY id`;
        for (const row of rows(was, before)) {
          const id = row.id ?? null;
          const after = left.get(id) as Row | undefined;
          if (!after) {
            if (!row.trashed) deletes.add(saved, record.get(id));
            continue;
          }
          for (const [i, { key, column }] of columns.entries()) {
            const [then, is] = [row[`c${i}`] ?? null, after[`c${i}`] ?? null];
            if (then === null || then === is) continue;
            if (is === null) deletes.add(key, value[i]?.get(id));
            else if (people && column !== "updated_at") changes.add(key, value[i]?.get(id));
          }
        }
        if (!own) db.exec('DROP TABLE temp."__now"');
      } else {
        // Where no id tells the records apart there are only the totals, and the mark is of all that is there.
        const totals = (reads: Reads, name: string, values: string[]) =>
          Object.values(
            reads
              .prepare(
                `SELECT count(*) AS n${values.map((v, i) => `, count(nullif(${v}, '')) AS c${i}`).join("")} FROM main.${quoted(name)}`,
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
    for (const name of namesIn("__lost")) {
      // What goes with its column, its table or its record is said there.
      if (out.has(name) || out.has(name.split(".")[0] ?? "")) continue;
      for (const had of listed("__lost", name)) changes.add(name, had);
    }
    db.exec(`DROP TABLE temp."__lost"; DROP TABLE temp."__none"`);
    const order = [...out, ...names.values()];
    return { deletes: deletes.losses(order), changes: changes.losses(order) };
  }
  return { watch, losses };
}
