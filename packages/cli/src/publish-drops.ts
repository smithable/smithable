// What the next publish deletes in the published app. A published app runs every migration it has
// not run yet, so a table or a column that one of them drops goes with its values there, whatever
// the project's own copy of the database holds.
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { columnOf, plural } from "@smithable/adapter-tanstack";
import { humanize, type SpecIR, storageOf, validateContent } from "@smithable/core";
import { SPEC_FILES, showAt } from "./managed.js";
import { treeText } from "./secrets.js";
import { projectMigrations, type Tables, tablesAt, takenBack } from "./taken-back.js";

export interface Dropped {
  table: string;
  /** None: the whole table. */
  column?: string;
  /** Only what belonged to something that goes. */
  some?: true;
}

/** Tables given another name, and the columns that got one, as `table.column` before it. */
interface Renamed {
  tables: Map<string, string>;
  columns: Set<string>;
}

/** What goes between two shapes of the database; what only gets another name is no loss. */
export function dropsBetween(
  before: Tables,
  after: Tables,
  { tables, columns }: Renamed,
): Dropped[] {
  return Object.values(before).flatMap(({ name: table, columns: had }) => {
    const now = Object.values(after).find((t) => t.name === (tables.get(table) ?? table));
    if (!now) return [{ table }];
    const kept = new Set(Object.values(now.columns).map((c) => c.name));
    return Object.values(had).flatMap(({ name: column }) =>
      kept.has(column) || columns.has(`${table}.${column}`) || columns.has(`${now.name}.${column}`)
        ? []
        : [{ table, column }],
    );
  });
}

