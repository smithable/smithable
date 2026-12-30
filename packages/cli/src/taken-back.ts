// A change that wrote a migration and the undo that takes it back leave the app, and its records, as
// they were. A migration gives a column back, not its values, so the undo's says in its first line
// which it takes back, and wherever a database is brought up to date, such a pair is listed as
// applied and not run when both are still to come and nothing stands between them. The app's
// startup (templates/src/db/index.ts) carries the same rule.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { git } from "./git.js";
import { treeText } from "./secrets.js";
import { writeTreeFile } from "./tree-files.js";

const LINE = /^-- Takes back ([\w, -]+)\n/;

/** The migrations a migration's first line says it takes back. */
const takesBack = (sql: string) => LINE.exec(sql)?.[1]?.split(", ") ?? [];

/**
 * The places of the migrations that take each other back (`skipped`), and of those that stand
 * (`open`), oldest first.
 */
export function takenBack(files: { tag: string; sql: string }[], from = 0) {
  const open: number[] = [];
  const skipped = new Set<number>();
  for (let i = from; i < files.length; i++) {
    const back = takesBack(files[i]?.sql ?? "");
    const last = open.slice(open.length - back.length);
    if (back.length && last.map((j) => files[j]?.tag).join() === back.join()) {
      open.length -= back.length;
      for (const j of [...last, i]) skipped.add(j);
    } else open.push(i);
  }
  return { open, skipped };
}

/**
 * What this version's own start does, told from what is in it: whether it leaves out a change and
 * its undo (`pairs`), and whether it asks before it deletes (`asks`). One made by an earlier
 * Smithable may do neither; in doubt it does not.
 */
export function startOf(dir: string): { pairs: boolean; asks: boolean } {
  const path = join(dir, "src", "db", "index.ts");
  const text = existsSync(path) ? treeText(path) : "";
  return {
    pairs: text.includes("/^-- Takes back ([\\w, -]+)\\n/") && text.includes("skipped.has(i)"),
    asks: text.includes("process.env.MIGRATION_DELETES"),
  };
}

/** The migrations a commit wrote, in their order. */
export const migrationsOf = (dir: string, sha: string): string[] =>
  git(dir, [
    ...["diff-tree", "--no-commit-id", "-r", "--root", "--name-only", "--diff-filter=A"],
    ...[sha, "--", "drizzle"],
  ])
    .out.split("\n")
    .flatMap((path) => /^drizzle\/([^/]+)\.sql$/.exec(path)?.[1] ?? [])
    .sort();

/** The project's migrations in the journal's order. */
export function projectMigrations(dir: string): { tag: string; sql: string; when: number }[] {
  const journal = join(dir, "drizzle", "meta", "_journal.json");
  if (!existsSync(journal)) return [];
  const { entries } = JSON.parse(treeText(journal)) as { entries: { tag: string; when: number }[] };
  return entries.map(({ tag, when }) => ({
    tag,
    when,
    sql: treeText(join(dir, "drizzle", `${tag}.sql`)),
  }));
}

/** The tables a migration left, by drizzle-kit's snapshot of it; undefined when there is none. */
export function tablesAt(dir: string, place: number): Tables | undefined {
  const path = join(dir, "drizzle", "meta", `${String(place).padStart(4, "0")}_snapshot.json`);
  return existsSync(path) ? (JSON.parse(treeText(path)) as { tables: Tables }).tables : undefined;
}
export type Tables = Record<string, { name: string; columns: Record<string, { name: string }> }>;

/**
 * The one statement of an undo's migration that has nothing to do: the change only gave records
 * other values. It is written all the same, since its first line is what keeps the change's own from
 * running on the values from before it. It touches no record; a migration needs a statement.
 */
export function nothingSql(tables: unknown): string[] {
  const [table] = Object.values(tables as Tables);
  const column = table && Object.values(table.columns)[0]?.name;
  return column ? [`UPDATE \`${table.name}\` SET \`${column}\` = \`${column}\` WHERE 0;\n`] : [];
}

/** The same whatever order the keys were written in. */
const inOrder = (value: unknown): string =>
  JSON.stringify(value, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );

/**
 * Which migrations an undo of `back` takes back, by the names a database that has yet to run them
 * knows them under; undefined when others stand between. An undo that is undone brings the change's
 * own migration back under a new name: undoing the change after that takes the new one back.
 */
export function named(files: { tag: string; sql: string }[], back: string[]): string[] | undefined {
  const sqlOf = (tag = "") => files.find((f) => f.tag === tag)?.sql ?? "";
  const open = takenBack(files).open.map((i) => files[i]?.tag ?? "");
  if (open.slice(-back.length).join() === back.join()) return back;
  const top = open.at(-1);
  if (top && takesBack(sqlOf(takesBack(sqlOf(top))[0])).join() === back.join()) return [top];
  // The undo that is undone is the newest migration, already matched with the change it took back.
  return back.length === 1 && files.at(-1)?.tag === back[0] ? back : undefined;
}

/**
 * The first line of an undo's last migration, which leaves the tables as `after`: the journal had
 * `known` before the undo, and `made` are the undo's own before this one. Only when that is the very shape from before the change, and no other
 * migration stands between: any other undo's migrations are run, and it is empty.
 */
export function takesBackLine(
  dir: string,
  known: number,
  back: string[] | undefined,
  after: unknown,
  made: string[] = [],
): string {
  if (!back?.length) return "";
  const written = projectMigrations(dir).slice(0, known);
  const tags = named(written, back);
  const first = written.findIndex((f) => f.tag === tags?.[0]);
  if (!tags || first < 1) return "";
  const before = tablesAt(dir, first - 1);
  if (!before || inOrder(before) !== inOrder(after)) return "";
  return `-- Takes back ${[...tags, ...made].join(", ")}\n`;
}

/** Writes that line where drizzle-kit's command line made the undo's migrations (from `known` on). */
export function sayTakenBack(dir: string, known: number, back: string[] | undefined): void {
  if (!back?.length) return;
  const files = projectMigrations(dir);
  const made = files.slice(known);
  const undo = made.pop();
  if (!undo) return;
  const after = tablesAt(dir, files.length - 1);
  const tags = made.map((f) => f.tag);
  const line = takesBackLine(dir, known, back, after, tags);
  if (line) writeTreeFile(join(dir, "drizzle", `${undo.tag}.sql`), line + undo.sql);
}

/** A name as the app's own start writes it (plain in templates/src/db/index.ts): none reads as another. */
export const plain = (name: string) =>
  encodeURIComponent(name)
    .replace(/[.!~*'()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)
    .toLowerCase();

/** A deletion as the start names it: a table, or a column of one. */
export const keyOf = ({ table, column }: { table: string; column?: string }): string =>
  column ? `${plain(table)}.${plain(column)}` : plain(table);

/** The names of a shape: each table, and each column as `table.column`. */
export const namesIn = (tables: Tables): string[] =>
  Object.values(tables).flatMap(({ name, columns }) => [
    plain(name),
    ...Object.values(columns).map((c) => `${plain(name)}.${plain(c.name)}`),
  ]);

/** The tables and columns the project's migrations up to that one made, by those names. */
export function madeAt(dir: string, last: number): string[] {
  const tables = tablesAt(dir, last);
  if (!tables)
    throw new Error(
      `The project has no snapshot of migration ${projectMigrations(dir)[last]?.tag}.`,
    );
  return namesIn(tables);
}
