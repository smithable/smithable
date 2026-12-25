// A kind of record that loses its trash (docs/design/trash.md §2): what is in it goes for good, by
// the migration that takes its columns, here and in a published app. Read from the schema's
// snapshots, so every way to turn it off is the same: the operation, an edit, an earlier version.

import { type SpecIR, storageOf } from "@smithable/core";
import { columnOf } from "./migrations.js";

interface Table {
  columns: Record<string, { notNull?: boolean }>;
  indexes?: Record<string, { where?: string; isUnique?: boolean; columns?: string[] }>;
  uniqueConstraints?: Record<string, { columns: string[] }>;
  foreignKeys?: Record<
    string,
    { tableTo: string; columnsFrom: string[]; columnsTo: string[]; onDelete?: string }
  >;
}
interface Schema {
  tables: Record<string, Table>;
}

/** A column that names a record of another table, and what that record's end does to it. */
interface Link {
  from: string;
  column: string;
  to: string;
  end?: string;
}

/** The kinds of record as the change leaves them, each with its required columns. */
export const trashKinds = (ir: SpecIR): Record<string, string[]> =>
  Object.fromEntries(
    ir.models.map((m) => [
      m.name,
      m.fields
        .filter((f) => f.required && storageOf(f) !== "none")
        .map((f) => columnOf(m.name, f.name, storageOf(f) === "reference").column),
    ]),
  );

/** The index over the live records alone, which every kind with a trash has and no other. */
const hasTrash = (table?: Table) =>
  Object.values(table?.indexes ?? {}).some((i) => /"deleted_at" is null/.test(i.where ?? "")) &&
  table?.columns.deleted_at !== undefined;

const linksIn = (schema: Schema): Link[] =>
  Object.entries(schema.tables).flatMap(([from, table]) =>
    Object.values(table.foreignKeys ?? {}).map((key) => ({
      from,
      column: key.columnsFrom[0] ?? "",
      to: key.tableTo,
      end: key.onDelete,
    })),
  );

/** The tables that have a trash in the first schema and none in the second. */
function losesTrash(beforeJson: string, after: { tables: unknown }): string[] {
  const before = JSON.parse(beforeJson) as Schema;
  const now = after.tables as Schema["tables"];
  // A snapshot may name no tables, as goneFirst has it.
  return Object.keys(before.tables ?? {}).filter(
    (name) => hasTrash(before.tables[name]) && now[name] && !hasTrash(now[name]),
  );
}

/**
 * What goes when these tables lose their trash, and what cannot: the start of a query, with
 * `held` (a record in the trash that a live one requires, by itself or through others in the
 * trash) and `gone` (the rest, and what is in another kind's trash and requires one of those, as
 * emptying the trash takes them), each a table's name `t` and an `id`.
 */
export function trashQuery(beforeJson: string, tables: string[]): string {
  const schema = JSON.parse(beforeJson) as Schema;
  const required = linksIn(schema).filter((l) => l.end !== "set null" && l.end !== "cascade");
  const trash = (name: string) => hasTrash(schema.tables[name]);
  // The kinds whose trash may lose something: those that require one of these, and so on.
  const reached = new Set(tables);
  for (const name of reached)
    for (const l of required) if (l.to === name && trash(l.from)) reached.add(l.from);
  const links = required.filter((l) => reached.has(l.to));
  const live = links.map(
    (l) =>
      `SELECT '${l.to}', \`${l.column}\` FROM \`${l.from}\` WHERE ${trash(l.from) ? "`deleted_at` IS NULL AND " : ""}\`${l.column}\` IN (SELECT \`id\` FROM \`${l.to}\` WHERE \`deleted_at\` IS NOT NULL)`,
  );
  const inTrash = links.filter((l) => trash(l.from));
  const needs = inTrash.map(
    (l) =>
      `SELECT '${l.to}', r.\`${l.column}\` FROM \`held\` JOIN \`${l.from}\` r ON \`held\`.\`t\` = '${l.from}' AND r.\`id\` = \`held\`.\`id\` WHERE r.\`${l.column}\` IN (SELECT \`id\` FROM \`${l.to}\` WHERE \`deleted_at\` IS NOT NULL)`,
  );
  const start = tables.map(
    (name) =>
      `SELECT '${name}', \`id\` FROM \`${name}\` WHERE \`deleted_at\` IS NOT NULL AND \`id\` NOT IN (SELECT \`id\` FROM \`held\` WHERE \`t\` = '${name}')`,
  );
  const follow = inTrash.map(
    (l) =>
      `SELECT '${l.from}', r.\`id\` FROM \`gone\` JOIN \`${l.from}\` r ON \`gone\`.\`t\` = '${l.to}' AND r.\`${l.column}\` = \`gone\`.\`id\``,
  );
  const held = live.length ? [...live, ...needs] : ["SELECT '', 0 WHERE 0"];
  return `WITH RECURSIVE \`held\`(\`t\`, \`id\`) AS (${held.join(" UNION ")}), \`gone\`(\`t\`, \`id\`) AS (${[...start, ...follow].join(" UNION ")})`;
}

/**
 * A record kept from a trash that goes (`held`) is live from then on, and a unique value that held
 * among the live ones alone holds for it too. Where another has the value, an optional one is
 * emptied on the kept record; a required one stops the migration, with nothing changed, and says
 * which records: nothing a person wrote is rewritten here.
 */
