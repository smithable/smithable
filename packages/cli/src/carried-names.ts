// The rows the kit keeps about a kind of record or a field name it as text. A rename carries them
// along (renameModelSql, renameColumnSql); one made before it did left them under the old name.
// Every rename is in the app's own migrations, so an upgrade reads them there and carries the rows
// once. A name that has stood for something else too is left alone, and said.
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  CARRIED,
  carryFieldSql,
  carryMarksSql,
  carryModelSql,
  columnOf,
  endLeftLinksSql,
  hasMarks,
} from "@smithable/adapter-tanstack";
import { camel, type SpecIR } from "@smithable/core";
import { git } from "./git.js";
import { treeText } from "./secrets.js";

type Tables = Record<
  string,
  { columns: Record<string, unknown>; indexes?: Record<string, unknown> }
>;
type Rename =
  | { at: number; kind: "model"; from: string; to: string }
  | { at: number; kind: "field"; table: string; from: string; to: string };

/**
 * The statements that carry what earlier renames left behind, the names they carry it to, and those
 * it cannot be known for: each as "Client (once Customer)".
 */
export function leftBehind(
  dir: string,
  ir: SpecIR,
): { sql: string[]; names: string[]; unsure: string[] } {
  const none = { sql: [], names: [], unsure: [] };
  const meta = join(dir, "drizzle", "meta");
  if (!existsSync(join(meta, "_journal.json"))) return none;
  const { entries } = JSON.parse(treeText(join(meta, "_journal.json"))) as {
    entries: { idx: number; tag: string }[];
  };
  // An older file may be gone: the upgrade goes on, and what it would have told is not known.
  const kept = (path: string) => (existsSync(path) ? treeText(path) : undefined);
  const files = entries.map((e) => kept(join(dir, "drizzle", `${e.tag}.sql`)) ?? "");
  const snapshots = entries.map((e) =>
    kept(join(meta, `${String(e.idx).padStart(4, "0")}_snapshot.json`)),
  );
  const tables = snapshots.map((s) => s && (JSON.parse(s) as { tables: Tables }).tables);
  const renames = files.flatMap((sql, at) => renamesIn(sql, at));
  // One that carried its rows, and any before a migration that carried them for it, is done.
  const settled = files.findLastIndex((sql) => sql.includes(REPAIRED));
  const open = (r: Rename) => r.at > settled && !files[r.at]?.includes(CARRIED);
  // The marks of what went to the trash together came along later than the rest did: a kind's
  // rename may have carried that and left them, where a table had any and one still does.
  const marks = tables.map((t) => Object.entries(t || {}).some(([n, table]) => hasMarks(n, table)));
  const marksDone = files.map((sql, at) => !marks[at] || sql.includes("SET `deleted_with`"));
  const marksSettled = files.findLastIndex((sql, at) => sql.includes(REPAIRED) && marksDone[at]);
  const marksOpen = (r: Rename) =>
    r.kind === "model" && r.at > marksSettled && !marksDone[r.at] && marks.at(-1) === true;
  const newest = snapshots.at(-1);
  if (!newest || !renames.some((r) => open(r) || marksOpen(r))) return none;

  /** Where a table is after every rename that comes after place `i` in the list. */
  const tableNow = (table: string, i: number) =>
    renames
      .slice(i + 1)
      .reduce(
        (t, r) =>
          r.kind === "model" && columnOf(r.from, "id").table === t ? columnOf(r.to, "id").table : t,
        table,
      );
  const sql: string[] = [];
  const names: string[] = [];
  const unsure: string[] = [];
  const carried = new Set<string>();
  renames.forEach((r, i) => {
    if (r.kind !== "model" || !(open(r) || marksOpen(r))) return;
    const now = renames
      .slice(i + 1)
      .reduce((name, o) => (o.kind === "model" && o.from === name ? o.to : name), r.to);
    // Renamed back since, or gone and with no rows to look up.
    if (now === r.from || !ir.models.some((m) => m.name === now)) return;
    const { table } = columnOf(r.from, "id");
    const told = `${now} (once ${r.from})`;
    // The name has stood for another kind since.
    if (tables.slice(r.at).some((t) => !t || table in t)) unsure.push(told);
    else {
      names.push(told);
      if (open(r)) {
        sql.push(...carryModelSql(newest, r.from, now));
        carried.add(now);
      } else sql.push(...carryMarksSql(newest, r.from, now));
    }
  });
  // Once every old name is today's: what the app would have done for the links meanwhile.
  for (const model of carried) sql.push(...endLeftLinksSql(newest, model));
  renames.forEach((r, i) => {
    if (r.kind !== "field" || !open(r)) return;
    const table = tableNow(r.table, i);
    const model = ir.models.find((m) => columnOf(m.name, "id").table === table);
    if (!model) return;
    const now = renames
      .slice(i + 1)
      .reduce(
        (column, o, j) =>
          o.kind === "field" && o.from === column && tableNow(o.table, i + 1 + j) === table
            ? o.to
            : column,
        r.to,
      );
    const reference = (f: (typeof model.fields)[number]) =>
      f.type.kind === "relation" && !f.type.many;
    const field = model.fields.find(
      (f) => columnOf(model.name, f.name, reference(f)).column === now,
    );
    if (!field || now === r.from) return;
    const was = camel(reference(field) ? r.from.replace(/_id$/, "") : r.from);
    // The table has had the old column again since, or a field of today reads like it.
    const has = (t: Tables | "" | undefined, name: string) =>
      !t || r.from in (t[name]?.columns ?? {});
    const again = tables.slice(r.at).some((t) => has(t, r.table) || has(t, table));
    const like = model.fields.some((f) => f.name.toLowerCase() === was.toLowerCase());
    const told = `${model.name}.${field.name} (once ${was})`;
    if (again || like) unsure.push(told);
    else {
      names.push(told);
      sql.push(
        ...carryFieldSql(newest, model.name, was, field.name, {
          reference: reference(field),
          anyCase: true,
        }),
      );
    }
  });
  return {
    sql: sql.map((line, i) => (i === 0 ? `${REPAIRED}\n${line}` : line)),
    names: [...new Set(names)],
    unsure: [...new Set(unsure)],
  };
}

