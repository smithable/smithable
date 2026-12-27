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

/**
 * A record that keeps another in the trash: `by` names its kind, or its table when it is none of
 * the app's; `record` is its number, or its key where the table numbers no rows.
 */
export interface Holding {
  by: string;
  record: number | string;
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
    // One of several columns together is left out: the emptying finds what it holds (eraseFree).
    const references = db.all<{
      from: string;
      column: string;
      to: string;
      goes: number;
      bare: number;
    }>(
      sql`select m.name as "from", f."from" as "column", coalesce(f."to", 'id') as "to", f.on_delete = 'RESTRICT' and exists (select 1 from pragma_table_info(m.name) where name = 'deleted_at') as goes, exists (select 1 from pragma_table_list where name = m.name and wr) as bare from sqlite_master m, pragma_foreign_key_list(m.name) f where m.type = 'table' and f."table" = ${table} collate nocase and f.on_delete in ('NO ACTION', 'RESTRICT') and (select count(*) from pragma_foreign_key_list(m.name) where id = f.id) = 1`,
    );
    return references.flatMap(({ from, column, to, goes, bare }) => {
      // A table made without row numbers goes by its key.
      const key = bare
        ? sql`json_array(${sql.join(
            db
              .all<{ name: string }>(
                sql`select name from pragma_table_info(${from}) where pk > 0 order by pk`,
              )
              .map(({ name }) => sql`r.${sql.identifier(name)}`),
            sql`, `,
          )})`
        : sql`r.rowid`;
      return db
        .all<{ record: number | string; id: number }>(
          sql`select ${key} as record, t.id as id from ${sql.identifier(from)} r join ${sql.identifier(table)} t on r.${sql.identifier(column)} = t.${sql.identifier(to)} where t.deleted_at is not null${goes ? sql` and r.deleted_at is null` : sql``}`,
        )
        .map((row) => ({ ...row, by: kindOf(from), model }));
    });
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

/** Finds what holds any of these records ("Customer:12"), but for what is itself among `gone`. */
export function holdersOf(holding: Holding[]): (its: Set<string>, gone?: Set<string>) => Holding[] {
  const by = new Map<string, Holding[]>();
  for (const x of holding) {
    const held = by.get(`${x.model}:${x.id}`);
    if (held) held.push(x);
    else by.set(`${x.model}:${x.id}`, [x]);
  }
  return (its, gone = its) =>
    [...its]
      .flatMap((record) => by.get(record) ?? [])
      .filter((x) => !gone.has(`${x.by}:${x.record}`));
}

/** Of these, the ones nothing holds, nor what goes with them, once they all go. */
export function freeOf(
  ids: number[],
  holding: Holding[],
  goesWith: (id: number) => Set<string>,
): number[] {
  if (!holding.length) return ids;
  const holds = holdersOf(holding);
  const goes = new Map(ids.map((id) => [id, goesWith(id)]));
  const its = (id: number) => goes.get(id) ?? new Set<string>();
  for (let left = ids; ; ) {
    const gone = new Set(left.flatMap((id) => [...its(id)]));
    const free = left.filter((id) => !holds(its(id), gone).length);
    if (free.length === left.length) return free;
    // One that stays may hold others.
    left = free;
  }
}

/**
 * Removes these for good with `erase`, without those the database refuses, which stay: how many
 * went. Refused when none can go. What is known to be held is left out before (freeOf); this finds
 * what that did not see: a refused lot is tried again as two halves. Each is a transaction of its
 * own, so any other error ends it with the lots before it gone for good.
 */
export function eraseFree(model: string, ids: number[], erase: (ids: number[]) => number): number {
  if (!ids.length) return 0;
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
