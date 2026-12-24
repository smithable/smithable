import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { ColumnFill } from "@smithable/adapter-tanstack";
import { asProject } from "./as-project.js";

/**
 * The required columns that a published app's database lets records be without: an undo brought
 * them back where no value means empty (undo-forward.ts), so drizzle-kit's `snapshot` says more
 * than the migrations do. Found by running the migrations, and `more` SQL after them, on an empty
 * database. A table rebuilt later keeps them so (fillColumns), or its copy would stop at those records.
 */
export function looseColumnsHere(
  dir: string,
  tags: string[],
  snapshot: string,
  more: string[] = [],
): ColumnFill[] {
  const { tables } = JSON.parse(snapshot) as {
    tables: Record<
      string,
      { columns: Record<string, { notNull?: boolean; primaryKey?: boolean }> }
    >;
  };
  const db = new DatabaseSync(":memory:", { enableForeignKeyConstraints: false });
  try {
    for (const tag of tags) db.exec(readFileSync(join(dir, "drizzle", `${tag}.sql`), "utf8"));
    for (const sql of more) db.exec(sql);
    return Object.entries(tables).flatMap(([table, { columns }]) => {
      const loose = db
        .prepare('SELECT name FROM pragma_table_info(?) WHERE "notnull" = 0 AND pk = 0')
        .all(table) as { name: string }[];
      return loose
        .filter(({ name }) => columns[name]?.notNull && !columns[name]?.primaryKey)
        .map(({ name }) => ({ table, column: name }));
    });
  } finally {
    db.close();
  }
}
export const looseColumns = asProject("looseColumns", looseColumnsHere);