/** What an upgrade says of the names it left; Studio's release review says the same of `leftNames`. */
export const LEFT_NAMES =
  "What the app keeps beside the records from before a rename (activity, reviews, mail threads, number series, what went to the trash together) stays under the old name, because that name has stood for something else too. The records themselves are complete.";

/** The names as an upgrade's record has them, beside what else it did. */
export const namesRecord = ({ names, unsure }: { names: string[]; unsure: string[] }) => ({
  ...(names.length ? { carried: names } : {}),
  ...(unsure.length ? { left: unsure } : {}),
});

/**
 * The names the last upgrade that left any could not carry. Read from its record and not worked out
 * again: once an upgrade has carried the rest, a later one no longer looks at them. Told until the
 * app is published after it, as the owner can do nothing about them: `published` is when that was
 * last, or the version that is live.
 */
export function leftNames(dir: string, published: { at?: string; commit?: string } = {}): string[] {
  const found = git(dir, [
    "log",
    "-1",
    "--format=%H %cI%n%b",
    '--grep=^Smithable-Upgrade: .*"left":\\["',
  ]);
  const text = found.ok && /^Smithable-Upgrade: (.+)$/m.exec(found.out)?.[1];
  if (!text) return [];
  const [commit = "", at = ""] = found.out.split("\n", 1)[0]?.split(" ") ?? [];
  if (published.at && Date.parse(published.at) > Date.parse(at)) return [];
  if (published.commit && git(dir, ["merge-base", "--is-ancestor", commit, published.commit]).ok)
    return [];
  try {
    const { left } = JSON.parse(text) as { left?: unknown };
    return Array.isArray(left) ? left.filter((name) => typeof name === "string") : [];
  } catch {
    return [];
  }
}

/** The first line of the migration that carries them. */
const REPAIRED = "-- Rows kept under names from before earlier renames.";

/** The renames a migration made: Smithable writes each in one way. */
function renamesIn(sql: string, at: number): Rename[] {
  const lines = sql
    .split("--> statement-breakpoint")
    .map((s) => s.replace(/^\s*--.*$/gm, "").trim());
  const moved = new Map(
    lines.flatMap((line) => {
      const m = line.match(/^ALTER TABLE `([^`]+)` RENAME TO `([^`]+)`;?$/);
      return m ? [[m[1] as string, m[2] as string]] : [];
    }),
  );
  return lines.flatMap((line): Rename[] => {
    // The log's line has the kinds' names as they are written; the table's has them in snake case.
    const kind = line.match(/^UPDATE `audit_log` SET `model` = '(\w+)' WHERE `model` = '(\w+)';?$/);
    if (kind) {
      const [to, from] = [kind[1] as string, kind[2] as string];
      return moved.get(columnOf(from, "id").table) === columnOf(to, "id").table
        ? [{ at, kind: "model", from, to }]
        : [];
    }
    const field = line.match(/^ALTER TABLE `([^`]+)` RENAME COLUMN `([^`]+)` TO `([^`]+)`;?$/);
    return field
      ? [
          {
            at,
            kind: "field",
            table: field[1] as string,
            from: field[2] as string,
            to: field[3] as string,
          },
        ]
      : [];
  });
}
