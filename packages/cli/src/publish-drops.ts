// What the next publish deletes in the published app. A published app runs every migration it has
// not run yet, so a table or a column that one of them drops goes with its values there, whatever
// the project's own copy of the database holds.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { columnOf, NOTHING_LOST, plural } from "@smithable/adapter-tanstack";
import { humanize, type SpecIR, storageOf, validateContent } from "@smithable/core";
import { SPEC_FILES, showAt } from "./managed.js";
import { treeText } from "./secrets.js";
import {
  keyOf,
  madeAt,
  plain,
  projectMigrations,
  startOf,
  type Tables,
  takenBack,
} from "./taken-back.js";

export interface Dropped {
  table: string;
  /** None: the whole table. */
  column?: string;
  /** Only what belonged to something that goes. */
  some?: true;
  /** It stays, and a value goes only where the change does not keep it: the app itself looks. */
  changes?: true;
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

/** Whether a migration ends the transaction it runs in, or opens another database: the app's own start refuses it. */
export const refusedAtStart = (sql: string): boolean =>
  statements(sql).some((s) =>
    /^(?:begin|commit|end|rollback|attach|detach)\b|(?:^| )\?(?: |$)/.test(s),
  );

// A counter (sequences) is only ever moved to the kind's new name.
const ALONG =
  /^delete from (?!sequences(?: |$))(\S+)|^update (\S+) set (\S+) = null where .*(?:\b__trash\b|\( select k\.id )/;

/**
 * What an app that has run the first `published` migrations loses when it runs the rest, by the
 * names it knows them under. A change and its undo that are both still to come are not run
 * (taken-back.ts) and lose nothing; with another migration between them they are, and what the
 * change dropped comes back empty. The app's own start carries the same rule (deletes in
 * templates/src/db/index.ts), and counts what is there before and after; one that does not know the
 * rule runs them all.
 */
export const publishDrops = (dir: string, published: number): Dropped[] =>
  publishLosses(dir, published).filter((l) => !l.changes);

/** The same with the columns whose type or choices change on the way (changeLines). */
export function publishLosses(
  dir: string,
  published: number,
  pairs = startOf(dir).pairs,
): Dropped[] {
  if (published < 1) return [];
  const files = projectMigrations(dir);
  const shape = (i: number) => madeAt(dir, i);
  const open = pairs ? takenBack(files, published).open : files.map((_, i) => i).slice(published);
  if (!open.length) return [];
  // Each name on the way, and the one the published app has it under.
  const names = new Map(shape(published - 1).map((name) => [name, name]));
  const under = (key: string) => [...names].filter(([k]) => k === key || k.startsWith(`${key}.`));
  const lost: Dropped[] = [];
  const along: Dropped[] = [];
  const changed = new Set<string>();
  const drop = (key: string) => {
    const [table = "", column] = names.get(key)?.split(".").map(decodeURIComponent) ?? [];
    if (table) lost.push(column === undefined ? { table } : { table, column });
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
  const theirs = new Set<string>();
  for (const i of open) {
    const moved = new Set<string>();
    const all = (files[i]?.sql ?? "").split("--> statement-breakpoint").flatMap(statements);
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
    // What a trash or a kind of record takes along: rows of other tables, and what pointed to it.
    for (const sql of all) {
      const [, rows, table, cleared] = ALONG.exec(sql) ?? [];
      if (!rows && !table) continue;
      const [had = "", column] =
        names
          .get(rows ?? `${table}.${cleared}`)
          ?.split(".")
          .map(decodeURIComponent) ?? [];
      if (had) along.push({ table: had, ...(column ? { column } : {}), some: true });
    }
    const left = new Set(shape(i));
    for (const [key, name] of [...names]) {
      if (left.has(key)) continue;
      // Renamed by the owner's own SQL, which no snapshot tells of: followed as what is theirs.
      if (moved.has(key)) theirs.add(name);
      if (!theirs.has(name)) drop(key);
    }
    for (const [, line = ""] of (files[i]?.sql ?? "").matchAll(/^-- Changes (\{.*\})$/gm)) {
      const { column, lost } = JSON.parse(line) as { column: string; lost?: string };
      const name = names.get(column.split(".").map(plain).join("."));
      if (name && lost !== NOTHING_LOST) changed.add(name);
    }
  }
  const stays = new Set(names.values());
  for (const name of changed) {
    const [table = "", column = ""] = name.split(".").map(decodeURIComponent);
    // What goes later is said there.
    if (stays.has(name)) lost.push({ table, column, changes: true });
  }
  const all = new Set<string>();
  const trash = (d: Dropped) => !d.column && all.has(keyOf({ ...d, column: "deleted_at" }));
  return [...lost, ...along].filter((d) => {
    const name = keyOf(d);
    if (all.has(name) || (d.some && (all.has(plain(d.table)) || trash(d)))) return false;
    all.add(name);
    return true;
  });
}

/** What the app keeps on a record beside its fields (core's OWN_COLUMNS), as people know it. */
const OWN_WORDS: Record<string, (kind: string) => string> = {
  owner_id: (kind) => `the owners of ${kind}`,
  deleted_at: (kind) => `the trash of ${kind}`,
  deleted_by: (kind) => `who put ${kind} in the trash`,
  deleted_with: (kind) => `what ${kind} went to the trash with`,
  window_from: (kind) => `the show dates of ${kind}`,
  window_until: (kind) => `the show dates of ${kind}`,
  pay_held_at: (kind) => `the marks on ${kind} that wait for payment`,
};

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
  const says = lost.map(({ table, column, some, changes }) => {
    if (table === "record_links" && some) return "the links sent of what goes";
    if (table === "sent_documents" && some) return "the copies sent of what goes";
    if (column === undefined)
      return some ? `the ${kind(table)} that go with it` : `all ${kind(table)}`;
    const model = models.get(table);
    const field = model?.fields.find((f) => {
      const storage = storageOf(f);
      return (
        storage !== "none" &&
        columnOf(model.name, f.name, storage === "reference").column === column
      );
    });
    // Without its model a column may be a field of that name: only the trash is known by itself.
    if (!field && (model || column === "deleted_at")) {
      // Who put a record in the trash, and with what, goes unsaid beside the trash itself.
      const trash = lost.some((d) => d.table === table && d.column === "deleted_at");
      const own = OWN_WORDS[trash && column.startsWith("deleted_") ? "deleted_at" : column];
      if (own) return own(kind(table));
    }
    const label =
      (model && field && content?.models[model.name]?.fields[field.name]?.label) ??
      humanize(field?.name ?? column);
    return `the ${label.toLowerCase()} ${some ? "" : "values "}on ${kind(table)}${some ? " that go with it" : changes ? " that this version cannot keep" : ""}`;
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

// Said here: the function itself is written as in the app's start, which a test compares.
export { statements };
