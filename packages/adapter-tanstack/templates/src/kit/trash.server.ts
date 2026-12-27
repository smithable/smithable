// Smithable app kit: what the database will not let go of the trash (docs/design/trash.md). A
// record that others still point to, by a reference that neither is emptied nor goes with it, stays
// in the trash past its thirty days; the rest go without it, and the trash names what points to it.
import { sql } from "drizzle-orm";
import { db } from "#/db";
import { Conflict } from "./access";
import { log } from "./log.server";
import { w } from "./words";

/** A kind of record: its table, and what one and several are called. */
export interface Kind {
  table: string;
  label: string;
  pluralLabel: string;
}

/** A record (`by` names its kind, or its table when it is none of the app's) that keeps another in the trash. */
export interface Holding {
  by: string;
  record: number;
  model: string;
  id: number;
}

/**
 * What the database keeps the records of `models` in the trash for, read from its own references.
 * One that is required, from a record that is in the trash as well, holds nothing: that record
 * goes first.
 */
export function databaseHolds(kinds: Record<string, Kind>, models: string[]): Holding[] {
  const kindOf = (table: string) =>
    Object.keys(kinds).find((name) => kinds[name]?.table === table) ?? table;
  return models.flatMap((model) => {
    const table = kinds[model]?.table ?? model;
    const references = db.all<{ from: string; column: string; goes: number }>(
      sql`select m.name as "from", f."from" as "column", f.on_delete = 'RESTRICT' and exists (select 1 from pragma_table_info(m.name) where name = 'deleted_at') as goes from sqlite_master m, pragma_foreign_key_list(m.name) f where m.type = 'table' and f."table" = ${table} and f.on_delete in ('NO ACTION', 'RESTRICT')`,
    );
    return references.flatMap(({ from, column, goes }) =>
      db
        .all<{ record: number; id: number }>(
          sql`select rowid as record, ${sql.identifier(column)} as id from ${sql.identifier(from)} where ${sql.identifier(column)} in (select id from ${sql.identifier(table)} where deleted_at is not null)${goes ? sql` and deleted_at is null` : sql``}`,
        )
        .map((row) => ({ ...row, by: kindOf(from), model })),
    );
  });
}

/** "2 invoices and 1 bill": the records that hold one, counted by kind. */
export function holders(kinds: Record<string, Kind>, its: Pick<Holding, "by" | "record">[]) {
  return w.listed(
    [...new Set(its.map((x) => x.by))].map((by) => {
      const count = new Set(its.filter((x) => x.by === by).map((x) => x.record)).size;
      return w.nOf(count, kinds[by]?.label ?? by, kinds[by]?.pluralLabel ?? by);
    }),
  );
}

/**
 * Removes these for good with `erase`, without those the database refuses, which stay: how many
 * went. Refused when none can go. A refused lot is tried again as two halves, so a few that are
 * held among many are soon found.
 */
export function eraseFree(model: string, ids: number[], erase: (ids: number[]) => number): number {
  try {
    return erase(ids);
  } catch (error) {
    if (!(error instanceof Conflict) || error.message !== "in-use") throw error;
    if (ids.length < 2) {
      log.warn("A record stays in the trash: others still point to it", { model, id: ids[0] });
      throw error;
    }
    const half = Math.ceil(ids.length / 2);
    let gone = 0;
    for (const lot of [ids.slice(0, half), ids.slice(half)])
      try {
        gone += eraseFree(model, lot, erase);
      } catch (refused) {
        if (!(refused instanceof Conflict)) throw refused;
      }
    if (!gone) throw error;
    return gone;
  }
}
