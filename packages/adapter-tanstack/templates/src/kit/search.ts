// Smithable app kit: the condition for records matching a search box's text.
import { type Column, getTableName, or, type SQL, sql, type Table } from "drizzle-orm";

/** The text is in the column, whatever the case of any letter: fold() is the app's own (src/db/index.ts). */
const has = (column: Column | SQL, text: string) => sql`instr(fold(${column}), fold(${text})) > 0`;

/** Records where any of the columns contains the text, ignoring case. */
export function contains(columns: Column[], text: string): SQL | undefined {
  return or(...columns.map((column) => has(column, text)));
}

/**
 * Records whose reference points at a related record containing the text, e.g. orders whose
 * customer's name matches. The subquery names its table and columns itself: a list's query
 * would otherwise read them as columns of its own table.
 */
export function relatedContains(
  reference: Column,
  table: Table,
  columns: Column[],
  text: string,
): SQL {
  const name = sql.identifier(getTableName(table));
  const matches = or(...columns.map((c) => has(sql`${name}.${sql.identifier(c.name)}`, text)));
  return sql`${reference} in (select ${name}."id" from ${name} where ${matches})`;
}
