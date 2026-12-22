// Smithable app kit: which records your own code asks for, by field names and in the values the
// records hold (docs/design/custom-code-surface.md §3): `{ status: "open", startsAt: { over: now() } }`.
import {
  and,
  asc,
  type Column,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  type SQL,
} from "drizzle-orm";
import { BadInput } from "./refusal";

/** A record's values as your own code gives them: what may be empty may be left out, so a field added later breaks nothing. */
export type Given<V> = { [K in keyof V as null extends V[K] ? K : never]?: V[K] } & {
  [K in keyof V as null extends V[K] ? never : K]: V[K];
};

/** A value the field has, or any of several. */
export type Is<T> = T | readonly T[];

/** The same, or a range: `from` and `to` are in it, `over` and `under` are not. */
export type Within<T> = Is<T> | { from?: T; to?: T; over?: T; under?: T };

const BOUNDS = { from: gte, to: lte, over: gt, under: lt };

/** The condition `where` asks for, among `columns`; `mine` is the caller's own records. */
export function conditionOf(
  columns: Record<string, Column>,
  where: object = {},
  mine?: SQL,
): SQL | undefined {
  const parts: SQL[] = [];
  for (const [name, value] of Object.entries(where)) {
    // Refused, never left out: without it the answer would hold more than was asked for.
    if (value === undefined) throw new BadInput(`"${name}" is given no value to look for.`);
    if (name === "mine" && mine && value === true) {
      parts.push(mine);
      continue;
    }
    const column = Object.hasOwn(columns, name) ? columns[name] : undefined;
    if (!column)
      throw new BadInput(
        `There is no field "${name}" to look by. Fields: ${Object.keys(columns).join(", ")}.`,
      );
    const known = (v: unknown) => {
      if (column.enumValues && !column.enumValues.includes(v as string))
        throw new BadInput(`"${name}" is one of ${column.enumValues.join(", ")}; not "${v}".`);
      return v;
    };
    if (value === null) parts.push(isNull(column));
    else if (Array.isArray(value)) parts.push(inArray(column, value.map(known)));
    else if (typeof value !== "object" || value instanceof Date)
      parts.push(eq(column, known(value)));
    else {
      const limits = Object.entries(value);
      if (!limits.length)
        throw new BadInput(`"${name}" takes a range of from, to, over and under; none is given.`);
      for (const [bound, limit] of limits) {
        if (!Object.hasOwn(BOUNDS, bound) || limit === undefined || limit === null)
          throw new BadInput(`"${name}" takes a range of from, to, over and under, with values.`);
        parts.push(BOUNDS[bound as keyof typeof BOUNDS](column, limit));
      }
    }
  }
  return and(...parts);
}

/** At most this many records: a whole number, or undefined for all of them. */
export function limitOf(limit: number | undefined): number | undefined {
  if (limit !== undefined && !(Number.isSafeInteger(limit) && limit >= 0))
    throw new BadInput(`"limit" is a whole number, not ${limit}.`);
  return limit;
}

/** "field" from low to high, "-field" from high to low, among the columns that can be sorted. */
export function sortOf(columns: Record<string, Column>, sort: string | undefined): SQL | undefined {
  if (!sort) return undefined;
  const name = sort.replace(/^-/, "");
  const column = Object.hasOwn(columns, name) ? columns[name] : undefined;
  if (!column)
    throw new BadInput(
      `There is no field "${name}" to sort by. Fields: ${Object.keys(columns).join(", ")}.`,
    );
  return sort.startsWith("-") ? desc(column) : asc(column);
}
