import { channelsOf, type FieldIR, plural, type SpecIR, snake } from "@smithable/core";
import type { ValueCheck } from "./convert-values.js";
import { momentText } from "./moments.js";
import { creatorOwned } from "./owners.js";

/**
 * The SQL table and column of a model's field, as the generated Drizzle schema names them.
 * A reference (`customer: Customer!`) is stored in `customer_id`.
 */
export function columnOf(
  model: string,
  field: string,
  reference = false,
): { table: string; column: string } {
  return { table: snake(plural(model)), column: reference ? `${snake(field)}_id` : snake(field) };
}

/**
 * drizzle-kit's SQL with the references it adds to an existing table made whole. drizzle-kit 0.31
 * leaves the other table's name bare, and one named like an SQL word (`values`, from a model
 * Value) then breaks the migration; and it leaves out what the end of the record referred to does
 * (ON DELETE), so an optional reference was not cleared and the delete was refused. The rule is
 * read from `after`, the snapshot the migration leads to.
 */
export function wholeReferences(sql: string, after: { tables: unknown }): string {
  const tables = after.tables as RenameSnapshot["tables"];
  return sql
    .replace(/REFERENCES ([A-Za-z_][A-Za-z0-9_]*)\(/g, "REFERENCES `$1`(")
    .replace(
      /(ALTER TABLE `([^`]+)` ADD `([^`]+)` [^;]*REFERENCES `[^`]+`\([^)]+\));/g,
      (whole, add: string, table: string, column: string) => {
        const key = Object.values(tables[table]?.foreignKeys ?? {}).find(
          (k) => k.columnsFrom.length === 1 && k.columnsFrom[0] === column,
        );
        return key?.onDelete && key.onDelete !== "no action"
          ? `${add} ON DELETE ${key.onDelete};`
          : whole;
      },
    );
}

/**
 * drizzle-kit's SQL with a rebuilt table's copy limited to the columns the table had (`before`, the
 * snapshot the migration starts from): when one migration both rebuilds a table (a column made
 * optional) and adds columns to it, drizzle-kit 0.31 copies the new columns from the old table as
 * well, which has none of them, and the migration fails ("no such column") at the app's start.
 * A column is left out only when the table truly lacks it at that point: a column renamed earlier
 * in the same SQL (RENAME COLUMN, Smithable's own; drizzle-kit without a terminal never emits a
 * rename) counts as there. A copy that would keep nothing, or a table the snapshot lacks, is left
 * as drizzle-kit wrote it, so it fails loudly rather than drop data.
 */
export function copyKeptColumns(sql: string, before: string): string {
  const tables =
    (JSON.parse(before) as { tables?: Record<string, { columns?: Record<string, unknown> }> })
      .tables ?? {};
  return sql.replace(
    /INSERT INTO `__new_([^`]+)`\(([^)]*)\) SELECT ([^;]*?) FROM `\1`;/g,
    (whole, table: string, into: string, _select: string, at: number) => {
      const had = tables[table]?.columns;
      if (!had) return whole;
      const there = new Set(Object.keys(had));
      const renamed = /ALTER TABLE `([^`]+)` RENAME COLUMN `[^`]+` TO `([^`]+)`;/g;
      for (const m of sql.slice(0, at).matchAll(renamed))
        if (m[1] === table) there.add(m[2] as string);
      const kept = into.split(", ").filter((c) => there.has(JSON.parse(c) as string));
      if (!kept.length) return whole;
      return `INSERT INTO \`__new_${table}\`(${kept.join(", ")}) SELECT ${kept.join(", ")} FROM \`${table}\`;`;
    },
  );
}

/** A required column of an undo, and the SQL value records without one get; none: they stay empty. */
export interface ColumnFill {
  table: string;
  column: string;
  value?: string;
}

/**
 * What a record without a value gets in a required column that comes back, as SQL: the field's
 * default, else an empty text, 0, no, an empty list. Undefined where nothing stands for "empty" (a date, a picture, a reference)
 * or two records may not hold the same: the column then lets records be without one.
 */
export function emptyValue(field: FieldIR, timeZone: string | undefined): string | undefined {
  if (field.type.kind === "relation" || field.unique || field.sequence) return undefined;
  const type = field.type.kind === "choice" ? "choice" : field.type.name;
  if (field.default !== undefined) {
    // A number, fixed the once this is written: a migration that has run never changes.
    if (type === "datetime") return String(Date.parse(momentText(String(field.default), timeZone)));
    if (type === "money") return String(Math.round(Number(field.default) * 100));
    return typeof field.default === "string"
      ? `'${field.default.replaceAll("'", "''")}'`
      : String(Number(field.default));
  }
  switch (type) {
    case "int":
    case "money":
    case "decimal":
    case "bool":
      return "0";
    case "pictures":
    case "files":
      return "'[]'";
    case "date":
    case "datetime":
    case "picture":
    case "file":
    case "sound":
      return undefined;
    default:
      return "''";
  }
}

/**
 * drizzle-kit's SQL with the required columns of an undo filled where a record has no value: a
 * published app's records lost theirs, or were made without, and SQLite stops at a required
 * column with none. The development database never shows it: its values come back from its copy.
 */
