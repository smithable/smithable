// Smithable app kit: what a new version's migrations take from the records people saved, record by
// record: a total would hide the one that goes behind another that comes in or is filled in.
import { createHash, type Hash } from "node:crypto";
import type Database from "better-sqlite3";

/** A column's key: its table's name and its own, parted by what no name has. */
export const columnKey = (table: string, column: string) => `${table}\0${column}`;
const parts = (key: string) => key.split("\0") as [table: string, column: string];
const shown = (key: string) => key.replace("\0", ".");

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
// A migration says it for each column whose values it makes into others. What another one does to
// the same column, with nothing said, takes every value that is not as it was.
const SAID = /^-- Changes (\{.*\})$/gm;
const ANY: Check = {
  lost: `trim("was") <> '' AND CAST("now" AS TEXT) IS NOT CAST("was" AS TEXT)`,
};
const saidBy = (statements: string[]) =>
  new Map(
    [...statements.join("\n").matchAll(SAID)].map(([, line = ""]) => {
      const { column, ...check } = JSON.parse(line) as Check & { column: string };
      return [column.replace(".", "\0"), check as Check];
    }),
  );
// One statement that leaves every record as it is, but for a column it takes out.
const LEAVES =
  /^\s*(?:--[^\n]*\n\s*)*(?:ALTER TABLE \S+ (?:ADD|RENAME|DROP)|CREATE (?:UNIQUE )?INDEX|DROP INDEX|CREATE TABLE)\b[^;]*;?\s*$/i;

type Reads = Pick<Database.Database, "prepare">;
type Row = Record<string, string | number | null>;

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;
const columnsOf = (db: Reads, table: string) =>
  (
    db.prepare("SELECT name FROM pragma_table_info(?, 'main')").all(table) as { name: string }[]
  ).map(({ name }) => name);
const count = (db: Reads, table: string, where = "", what = "count(*)") =>
  (db.prepare(`SELECT ${what} AS n FROM main.${quoted(table)}${where}`).get() as { n: number }).n;
/** Whether each record has an id, and one of its own. */
const apart = (db: Reads, table: string, columns: string[]) =>
  columns.includes("id") && count(db, table, "", "count(*) = count(DISTINCT id)") === 1;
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
  db.exec(`CREATE TABLE temp."__lost" (name, id)`);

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
        const both = `WITH "__both" AS (SELECT k.id AS id, k.was AS "was", t.${quoted(column)} AS "now" FROM ${was} k JOIN main.${quoted(table)} t ON t.id = k.id)`;
        let without = 0;
        try {
          if (check.without)
            ({ n: without } = db
              .prepare(`${both} SELECT count(*) AS n FROM "__both" WHERE ${check.without}`)
              .get() as { n: number });
          db.prepare(
            `${both} INSERT INTO temp."__lost" SELECT ?, id FROM "__both" WHERE ${check.lost}`,
          ).run(saved);
        } catch (cause) {
          throw new Error(
            `What this version does to the values in ${shown(saved)} could not be checked. Nothing has changed yet.`,
            { cause },
          );
        }
        if (without > 0)
          throw new Error(
            `This version needs a value in ${shown(saved)} that ${without === 1 ? "1 record does" : `${without} records do`} not have: what is there does not fit. Nothing has changed yet. Start the version from before again and correct ${without === 1 ? "it" : "them"} there.`,
          );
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
    const what = (table: string, columns: string[]) =>
      `SELECT ${columns.map((c) => `quote(${quoted(c)}) AS ${quoted(c)}`).join(", ")} FROM main.${quoted(table)}`;
    const some = (column: string) => `nullif(${quoted(column)}, '') IS NOT NULL`;
    const whole = (name: string) => {
      const [table, column] = parts(name);
      const all = columnsOf(was, table);
      const columns = column ? all.filter((c) => c === "id" || c === column) : all;
      if (!columns.includes(column ?? columns[0] ?? "")) return;
      const where = column ? ` WHERE ${some(column)}` : "";
      for (const row of rows(was, what(table, columns) + where)) deletes.add(name, row);
    };
    for (const name of goes) whole(name);

    const tables = steps.every((s) => s.statements.every((text) => LEAVES.test(text)))
      ? []
      : [...names].filter(([now]) => !now.includes("\0"));
    for (const [now, saved] of tables) {
      const [had, has] = [columnsOf(was, saved), columnsOf(db, now)];
      const columns = [...names].flatMap(([to, from]) => {
        const [column, left] = [parts(from)[1], parts(to)[1]];
        return to.startsWith(columnKey(now, "")) && had.includes(column) && !followed.has(from)
          ? [{ from, column, left: has.includes(left) ? quoted(left) : "NULL" }]
          : [];
      });
      if (has.length === 0) whole(saved);
      else if (apart(was, saved, had) && apart(db, now, has)) {
        // Its trash goes, and is asked about as that.
        const trash = goes.includes(columnKey(saved, "deleted_at"))
          ? "deleted_at IS NOT NULL"
          : "0";
        const text = (values: string[]) =>
          values.map((v, i) => `, CAST(nullif(${v}, '') AS TEXT) AS c${i}`).join("");
        const left = db.prepare(
          `SELECT id${text(columns.map((c) => c.left))} FROM main.${quoted(now)} WHERE id = ?`,
        );
        const record = was.prepare(`${what(saved, had)} WHERE id = ?`);
        const value = columns.map((c) =>
          was.prepare(`${what(saved, ["id", c.column])} WHERE id = ?`),
        );
        // The app's own tables, which follow its names, have no such time.
        const people = has.includes("updated_at");
        const before = `SELECT id, ${trash} AS trashed${text(columns.map((c) => quoted(c.column)))} FROM main.${quoted(saved)} ORDER BY id`;
        for (const row of rows(was, before)) {
          const id = row.id ?? null;
          const after = left.get(id) as Row | undefined;
          if (!after) {
            if (!row.trashed) deletes.add(saved, record.get(id));
            continue;
          }
          for (const [i, { from, column }] of columns.entries()) {
            const [then, is] = [row[`c${i}`] ?? null, after[`c${i}`] ?? null];
            if (then === null || then === is) continue;
            if (is === null) deletes.add(from, value[i]?.get(id));
            else if (people && column !== "updated_at") changes.add(from, value[i]?.get(id));
          }
        }
      } else {
        // Where no id tells the records apart there are only the totals, and the mark is of all that is there.
        const fewer = (name: string, n: number) => {
          if (n <= 0) return;
          deletes.add(name, n, n);
          for (const row of rows(was, what(saved, had))) deletes.add(name, row, 0);
        };
        fewer(saved, count(was, saved) - count(db, now));
        for (const { from, column, left } of columns)
          fewer(
            from,
            count(was, saved, ` WHERE ${some(column)}`) -
              count(db, now, ` WHERE nullif(${left}, '') IS NOT NULL`),
          );
      }
    }

    // The values followed, by what they were before any of the migrations.
    const lost = `SELECT DISTINCT name, id FROM temp."__lost" ORDER BY name, id`;
    for (const { name, id } of rows(db, lost)) {
      const [table, column] = parts(String(name));
      // What goes with its column or its table is said there.
      if (goes.includes(String(name)) || goes.includes(table)) continue;
      changes.add(String(name), was.prepare(`${what(table, ["id", column])} WHERE id = ?`).get(id));
    }
    db.exec(`DROP TABLE temp."__lost"`);
    const order = [...goes, ...names.values()];
    return { deletes: deletes.losses(order), changes: changes.losses(order) };
  }
  return { watch, losses };
}
