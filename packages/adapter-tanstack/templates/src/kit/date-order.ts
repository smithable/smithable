import { asc, type Column, desc, type SQL, sql } from "drizzle-orm";

/** Treat an older empty string as a missing date, while keeping the column's type for ordering. */
export const dateValue = (column: Column) =>
  column.dataType === "string"
    ? sql`case when cast(${column} as text) <> '' then ${column} end`
    : column;

/** Dates without a value sort after all dated records in both directions. */
export function dateOrder(column: Column, descending: boolean, blanksFirst = false): SQL {
  const order = descending ? desc(dateValue(column)) : asc(dateValue(column));
  return blanksFirst ? sql`${order} nulls first` : sql`${order} nulls last`;
}