export function fillColumns(sql: string, fills: ColumnFill[] = []): string {
  let filled = sql;
  for (const { table, column, value } of fills) {
    filled = filled.replace(
      new RegExp(`(ALTER TABLE \`${table}\` ADD \`${column}\` \\w+) NOT NULL`, "g"),
      (_, add: string) => (value === undefined ? add : `${add} DEFAULT ${value} NOT NULL`),
    );
    if (value === undefined)
      filled = filled.replace(
        new RegExp(
          `(CREATE TABLE \`__new_${table}\` \\([^;]*?\\t\`${column}\` \\w+) NOT NULL`,
          "g",
        ),
        (_, before: string) => before,
      );
    else
      filled = filled.replace(
        new RegExp(
          `(INSERT INTO \`__new_${table}\`\\([^)]*\\) SELECT )([^;]*?)( FROM \`${table}\`;)`,
          "g",
        ),
        (_, into: string, select: string, from: string) =>
          `${into}${select
            .split(", ")
            .map((c) => (c === `"${column}"` ? `coalesce(${c}, ${value})` : c))
            .join(", ")}${from}`,
      );
  }
  return filled;
}

/** A column whose values are converted: the SQL of the new value on the old one, "column" (T5411). */
export interface ColumnConversion {
  table: string;
  column: string;
  value: string;
  /**
   * No two records may share a value: `value` looks at the whole table (a window function), which only
   * the copy into a rebuilt table can (rebuiltFor).
   */
  unique?: true;
  required?: boolean;
  /** How the app tells which records it took a value from (changeLines). */
  check?: ValueCheck;
}

/**
 * The migration's statements with the values of fields that change type converted: in the copy of a
 * table drizzle-kit rebuilds, after fillColumns, and with a statement of its own where the column's
 * type stays the same (an int and an amount of money are both an integer) and nothing is rebuilt.
 */
export function convertColumns(
  statements: string[],
  conversions: ColumnConversion[] = [],
  fills: ColumnFill[] = [],
): string[] {
  let out = statements;
  const own: string[] = [];
  for (const { table, column, value } of conversions) {
    const copy = new RegExp(
      `(INSERT INTO \`__new_${table}\`\\([^)]*\\) SELECT )([^;]*?)( FROM \`${table}\`;)`,
    );
    if (out.some((s) => copy.test(s)))
      out = out.map((s) =>
        s.replace(
          copy,
          (_, into: string, select: string, from: string) =>
            `${into}${select.replace(`"${column}"`, () => value)}${from}`,
        ),
      );
    else {
      const fill = fills.find((f) => f.table === table && f.column === column);
      const set = fill?.value === undefined ? value : `coalesce(${value}, ${fill.value})`;
      // A required column with nothing to put in it keeps what it has: the app must start.
      const kept = fill && fill.value === undefined ? ` AND (${value}) IS NOT NULL` : "";
      own.push(
        `UPDATE \`${table}\` SET \`${column}\` = ${set} WHERE \`${column}\` IS NOT NULL${kept};\n`,
      );
    }
  }
  return [...out, ...own];
}

/**
 * The schema snapshot to compare with when a unique field is converted and its column's type stays
 * the same: the column required where it was not, or the other way, so that drizzle-kit rebuilds the
 * table. One record's new value may be what another still has, and one that fits nothing is without,
 * neither of which an UPDATE in place can do.
 */
export function rebuiltFor(snapshotJson: string, conversions: ColumnConversion[] = []): string {
  const unique = conversions.filter((c) => c.unique);
  if (!unique.length) return snapshotJson;
  const snapshot = JSON.parse(snapshotJson) as Snapshot;
  for (const { table, column, required } of unique) {
    const was = snapshot.tables[table]?.columns[column];
    if (was) was.notNull = !required;
  }
  return JSON.stringify(snapshot);
}

/**
 * SQL for a choice value that goes: the records holding it get the new one, or nothing ("").
 */
export function choiceValueSql(model: string, field: string, from: string, to: string): string {
  const { table, column } = columnOf(model, field);
  const quoted = (v: string) => `'${v.replaceAll("'", "''")}'`;
  return `UPDATE \`${table}\` SET \`${column}\` = ${to ? quoted(to) : "NULL"} WHERE \`${column}\` = ${quoted(from)};\n`;
}

/**
 * A choice's values became others: a record lost its own when it has none now, or when it has one
 * that another record had, or got, from another value. `__both` has every record's value before
 * and after (the kit's db/changed-values.ts).
 */
export const choicesMoved = `"was" IS NOT "now" AND ("now" IS NULL OR "now" IN (SELECT "now" FROM "__both" GROUP BY "now" HAVING count(DISTINCT "was") > 1))`;

/**
 * What a migration says of the columns whose values it makes into others, by the names after it: a
 * comment for each, with the conditions a published app finds the records by that lose theirs. The
 * app reads them when it starts (the kit's db/changed-values.ts); in a column with none every value
 * that is not as it was counts.
 */
export function changeLines(
  conversions: ColumnConversion[] = [],
  fills: ColumnFill[] = [],
  values: { model: string; field: string }[] = [],
): string {
  const lines = new Map<string, ValueCheck>();
  for (const { model, field } of values) {
    const { table, column } = columnOf(model, field);
    lines.set(`${table}.${column}`, { lost: choicesMoved });
  }
  for (const { table, column, check } of conversions) {
    if (!check) continue;
    const filled = fills.some(
      (f) => f.table === table && f.column === column && f.value !== undefined,
    );
    lines.set(`${table}.${column}`, filled ? { lost: check.lost } : check);
  }
  return [...lines]
    .map(([column, check]) => `-- Changes ${JSON.stringify({ column, ...check })}\n`)
    .join("");
}

/**
 * The kit's tables whose rows name a kind of record in `model`, and with `field` one of its fields:
 * a rename carries them along. A new table of the kit with such a column belongs here
 * (the CLI's carried-names.test.ts looks). A number's counter has both names in its key (`sequences`), and the
 * audit log names fields in its lists as well.
 */
