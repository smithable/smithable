// For the tests: a small stand-in for the part of drizzle-orm that the app kit's conditions use, so
// that a kit file is run as it is and its condition asked of a real SQLite table. The engine itself
// does not depend on drizzle-orm; a generated app does. Used as
// `vi.mock("drizzle-orm", () => import("./test-drizzle.js"))`.
import type { DatabaseSync, SQLInputValue } from "node:sqlite";

/** A piece of SQL and the values for its question marks. */
export class SQL {
  constructor(
    readonly text: string,
    readonly args: SQLInputValue[] = [],
  ) {}
}

export class Column {
  constructor(
    readonly table: string,
    readonly name: string,
    readonly enumValues?: readonly string[],
    /** A required field's column is never empty. */
    readonly notNull = false,
  ) {}
}

export class Table {
  constructor(readonly name: string) {}
}

export const getTableName = (table: Table) => table.name;

const quoted = (name: string) => `"${name}"`;

/** A value as the generated tables store it: a moment in milliseconds, yes and no as 1 and 0. */
function stored(value: unknown): SQLInputValue {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "boolean") return Number(value);
  return value as SQLInputValue;
}

function piece(value: unknown): SQL {
  if (value instanceof SQL) return value;
  if (value instanceof Column) return new SQL(`${quoted(value.table)}.${quoted(value.name)}`);
  if (value instanceof Table) return new SQL(quoted(value.name));
  if (value === undefined) return new SQL("");
  return new SQL("?", [stored(value)]);
}

export const sql = Object.assign(
  (strings: TemplateStringsArray, ...values: unknown[]): SQL => {
    const pieces = values.map(piece);
    return new SQL(
      strings.map((text, i) => text + (pieces[i]?.text ?? "")).join(""),
      pieces.flatMap((p) => p.args),
    );
  },
  {
    identifier: (name: string) => new SQL(quoted(name)),
    join: (parts: SQL[], between: SQL) =>
      new SQL(
        parts.map((p) => p.text).join(between.text),
        parts.flatMap((p) => p.args),
      ),
  },
);

const compare = (operator: string) => (column: Column, value: unknown) => {
  const [left, right] = [piece(column), piece(value)];
  return new SQL(`${left.text} ${operator} ${right.text}`, [...left.args, ...right.args]);
};
export const eq = compare("=");
export const gt = compare(">");
export const gte = compare(">=");
export const lt = compare("<");
export const lte = compare("<=");

export const isNull = (column: Column) => sql`${column} is null`;
export const isNotNull = (column: Column) => sql`${column} is not null`;

export function inArray(column: Column, values: unknown[]): SQL {
  if (!values.length) return new SQL("false");
  const marks = values.map(() => "?").join(", ");
  return new SQL(`${piece(column).text} in (${marks})`, values.map(stored));
}

const joined =
  (word: string) =>
  (...conditions: (SQL | undefined)[]): SQL | undefined => {
    const given = conditions.filter((c) => c !== undefined);
    if (given.length < 2) return given[0];
    return new SQL(
      `(${given.map((c) => c.text).join(` ${word} `)})`,
      given.flatMap((c) => c.args),
    );
  };
export const and = joined("and");
export const or = joined("or");

export const asc = (column: Column) => sql`${column} asc`;
export const desc = (column: Column) => sql`${column} desc`;

/** Gives a database the kit's fold(), as an app's src/db/index.ts gives it to each connection. */
export function withFold(database: DatabaseSync, fold: (text: string) => string): void {
  database.function("fold", { deterministic: true }, (value) =>
    value === null ? null : fold(String(value)),
  );
}

/** The ids of the rows a condition finds, all of them without one, in the order asked for. */
export function idsWhere(
  database: DatabaseSync,
  table: string,
  condition?: SQL,
  order?: SQL,
): unknown[] {
  const where = condition ? ` where ${condition.text}` : "";
  return database
    .prepare(`select id from ${quoted(table)}${where} order by ${order?.text ?? "id"}`)
    .all(...(condition?.args ?? []))
    .map((row) => row.id);
}