/** A name as the app's own start writes it (plain in templates/src/db/index.ts): none reads as another. */
const plain = (name: string) =>
  encodeURIComponent(name)
    .replace(/[.!~*'()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)
    .toLowerCase();

/** The names of a shape: each table, and each column as `table.column`. */
const namesIn = (tables: Tables): string[] =>
  Object.values(tables).flatMap(({ name, columns }) => [
    plain(name),
    ...Object.values(columns).map((c) => `${plain(name)}.${plain(c.name)}`),
  ]);

const MOVES =
  /\bDROP TABLE (?:IF EXISTS )?([^\s;]+)|\bALTER TABLE (\S+) (?:RENAME (?:(?:COLUMN )?(\S+) )?TO ([^\s;]+)|DROP (?:COLUMN )?([^\s;]+))/gi;

// A counter (sequences) is only ever moved to the kind's new name.
const ALONG =
  /\bDELETE FROM (?!sequences\b)([^\s;]+)|\bUPDATE (\S+) SET (\S+) = NULL WHERE [^;]*(?:\b__trash\b|\(SELECT k\.id )/gi;

/**
 * What an app that has run the first `published` migrations loses when it runs the rest, by the
 * names it knows them under. A change and its undo that are both still to come are not run
 * (taken-back.ts) and lose nothing; with another migration between them they are, and what the
 * change dropped comes back empty. The app's own start carries the same rule (deletes in
 * templates/src/db/index.ts), and counts what is there before and after.
 */
export function publishDrops(dir: string, published: number): Dropped[] {
  if (published < 1) return [];
  const files = projectMigrations(dir);
  const shape = (i: number) => {
    const tables = tablesAt(dir, i);
    if (!tables) throw new Error(`The project has no snapshot of migration ${files[i]?.tag}.`);
    return namesIn(tables);
  };
  const { open } = takenBack(files, published);
  if (!open.length) return [];
  // Each name on the way, and the one the published app has it under.
  const names = new Map(shape(published - 1).map((name) => [name, name]));
  const under = (key: string) => [...names].filter(([k]) => k === key || k.startsWith(`${key}.`));
  const lost: Dropped[] = [];
  const along: Dropped[] = [];
  const drop = (key: string) => {
    const [table = "", column] = names.get(key)?.split(".").map(decodeURIComponent) ?? [];
    if (table) lost.push(column === undefined ? { table } : { table, column });
    for (const [k] of under(key)) names.delete(k);
  };
  // A temporary table hides the one of its name: a rename may then be of either, and is not followed.
  const temporary = new Set<string>();
  for (const i of open) {
    // Without texts and comments, and each name written plainly.
    const sql = (files[i]?.sql ?? "")
      .replaceAll("--> statement-breakpoint", ";")
      .replace(
        /'(?:[^']|'')*'|--[^\n]*|\/\*[\s\S]*?\*\/|"((?:[^"]|"")*)"|`((?:[^`]|``)*)`|\[([^\]]*)\]/g,
        (_, a?: string, b?: string, c?: string) => {
          const name = a?.replaceAll('""', '"') ?? b?.replaceAll("``", "`") ?? c;
          return name === undefined ? " " : plain(name);
        },
      )
      .replace(/[^ -~\s]+/g, encodeURIComponent)
      .replace(/\s+/g, " ")
      .replace(/\bmain ?\. ?/gi, "")
      .toLowerCase();
    for (const [, name = ""] of sql.matchAll(
      /\bcreate (?:temp(?:orary)? table (?:if not exists )?|(?:virtual )?table (?:if not exists )?temp ?\. ?)([^\s(;]+)/g,
    ))
      temporary.add(name);
    for (const [, dropped, table = "", column, to, gone] of sql.matchAll(MOVES)) {
      // A table rebuilt is dropped once its rows are in the new one, which then takes its name.
      if (dropped && !sql.includes(`alter table __new_${dropped} rename to`)) drop(dropped);
      if (dropped || table.startsWith("__new_")) continue;
      if (gone) drop(`${table}.${gone}`);
      if (!to) continue;
      const [from, now] = column ? [`${table}.${column}`, `${table}.${to}`] : [table, to];
      // One on the name went before the rename.
      drop(now);
      if (temporary.has(table)) {
        drop(from);
        if (!column) temporary.add(to);
      }
      for (const [key, name] of under(from)) {
        names.delete(key);
        names.set(now + key.slice(from.length), name);
      }
    }
    // What a trash or a kind of record takes along: rows of other tables, and what pointed to it.
    for (const [, rows, table, cleared] of sql.matchAll(ALONG)) {
      const [had = "", column] =
        names
          .get(rows ?? `${table}.${cleared}`)
          ?.split(".")
          .map(decodeURIComponent) ?? [];
      if (had) along.push({ table: had, ...(column ? { column } : {}), some: true });
    }
    const left = new Set(shape(i));
    for (const key of [...names.keys()]) if (!left.has(key)) drop(key);
  }
  const all = new Set<string>();
  const trash = (d: Dropped) => !d.column && all.has(`${d.table}.deleted_at`);
  return [...lost, ...along].filter((d) => {
    const name = d.column ? `${d.table}.${d.column}` : d.table;
    if (all.has(name) || (d.some && (all.has(d.table) || trash(d)))) return false;
    all.add(name);
    return true;
  });
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/**
 * What the app is started with once those deletions are agreed to (MIGRATION_DELETES), as its own
 * start reckons it: the plan, which is how many migrations the published app has run and the name and
 * hash of each in order, those to come too, a mark of its own, since each yes counts once, and what goes. Any other plan, or anything
 * more that goes, is not agreed to.
 */
export const agreement = (dir: string, published: number, lost: Dropped[]): string =>
  `${sha256([published, ...projectMigrations(dir).map((m) => `${m.tag} ${sha256(m.sql)}`)].join("\n")).slice(0, 32)}.${randomUUID().slice(0, 8)}:${lost.map(({ table, column }) => (column ? `${plain(table)}.${plain(column)}` : plain(table))).join(",")}`;

/**
 * Whether a yes is for this plan. The app itself, which knows what each holds, sees to that it names
 * all that is lost, and that it counts once.
 */
export const agreesTo = (yes: string | undefined, agree: string): boolean =>
  yes?.split(".")[0] === agree.split(".")[0];

/** The dropped values in the app's own words, by the spec and the labels of a commit. */
export function sayDrops(dir: string, rev: string, ir: SpecIR | undefined, lost: Dropped[]) {
  const text = showAt(dir, rev, SPEC_FILES.content);
  const content =
    text && ir ? validateContent({ path: SPEC_FILES.content, text }, ir).content : undefined;
  const models = new Map(ir?.models.map((m) => [columnOf(m.name, "id").table, m]));
  const kind = (table: string) => {
    const model = models.get(table);
    if (!model) return `${humanize(table).toLowerCase()} records`;
    const words = content?.models[model.name];
    return (words?.pluralLabel ?? plural(words?.label ?? humanize(model.name))).toLowerCase();
  };
  const says = lost.map(({ table, column, some }) => {
    if (table === "record_links" && some) return "the links sent of what goes";
    if (table === "sent_documents" && some) return "the copies sent of what goes";
    if (column === undefined)
      return some ? `the ${kind(table)} that go with it` : `all ${kind(table)}`;
    if (column === "deleted_at") return `the trash of ${kind(table)}`;
    const model = models.get(table);
    const field = model?.fields.find((f) => {
      const storage = storageOf(f);
      return (
        storage !== "none" &&
        columnOf(model.name, f.name, storage === "reference").column === column
      );
    });
    const label =
      (model && field && content?.models[model.name]?.fields[field.name]?.label) ??
      humanize(field?.name ?? column);
    return `the ${label.toLowerCase()} ${some ? "" : "values "}on ${kind(table)}${some ? " that go with it" : ""}`;
  });
  return [...new Set(says)];
}

/** "a", "a and b", "a, b and c". */
export const listed = (says: string[]): string =>
  says.length < 2 ? (says[0] ?? "") : `${says.slice(0, -1).join(", ")} and ${says.at(-1)}`;

/** The project's journal: each migration's name and when it was made. */
export function journalOf(dir: string): { tag: string; when: number }[] {
  const path = join(dir, "drizzle", "meta", "_journal.json");
  if (!existsSync(path)) return [];
  return (JSON.parse(treeText(path)) as { entries: { tag: string; when: number }[] }).entries;
}