export const NAMING_TABLES: Record<string, { field?: true }> = {
  file_reviews: { field: true },
  uploads: { field: true },
  sent_documents: {},
  record_links: {},
  mail_threads: {},
  outgoing_mail: {},
  outgoing_call: {},
  outgoing_push: {},
  outgoing_sms: {},
  audit_log: {},
};

/** The line a rename's migration has before the kit's rows, which says that they were carried. */
export const CARRIED = "-- The rows the app keeps about it follow.";

const text = (value: string) => `'${value.replaceAll("'", "''")}'`;

/** The kit's own table of that name in the snapshot, not a kind's (every kind has updated_at). */
function kitTable(snapshot: Snapshot, table: string) {
  const columns = snapshot.tables[table]?.columns;
  return columns && !columns.updated_at ? columns : undefined;
}

/** The counters that `where` picks, whose keys all begin with `from`, under `to` in its place. */
function moveCounters(from: string, to: string, where: string): string[] {
  return [
    // A number is never given twice: of two counters, the one that is ahead.
    `INSERT INTO \`sequences\` (\`key\`, \`last\`) SELECT ${text(to)} || substr(\`key\`, ${from.length + 1}), \`last\` FROM \`sequences\` WHERE ${where} ON CONFLICT (\`key\`) DO UPDATE SET \`last\` = max(\`last\`, excluded.\`last\`);`,
    `DELETE FROM \`sequences\` WHERE ${where};`,
  ];
}

/**
 * The records a merge's line lists (`$.moved`, …), those that `which` changed by `into`. The list is
 * read again with json(): not every SQLite still knows a subquery's result as JSON, and one that does
 * not would write it as a text.
 */
const mergedLists = (lists: string[], which: string, into: string) =>
  lists.map(
    (list) =>
      `UPDATE \`audit_log\` SET \`details\` = json_set(\`details\`, '$.${list}', json((SELECT json_group_array(json(CASE WHEN ${which} THEN ${into} ELSE \`value\` END)) FROM json_each(\`audit_log\`.\`details\`, '$.${list}')))) WHERE \`action\` = 'merged' AND EXISTS (SELECT 1 FROM json_each(\`audit_log\`.\`details\`, '$.${list}') WHERE ${which});`,
  );

/** What a `-- Changes` line has as `lost` where every value stays what it was, by another name. */
export const NOTHING_LOST = "0";

/** Whether the snapshot's table has a trash, and not a field of the owner's named as its column. */
export const hasMarks = (
  name: string,
  table?: { columns: Record<string, unknown>; indexes?: Record<string, unknown> },
) => Boolean(table?.columns.deleted_with && table.indexes?.[`${name}_deleted_with`]);

/**
 * The statements that give the marks of what went to the trash together ("Customer:12", in every
 * table with a trash) the kind's name `to`. Each says of its column that nothing is lost: a
 * published app compares what its records hold before and after, and would ask about them.
 */
export function carryMarksSql(snapshotJson: string, from: string, to: string): string[] {
  const { tables } = JSON.parse(snapshotJson) as Snapshot;
  const length = from.length + 1;
  return Object.keys(tables)
    .filter((name) => hasMarks(name, tables[name]))
    .map(
      (name) =>
        `-- Changes ${JSON.stringify({ column: `${name}.deleted_with`, lost: NOTHING_LOST })}\nUPDATE \`${name}\` SET \`deleted_with\` = ${text(`${to}:`)} || substr(\`deleted_with\`, ${length + 1}) WHERE substr(\`deleted_with\`, 1, ${length}) = ${text(`${from}:`)};`,
    );
}

/**
 * The statements that give the kit's rows and marks about the kind `from` the name `to`, in the
 * tables as the snapshot names them.
 */
export function carryModelSql(snapshotJson: string, from: string, to: string): string[] {
  const snapshot = JSON.parse(snapshotJson) as Snapshot;
  const lines = Object.keys(NAMING_TABLES)
    .filter((table) => kitTable(snapshot, table)?.model)
    .map(
      (table) => `UPDATE \`${table}\` SET \`model\` = ${text(to)} WHERE \`model\` = ${text(from)};`,
    );
  if (kitTable(snapshot, "sequences"))
    lines.push(
      ...moveCounters(
        `${from}.`,
        `${to}.`,
        `substr(\`key\`, 1, ${from.length + 1}) = ${text(`${from}.`)}`,
      ),
    );
  if (kitTable(snapshot, "audit_log")?.details)
    lines.push(
      ...mergedLists(
        ["moved", "trashed", "cleared"],
        `json_extract(\`value\`, '$.model') = ${text(from)}`,
        `json_set(\`value\`, '$.model', ${text(to)})`,
      ),
    );
  return [...lines, ...carryMarksSql(snapshotJson, from, to)];
}

/**
 * The statements that give the kit's rows about the field `from` of `model` the name `to`. With
 * `anyCase` the old name is known by its letters alone: a column's name does not say which were
 * capitals (`cv_url` was cvUrl or cvURL). A merge's old and new values are found by the exact name.
 */