function clashSql(
  name: string,
  kind: string,
  was: Table,
  now: Table,
  required: string[],
): string[] {
  const sets = [
    ...Object.values(now.uniqueConstraints ?? {}).map((u) => u.columns),
    ...Object.values(now.indexes ?? {}).flatMap((i) =>
      i.isUnique && i.columns ? [i.columns] : [],
    ),
  ];
  return sets.flatMap((columns) => {
    if (!columns.every((c) => was.columns[c])) return [];
    // Never whose record it is.
    const free = columns.find(
      (c) => c !== "owner_id" && !was.columns[c]?.notNull && !required.includes(c),
    );
    const same = columns.map((c) => `o.\`${c}\` = k.\`${c}\``).join(" AND ");
    const clash = `\`${name}\` k JOIN \`${name}\` o ON ${same} AND (o.\`deleted_at\` IS NULL OR o.\`id\` < k.\`id\`) WHERE k.\`deleted_at\` IS NOT NULL AND o.\`id\` <> k.\`id\``;
    if (free)
      return [
        `UPDATE \`${name}\` SET \`${free}\` = NULL WHERE \`id\` IN (SELECT k.\`id\` FROM ${clash});`,
      ];
    const says = `'${kind} #' || k.\`id\` || ' in the trash is required by another record and has the same ${columns.join(" and ")} as ${kind} #' || o.\`id\` || '. In the app as it is now, change ${kind} #' || o.\`id\` || ' or what requires ${kind} #' || k.\`id\` || ', then publish again.'`;
    return [
      "CREATE TABLE `__stop` (`says` text);",
      "CREATE TRIGGER `__stops` BEFORE INSERT ON `__stop` BEGIN SELECT RAISE(ABORT, NEW.`says`); END;",
      `INSERT INTO \`__stop\` SELECT ${says} FROM ${clash} LIMIT 1;`,
      "DROP TABLE `__stop`;",
    ];
  });
}

/**
 * The statements that remove for good what is in the trash of these tables, as the app's own
 * emptying does (data.ts `eraseIn`), for a migration, where references are off: what points to it
 * is cleared or goes, by its reference's own rule, and so do the copies and links sent of it, and
 * the activity log has its line. The files go with the app's sweep of those
 * no record has (receipts.server.ts). A record a live one requires is kept, and the log says how many.
 */
export function emptyTrashSql(
  beforeJson: string,
  after: { tables: unknown },
  kinds: Record<string, string[]>,
): string[] {
  const tables = losesTrash(beforeJson, after);
  if (!tables.length) return [];
  const now = after.tables as Schema["tables"];
  const kindOf = (name: string) => Object.keys(kinds).find((k) => columnOf(k, "id").table === name);
  const schema = JSON.parse(beforeJson) as Schema;
  const query = trashQuery(beforeJson, tables);
  const links = linksIn(schema);
  const reached = Object.keys(schema.tables).filter(
    (name) => hasTrash(schema.tables[name]) && query.includes(`SELECT '${name}'`),
  );
  const kit = (name: string) =>
    schema.tables[name]?.columns.record_id && !schema.tables[name]?.columns.updated_at;
  const statements = [`CREATE TABLE \`__trash\` AS ${query} SELECT \`t\`, \`id\` FROM \`gone\`;`];
  for (const name of reached) {
    const these = `(SELECT \`id\` FROM \`__trash\` WHERE \`t\` = '${name}')`;
    for (const l of links.filter((x) => x.to === name))
      if (l.end === "set null")
        statements.push(
          `UPDATE \`${l.from}\` SET \`${l.column}\` = NULL WHERE \`${l.column}\` IN ${these};`,
        );
      else if (l.end === "cascade")
        statements.push(`DELETE FROM \`${l.from}\` WHERE \`${l.column}\` IN ${these};`);
    const model = kindOf(name);
    if (!model) continue;
    const its = `\`model\` = '${model}' AND \`record_id\` IN ${these}`;
    if (kit("record_links") && kit("sent_documents"))
      statements.push(
        `DELETE FROM \`record_links\` WHERE \`document_id\` IN (SELECT \`id\` FROM \`sent_documents\` WHERE ${its}) OR (\`kind\` = 'pay' AND ${its});`,
        `DELETE FROM \`sent_documents\` WHERE ${its};`,
      );
    if (kit("audit_log"))
      statements.push(
        `INSERT INTO \`audit_log\` (\`at\`, \`who\`, \`action\`, \`model\`, \`record_id\`, \`title\`) SELECT unixepoch() * 1000, 'the app', 'removed', '${model}', \`id\`, (SELECT \`title\` FROM \`audit_log\` WHERE \`model\` = '${model}' AND \`record_id\` = \`__trash\`.\`id\` AND \`action\` = 'trashed' ORDER BY \`audit_log\`.\`id\` DESC LIMIT 1) FROM \`__trash\` WHERE \`t\` = '${name}';`,
      );
  }
  for (const name of reached)
    statements.push(
      `DELETE FROM \`${name}\` WHERE \`id\` IN (SELECT \`id\` FROM \`__trash\` WHERE \`t\` = '${name}');`,
    );
  // What is left in these trashes is what live records require.
  for (const name of tables) {
    const kind = kindOf(name);
    const [was, is] = [schema.tables[name], now[name]];
    if (kind && kit("audit_log"))
      statements.push(
        `INSERT INTO \`audit_log\` (\`at\`, \`who\`, \`action\`, \`model\`, \`details\`) SELECT unixepoch() * 1000, 'the app', 'kept from the trash', '${kind}', json_object('records', count(*), 'why', 'other records require them') FROM \`${name}\` WHERE \`deleted_at\` IS NOT NULL HAVING count(*) > 0;`,
      );
    if (was && is)
      statements.push(...clashSql(name, kind ?? name, was, is, kinds[kind ?? ""] ?? []));
  }
  return [...statements, "DROP TABLE `__trash`;"].map((s) => `${s}\n`);
}
