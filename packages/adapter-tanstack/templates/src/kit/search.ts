// Smithable app kit: the condition for records matching a search box's text.
import { type Column, getTableName, or, type SQL, sql, type Table } from "drizzle-orm";

/** The text is in the column, whatever the case of any letter: fold() is the app's own (src/db/index.ts). */
export const has = (column: Column | SQL, text: string) =>
  sql`instr(fold(${column}), fold(${text})) > 0`;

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

/** A form asks for one saved choice initially, then a short list as the person types.
 * Check closed lists and computed names before stopping, even across a batch boundary. */
export async function formChoices<T extends { value: number; label: string; detail?: string }>(
  query: { id?: number | null; text?: string } | undefined,
  many: () => boolean,
  load: (page?: { id?: number; text: string; offset: number }) => Promise<T[]> | T[],
  open: (rows: T[]) => T[],
  computed: boolean,
) {
  const id = query?.id ?? undefined;
  if (query?.text === undefined && !many()) return { rows: open(await load()), search: false, id };
  const rows: T[] = [];
  if (id || query?.text !== undefined) {
    const text = query?.text ?? "";
    for (let offset = 0; ; offset += 200) {
      const batch = await load({ id, text, offset });
      for (const choice of open(batch)) {
        if (
          computed &&
          !id &&
          !`${choice.label} ${choice.detail ?? ""}`.toLowerCase().includes(text.toLowerCase())
        )
          continue;
        rows.push(choice);
        if (rows.length === 20) break;
      }
      if (id || rows.length === 20 || batch.length < 200) break;
    }
  }
  return { rows, search: true, id };
}