export function carryFieldSql(
  snapshotJson: string,
  model: string,
  from: string,
  to: string,
  { reference = false, anyCase = false } = {},
): string[] {
  const snapshot = JSON.parse(snapshotJson) as Snapshot;
  const is = (value: string, name: string) =>
    anyCase ? `lower(${value}) = ${text(name.toLowerCase())}` : `${value} = ${text(name)}`;
  const lines = Object.entries(NAMING_TABLES)
    .filter(([table, names]) => names.field && kitTable(snapshot, table)?.field)
    .map(
      ([table]) =>
        `UPDATE \`${table}\` SET \`field\` = ${text(to)} WHERE \`model\` = ${text(model)} AND ${is("`field`", from)};`,
    );
  const key = `${model}.${from}`;
  if (kitTable(snapshot, "sequences"))
    // One counter, or one per owner: "Order.number", "Order.number:<owner id>".
    lines.push(
      ...moveCounters(
        key,
        `${model}.${to}`,
        `${is(`substr(\`key\`, 1, ${key.length})`, key)} AND substr(\`key\`, ${key.length + 1}, 1) IN ('', ':')`,
      ),
    );
  const audit = kitTable(snapshot, "audit_log");
  // The log has a reference by its key in the app's code: customerId.
  const [was, now] = reference ? [`${from}Id`, `${to}Id`] : [from, to];
  if (audit?.fields)
    lines.push(
      `UPDATE \`audit_log\` SET \`fields\` = (SELECT json_group_array(CASE WHEN ${is("`value`", was)} THEN ${text(now)} ELSE \`value\` END) FROM json_each(\`audit_log\`.\`fields\`)) WHERE \`model\` = ${text(model)} AND EXISTS (SELECT 1 FROM json_each(\`audit_log\`.\`fields\`) WHERE ${is("`value`", was)});`,
    );
  if (audit?.details) {
    lines.push(
      ...mergedLists(
        ["moved", "cleared"],
        `json_extract(\`value\`, '$.model') = ${text(model)} AND ${is("json_extract(`value`, '$.key')", was)}`,
        `json_set(\`value\`, '$.key', ${text(now)})`,
      ),
      // What a merge changed on the record it kept, by field.
      ...["before", "after"].map(
        (side) =>
          `UPDATE \`audit_log\` SET \`details\` = json_remove(json_set(\`details\`, '$.${side}.${now}', json(\`details\` -> '$.${side}.${was}')), '$.${side}.${was}') WHERE \`action\` = 'merged' AND \`model\` = ${text(model)} AND json_type(\`details\`, '$.${side}.${was}') IS NOT NULL;`,
      ),
    );
  }
  return lines;
}

/**
 * What the app does with the links to a record when it is trashed or removed, for the records of
 * `model` that were so while the kit's rows had another name and it found none: open links end, and
 * a removed record's copies and links go. A person's withdrawal that found none left no trace.
 */
export function endLeftLinksSql(snapshotJson: string, model: string): string[] {
  const snapshot = JSON.parse(snapshotJson) as Snapshot;
  const { table } = columnOf(model, "id");
  const records = snapshot.tables[table]?.columns;
  if (!records || !kitTable(snapshot, "sent_documents") || !kitTable(snapshot, "record_links"))
    return [];
  const of = (which: string) => `\`model\` = ${text(model)} AND \`record_id\` ${which}`;
  const links = (which: string) =>
    `(\`document_id\` IN (SELECT \`id\` FROM \`sent_documents\` WHERE ${of(which)}) OR (\`kind\` = 'pay' AND ${of(which)}))`;
  const trashed = `IN (SELECT \`id\` FROM \`${table}\` WHERE \`deleted_at\` IS NOT NULL)`;
  const removed = `NOT IN (SELECT \`id\` FROM \`${table}\`)`;
  return [
    ...(records.deleted_at
      ? [
          `UPDATE \`record_links\` SET \`ended_at\` = unixepoch() * 1000, \`ended\` = 'trashed' WHERE \`ended_at\` IS NULL AND ${links(trashed)};`,
        ]
      : []),
    // The links by a statement of their own: references are off while an app migrates.
    `DELETE FROM \`record_links\` WHERE ${links(removed)};`,
    `DELETE FROM \`sent_documents\` WHERE ${of(removed)};`,
  ];
}

/** The statements after a rename's own, the first with the line that says what they are. */
const carried = (lines: string[]) =>
  lines.map((line, i) => (i === 0 ? `${CARRIED}\n${line}` : line));

/**
 * The statements of a custom migration that renames a field's column, keeping its data and what
 * the kit keeps about the field.
 */
export function renameColumnSql(
  snapshotJson: string,
  model: string,
  from: string,
  to: string,
  reference = false,
): string[] {
  const { table, column } = columnOf(model, from, reference);
  const renamed = columnOf(model, to, reference).column;
  return [
    `ALTER TABLE \`${table}\` RENAME COLUMN \`${column}\` TO \`${renamed}\`;`,
    ...carried(carryFieldSql(snapshotJson, model, from, to, { reference })),
  ];
}

type Snapshot = {
  tables: Record<
    string,
    {
      columns: Record<string, { name: string; notNull?: boolean }>;
      indexes?: Record<string, { columns: string[] }>;
      uniqueConstraints?: Record<string, { columns: string[] }>;
      compositePrimaryKeys?: Record<string, { columns: string[] }>;
      foreignKeys?: Record<
        string,
        { tableTo?: string; columnsFrom?: string[]; columnsTo?: string[] }
      >;
    }
  >;
};

/**
 * The snapshot without some tables and columns, and without every index, key and reference
 * that names them: what drizzle-kit is then asked to reach from the one before.
 */
function without(snapshot: Snapshot, tables: Set<string>, columns: Map<string, Set<string>>) {
  for (const table of tables) delete snapshot.tables[table];
  for (const [name, t] of Object.entries(snapshot.tables)) {
    const gone = columns.get(name) ?? new Set<string>();
    for (const column of gone) delete t.columns[column];
    for (const key of ["indexes", "uniqueConstraints", "compositePrimaryKeys"] as const) {
      const entries = t[key];
      if (entries)
        for (const [n, v] of Object.entries(entries))
          if (v.columns.some((c) => gone.has(c))) delete entries[n];
    }
    for (const [n, fk] of Object.entries(t.foreignKeys ?? {})) {
      const to = fk.tableTo ? columns.get(fk.tableTo) : undefined;
      if (
        fk.columnsFrom?.some((c) => gone.has(c)) ||
        (fk.tableTo && tables.has(fk.tableTo)) ||
        fk.columnsTo?.some((c) => to?.has(c))
      )
        delete t.foreignKeys?.[n];
    }
  }
  return snapshot;
}

/**
 * drizzle-kit asks whether a table (or a column of one table) that goes and another that comes
 * are one renamed, and without a terminal that question is an error. Smithable says its renames
 * itself (renameColumnSql, renameModelSql), so what is left is never a rename: when both are
 * there, this is the snapshot with what goes taken out, for a first step of drops alone and a
 * second of additions alone, neither of which asks. Undefined when nothing could be asked.
 */
export function goneFirst(
  previousJson: string,
  current: { tables: Record<string, { columns: Record<string, unknown> }> },
): string | undefined {
  const previous = JSON.parse(previousJson) as Snapshot;
  if (!previous.tables) return undefined;
  const tables = new Set(Object.keys(previous.tables).filter((t) => !current.tables[t]));
  const columns = new Map<string, Set<string>>();
  let asks = tables.size > 0 && Object.keys(current.tables).some((t) => !previous.tables[t]);
  for (const [name, t] of Object.entries(previous.tables)) {
    const now = current.tables[name];
    if (!now) continue;
    const gone = Object.keys(t.columns).filter((c) => !now.columns[c]);
    if (gone.length) columns.set(name, new Set(gone));
    if (gone.length && Object.keys(now.columns).some((c) => !t.columns[c])) asks = true;
  }
  if (!asks) return undefined;
  return `${JSON.stringify(without(previous, tables, columns), null, 2)}\n`;
}

/**
 * Renames in an order where none lands on a name another has still to leave (a, b become b, c:
 * b goes to c before a goes to b), a cycle (a and b swapped) broken through a passing name that
 * no rename names and `taken` (the schema as it is) does not have. `scope` keeps apart the names
 * of different tables.
 */
export function inTurn<T extends { from: string; to: string }>(
  renames: T[],
  scope: (rename: T) => string = () => "",
  taken: (name: string, rename: T) => boolean = () => false,
): T[] {
  const pending = [...renames];
  const ordered: T[] = [];
  while (pending.length) {
    const free = pending.findIndex(
      (r) => !pending.some((o) => o !== r && scope(o) === scope(r) && o.from === r.to),
    );
    if (free >= 0) {
      ordered.push(...pending.splice(free, 1));
      continue;
    }
    const first = pending[0] as T;
    const named = new Set(
      renames.filter((r) => scope(r) === scope(first)).flatMap((r) => [r.from, r.to]),
    );
    let n = ordered.length;
    while (named.has(`${first.from}Passing${n}`) || taken(`${first.from}Passing${n}`, first)) n++;
    const passing = `${first.from}Passing${n}`;
    ordered.push({ ...first, to: passing });
    pending[0] = { ...first, from: passing };
  }
  return ordered;
}

/**
 * drizzle-kit gives a custom migration a copy of the previous schema snapshot. After a
 * rename, the snapshot must describe the renamed column, or the next `drizzle-kit
 * generate` would see a drop plus an add and ask whether it was a rename.
 */
export function renameInSnapshot(
  snapshotJson: string,
  model: string,
  from: string,
  to: string,
  reference = false,
): string {
  const snapshot = JSON.parse(snapshotJson) as Snapshot;
  const { table, column } = columnOf(model, from, reference);
  const renamed = columnOf(model, to, reference).column;
  const t = snapshot.tables[table];
  const col = t?.columns[column];
  if (!t || !col) throw new Error(`The schema snapshot has no column ${table}.${column}.`);
  t.columns = Object.fromEntries(
    Object.entries(t.columns).map(([key, value]) =>
      key === column ? [renamed, { ...value, name: renamed }] : [key, value],
    ),
  );
  for (const index of Object.values(t.indexes ?? {})) {
    index.columns = index.columns.map((c) => (c === column ? renamed : c));
  }
  return `${JSON.stringify(snapshot, null, 2)}\n`;
}

/**
 * A rename back onto a name a newer column has taken (an older version applied, the newer field
 * going and the older coming back under its name): the newer column is dropped first, with its
 * indexes, and the snapshot no longer has it. Undefined when the name is free. The SQL is for
 * the command line's custom migration; the tools have drizzle-kit write the drop from the
 * snapshot instead, since SQLite drops no column a reference or a key names.
 */
export function dropTakenColumn(
  snapshotJson: string,
  model: string,
  to: string,
  reference = false,
): { sql: string[]; snapshot: string } | undefined {
  const snapshot = JSON.parse(snapshotJson) as Snapshot;
  const { table, column } = columnOf(model, to, reference);
  const t = snapshot.tables[table];
  if (!t?.columns[column]) return undefined;
  const sql = Object.entries(t.indexes ?? {})
    .filter(([, index]) => index.columns.includes(column))
    .map(([name]) => `DROP INDEX IF EXISTS \`${name}\`;\n`);
  sql.push(`ALTER TABLE \`${table}\` DROP COLUMN \`${column}\`;\n`);
  without(snapshot, new Set(), new Map([[table, new Set([column])]]));
  return { sql, snapshot: `${JSON.stringify(snapshot, null, 2)}\n` };
}

/** The tables a model owns: its own, and the per-person ones the kit keeps beside it. */
const OWN_TABLES = ["", "_favorites", "_reads"];

type RenameSnapshot = {
  tables: Record<
    string,
    {
      name: string;
      columns: Record<string, { name: string }>;
      indexes?: Record<
        string,
        { name: string; columns: string[]; isUnique: boolean; where?: string }
      >;
      foreignKeys?: Record<
        string,
        {
          name: string;
          tableFrom: string;
          tableTo: string;
          columnsFrom: string[];
          columnsTo: string[];
          onDelete?: string;
          onUpdate?: string;
        }
      >;
      uniqueConstraints?: Record<string, { name: string; columns: string[] }>;
      compositePrimaryKeys?: Record<string, { name: string; columns: string[] }>;
      checkConstraints?: Record<string, { name: string; value: string }>;
    }
  >;
};

/** drizzle-kit's name for a foreign key, as the generated schema leaves it unnamed. */
const foreignKeyName = (tableFrom: string, from: string[], tableTo: string, to: string[]) =>
  `${tableFrom}_${from.join("_")}_${tableTo}_${to.join("_")}_fk`;

/** The tables of `model` the snapshot has, old name to new. */
function renamedTables(
  snapshot: RenameSnapshot,
  from: string,
  to: string,
): { from: string; to: string }[] {
  const old = columnOf(from, "id").table;
  const renamed = columnOf(to, "id").table;
  return OWN_TABLES.filter((suffix) => snapshot.tables[`${old}${suffix}`]).map((suffix) => ({
    from: `${old}${suffix}`,
    to: `${renamed}${suffix}`,
  }));
}

/**
 * A model renamed back onto a name a newer model has taken (an older version applied, the newer
 * model going and the older coming back under its name): the snapshot without the newer model's
 * tables, for drizzle-kit to drop first. Undefined when the name is free.
 */
export function dropTakenTables(
  snapshotJson: string,
  from: string,
  to: string,
): string | undefined {
  const snapshot = JSON.parse(snapshotJson) as Snapshot;
  if (!renamedTables(snapshot as unknown as RenameSnapshot, from, to).length) return undefined;
  // The newer model's own tables, the kit's beside it included: they all go with it.
  const own = columnOf(to, "id").table;
  const landing = OWN_TABLES.map((suffix) => `${own}${suffix}`).filter((t) => snapshot.tables[t]);
  if (!landing.length) return undefined;
  return `${JSON.stringify(without(snapshot, new Set(landing), new Map()), null, 2)}\n`;
}

/**
 * dropTakenTables as a custom migration's statements, for when drizzle-kit's API is not there to
 * write them: the newer model's tables dropped, the kit's beside it before its own (the migrator
 * runs with foreign keys off), and the snapshot without them. Undefined when the name is free.
 */
export function dropTakenTablesSql(
  snapshotJson: string,
  from: string,
  to: string,
): { sql: string[]; snapshot: string } | undefined {
  const snapshot = dropTakenTables(snapshotJson, from, to);
  if (!snapshot) return undefined;
  const kept = (JSON.parse(snapshot) as Snapshot).tables;
  const gone = Object.keys((JSON.parse(snapshotJson) as Snapshot).tables)
    .filter((t) => !kept[t])
    .sort((a, b) => b.length - a.length || (a < b ? -1 : 1));
  return { sql: gone.map((t) => `DROP TABLE \`${t}\`;`), snapshot };
}

/**
 * Whether the snapshot has a column for a model's field, or, without one, any table of the
 * model's (its own or one the kit keeps beside it), so a passing name never lands on one.
 */
export function inSnapshot(
  snapshotJson: string,
  model: string,
  field?: string,
  reference = false,
): boolean {
  const snapshot = JSON.parse(snapshotJson) as Snapshot;
  const { table, column } = columnOf(model, field ?? "id", reference);
  return field
    ? Boolean(snapshot.tables?.[table]?.columns[column])
    : OWN_TABLES.some((suffix) => snapshot.tables?.[`${table}${suffix}`]);
}

/** The columns the kit keeps on a model's table: they come and go with the model's settings. */
const KIT_COLUMNS = new Set([
  ...["id", "owner_id", "created_at", "updated_at", "pay_held_at"],
  ...["deleted_at", "deleted_by", "deleted_with", "window_from", "window_until"],
]);

/** A required column the database has no default for: a date and time's is the app's code's. */
const givesNothing = ({ required, default: value, type, formula }: FieldIR) =>
  required &&
  !formula &&
  (value === undefined || (type.kind === "scalar" && type.name === "datetime"));

/**
 * What the newest snapshot keeps for the spec's own models and fields that `models` has no place
 * for: a model or a field renamed or taken out in the file, where no operation said which it was.
 * And a new required field on a model that had a table, where the database has nothing to give the
 * records already there: its operation gives them the default, or asks. One line each, with the
 * operation. The kit's own tables and columns are named only where a section of the file that is
 * gone kept something in them (sectionsGone).
 */
export function unsaidChanges(snapshotJson: string, ir: SpecIR): string[] {
  const { models } = ir;
  const { tables = {} } = JSON.parse(snapshotJson) as {
    tables?: Record<string, { columns: Record<string, { autoincrement?: boolean }> }>;
  };
  const now = new Map(
    models.map((model) => [
      columnOf(model.name, "id").table,
      {
        model: model.name,
        fields: model.fields.map((field) => field.name),
        columns: new Map(
          model.fields.flatMap((field) => {
            // A formula's column is there too, though nothing is kept in it.
            const { kind } = field.type;
            if (kind === "relation" && field.type.many) return [];
            const { column } = columnOf(model.name, field.name, kind === "relation");
            return [[column, field] as const];
          }),
        ),
      },
    ]),
  );
  // A model's table counts its ids up and has both times; none of the kit's own has all three.
  const isModel = ({ columns: c }: (typeof tables)[string]) =>
    Boolean(c.id?.autoincrement && c.created_at && c.updated_at);
  const arrived = [...now].filter(([table]) => !tables[table]).map(([, { model }]) => model);
  const unsaid = Object.entries(tables).flatMap(([table, was]) => {
    if (!isModel(was)) return [];
    const is = now.get(table);
    if (!is)
      return [
        arrived.length
          ? `The table ${table} has no model any more, and ${arrived.join(", ")} ${arrived.length === 1 ? "is" : "are"} new. If it is a rename, use "smithable op renameModel <old> <new>".`
          : `The table ${table} has no model any more. To take a model out with its records, use "smithable op editSpec".`,
      ];
    const added = [...is.columns].filter(([c]) => !was.columns[c]).map(([, field]) => field);
    const fresh = added.map((field) => field.name);
    const gone = Object.keys(was.columns).filter(
      (column) => !KIT_COLUMNS.has(column) && !is.columns.has(column),
    );
    if (!gone.length)
      return added
        .filter(givesNothing)
        .map(
          ({ name }) =>
            `${is.model}.${name} is new and required, and records that are there already have no value for it. Take it out again and use "smithable op addField ${is.model} ${name} <type>", or make it optional (without "!").`,
        );
    return gone.map((column) => {
      // The field is there, kept in another way: a value, one reference and many each have their own.
      const same = is.fields.find((f) => [snake(f), `${snake(f)}_id`].includes(column));
      if (same)
        return `${is.model}.${same} is kept in another way than ${table}.${column}. To change its type, use "smithable op changeField ${is.model} ${same} <type>".`;
      return fresh.length
        ? `${table}.${column} has no field any more, and ${is.model}.${fresh.join(`, ${is.model}.`)} ${fresh.length === 1 ? "is" : "are"} new. If it is a rename, use "smithable op renameField ${is.model} <old> <new>"; to take the old one out, "smithable op removeField ${is.model} <old>".`
        : `${table}.${column} has no field any more. To take it out with its values, use "smithable op removeField ${is.model} <field>".`;
    });
  });
  // A model of the app's own may be named as a table of the kit's (Payment): it is no section's.
  const kits = Object.entries(tables).filter(([table, was]) => now.has(table) || !isModel(was));
  return [...unsaid, ...sectionsGone(Object.fromEntries(kits), ir)];
}

/**
 * The sections of smithable.yml the snapshot has the kit's columns or tables for, and the file no
 * longer: what is kept in them goes with them. Only what holds something of the app's people is
 * named, not the kit's queues and its log of what ran; and not what a companion file decides
 * (sign-in, the API, a conversation's look).
 */
function sectionsGone(
  tables: Record<string, { columns: Record<string, unknown> }>,
  ir: SpecIR,
): string[] {
  const gone = (what: string, holds: string, op: string) =>
    `${what} no longer in the file, and ${holds} would go with it. Use "smithable op ${op}".`;
  const own = new Set(ir.models.map((m) => columnOf(m.name, "id").table));
  const kept = (table: string) => Boolean(tables[table]) && !own.has(table);
  const ofModels = ir.models.flatMap((model) => {
    const { table } = columnOf(model.name, "id");
    // A field of the app's own may have the name of a column the kit has no use for here.
    const fields = new Set(model.fields.flatMap((f) => [snake(f.name), `${snake(f.name)}_id`]));
    const has = (column: string) => Boolean(tables[table]?.columns[column]) && !fields.has(column);
    const paid = ir.payments.some((p) => p.on === model.name);
    const saved = ir.pages.some(
      (p) => p.pattern.kind === "crud" && p.pattern.model === model.name && p.favorites,
    );
    return [
      has("deleted_at") && !model.trash
        ? gone(`${model.name}'s trash is`, "what is in it", `setTrash ${model.name} false`)
        : "",
      has("window_from") && !model.window
        ? gone(
            `${model.name}'s times to appear and to go are`,
            "the times set",
            `setWindow ${model.name} false`,
          )
        : "",
      has("owner_id") && !creatorOwned(model)
        ? gone(
            `Whoever created it as the owner of ${model.name} is`,
            "who that was",
            `setOwner ${model.name} ${model.ownedBy}`,
          )
        : "",
      has("pay_held_at") && !model.heldByPayment
        ? gone(
            `Paying for ${model.name} as it is made is`,
            "which ones wait for their payment",
            paid ? "setPayment <name> --when <condition>" : "removePayment <name>",
          )
        : "",
      kept(`${table}_favorites`) && !saved
        ? gone(
            `Saving ${plural(model.name).toLowerCase()} is`,
            "what each person saved",
            "setFavorites <page> off",
          )
        : "",
    ];
  });
  const mails = ir.outgoing.some((o) => o.to === "mail" && "model" in o.when);
  const channel = (name: "push" | "sms") => ir.outgoing.some((o) => channelsOf(o)?.includes(name));
  return [
    ...ofModels,
    kept("file_reviews") && !ir.models.some((m) => m.review)
      ? gone("The review of files is", "what was decided", "setReview <model> none")
      : "",
    kept("record_links") && !mails
      ? gone("The mails with links are", "the links sent", "removeOutgoing <name>")
      : "",
    kept("push_subscriptions") && !channel("push")
      ? gone(
          "The entries that tell people in their browser are",
          "who turned them on",
          "removeOutgoing <name>",
        )
      : "",
    kept("user_phones") && !channel("sms")
      ? gone(
          "The entries that send text messages are",
          "people's confirmed numbers",
          "removeOutgoing <name>",
        )
      : "",
    kept("mail_threads") && !ir.incoming.some((i) => i.reply)
      ? gone(
          "What a reply by mail becomes is",
          "which record each mail belongs to",
          "setIncomingReply <name> --none",
        )
      : "",
    kept("sequences") && !ir.models.some((m) => m.fields.some((f) => f.sequence))
      ? gone(
          "The number counting up is",
          "how far it has come",
          "setFieldRules <model> <field> --sequence false",
        )
      : "",
  ].filter(Boolean);
}

/** A partial index's condition names its table in quotes: "customers"."deleted_at" is null. */
const inWhere = (where: string, from: string, to: string) =>
  where.replaceAll(`"${from}".`, `"${to}".`);

/**
 * The statements of a custom migration that renames a model's tables (one each, since the
 * migrator runs them one at a time), keeping their rows: the table and
 * the kit's tables beside it, each index under its new name (SQLite cannot rename an index, and
 * the generated schema names them after the table), and the kit's rows and marks about the model.
 * Those left by an earlier kind of the new name are not this one's: they get a name no kind can have.
 * Foreign keys in other tables follow a renamed table by themselves in SQLite.
 */
export function renameModelSql(snapshotJson: string, from: string, to: string): string[] {
  const snapshot = JSON.parse(snapshotJson) as RenameSnapshot;
  const lines: string[] = [];
  for (const table of renamedTables(snapshot, from, to)) {
    lines.push(`ALTER TABLE \`${table.from}\` RENAME TO \`${table.to}\`;`);
    for (const index of Object.values(snapshot.tables[table.from]?.indexes ?? {})) {
      const name = index.name.startsWith(`${table.from}_`)
        ? `${table.to}_${index.name.slice(table.from.length + 1)}`
        : index.name;
      lines.push(`DROP INDEX IF EXISTS \`${index.name}\`;`);
      lines.push(
        `CREATE ${index.isUnique ? "UNIQUE " : ""}INDEX \`${name}\` ON \`${table.to}\` (${index.columns.map((c) => `\`${c}\``).join(",")})${index.where ? ` WHERE ${inWhere(index.where, table.from, table.to)}` : ""};`,
      );
    }
  }
  // The tables have their new names by then.
  const renamed = renameModelInSnapshot(snapshotJson, from, to);
  return [
    ...lines,
    ...carried([
      ...carryModelSql(renamed, to, `${to} (removed)`),
      ...carryModelSql(renamed, from, to),
    ]),
  ];
}

/**
 * The schema snapshot after a model's rename, as drizzle-kit would describe the new schema: the
 * renamed tables under their new names, their indexes and constraints renamed with them, and
 * every foreign key that points at them following. Then the next `drizzle-kit generate` sees no
 * difference, instead of a dropped table and a new one.
 */
export function renameModelInSnapshot(snapshotJson: string, from: string, to: string): string {
  const snapshot = JSON.parse(snapshotJson) as RenameSnapshot;
  const renames = new Map(renamedTables(snapshot, from, to).map((t) => [t.from, t.to]));
  const tableName = (name: string) => renames.get(name) ?? name;
  const prefixed = (name: string, oldTable: string) =>
    name.startsWith(`${oldTable}_`)
      ? `${tableName(oldTable)}_${name.slice(oldTable.length + 1)}`
      : name;
  const renameKeys = <T extends { name: string }>(
    entries: Record<string, T> | undefined,
    oldTable: string,
    patch: (entry: T) => T = (e) => e,
  ): Record<string, T> | undefined =>
    entries &&
    Object.fromEntries(
      Object.entries(entries).map(([key, entry]) => {
        const name = prefixed(entry.name, oldTable);
        return [key === entry.name ? name : key, patch({ ...entry, name })];
      }),
    );
  snapshot.tables = Object.fromEntries(
    Object.entries(snapshot.tables).map(([key, table]) => {
      const name = tableName(table.name);
      const own = renames.has(table.name) ? table.name : undefined;
      const foreignKeys =
        table.foreignKeys &&
        Object.fromEntries(
          Object.entries(table.foreignKeys).map(([fkKey, fk]) => {
            const moved = {
              ...fk,
              tableFrom: tableName(fk.tableFrom),
              tableTo: tableName(fk.tableTo),
            };
            const conventional =
              fk.name === foreignKeyName(fk.tableFrom, fk.columnsFrom, fk.tableTo, fk.columnsTo);
            const fkName = conventional
              ? foreignKeyName(moved.tableFrom, fk.columnsFrom, moved.tableTo, fk.columnsTo)
              : fk.name;
            return [fkKey === fk.name ? fkName : fkKey, { ...moved, name: fkName }];
          }),
        );
      const renamed = {
        ...table,
        name,
        ...(foreignKeys ? { foreignKeys } : {}),
        ...(own
          ? {
              indexes: renameKeys(table.indexes, own, (index) =>
                index.where ? { ...index, where: inWhere(index.where, own, name) } : index,
              ),
              uniqueConstraints: renameKeys(table.uniqueConstraints, own),
              compositePrimaryKeys: renameKeys(table.compositePrimaryKeys, own),
              checkConstraints: renameKeys(table.checkConstraints, own),
            }
          : {}),
      };
      // Keys drizzle-kit writes as empty objects stay so, not undefined.
      for (const k of [
        "indexes",
        "uniqueConstraints",
        "compositePrimaryKeys",
        "checkConstraints",
      ] as const)
        if (k in table && renamed[k] === undefined) delete renamed[k];
      return [key === table.name ? name : key, renamed];
    }),
  );
  return `${JSON.stringify(snapshot, null, 2)}\n`;
}
