// How imported records are stored (importRecords, ARCHITECTURE §4): the SQL the host runs in one
// transaction, in the columns the generated schema (schema.ts) has. Storage is this adapter's
// knowledge, so the host only runs statements; pure, so the same input gives the same SQL.
import {
  type AuthIR,
  type FieldIR,
  type ModelIR,
  plural,
  snake,
  uniqueScope,
} from "@smithable/core";
import { hasSignIn } from "./auth.js";
import { instantOf } from "./moments.js";
import { addressOwned, creatorOwned, dataKey, ownerKey } from "./shared.js";

/** A value as importRecords converted it, with references already looked up (their ids). */
export type StoredValue = string | number | boolean | null;

/** The table a model's records are in, and the column naming them (to look titles up). */
export function recordTable(model: ModelIR): string {
  return snake(plural(model.name));
}

/** A field's column, as Drizzle names a key (snake_case). */
export function fieldColumn(field: FieldIR): string {
  return snake(dataKey(field));
}

/** The keys a file can repeat, with the same scope as the generated schema. */
export function importUniqueKeys(model: ModelIR, auth?: AuthIR) {
  const keys = [
    ...model.fields
      .filter((f) => f.unique || f.sequence)
      .map((f) => ({ fields: [f.name], scope: f.unique || true })),
    ...(model.unique ?? []),
  ];
  return keys.map(({ fields, scope }) => ({
    fields: fields.map((name) => model.fields.find((f) => f.name === name) as FieldIR),
    byOwner: !!auth && uniqueScope(scope, model, auth) === "owner",
  }));
}

/** The columns an import gives to SQLite, before it applies default values. */
export function importColumns(
  model: ModelIR,
  auth: AuthIR | undefined,
  values: Record<string, StoredValue>,
  owner: string | null,
  timeZone?: string,
): Map<string, string | number | null> {
  const columns = new Map<string, string | number | null>();
  for (const [name, value] of Object.entries(values)) {
    const field = model.fields.find((f) => f.name === name);
    if (!field) continue;
    columns.set(
      fieldColumn(field),
      addressOwned(model) && name === model.ownedBy && typeof value === "string"
        ? value.trim().toLowerCase()
        : storedValue(field, value, timeZone),
    );
  }
  // An address owner stays the given address. A user owner left out is the importer.
  if (
    auth &&
    hasSignIn(auth) &&
    !addressOwned(model) &&
    (creatorOwned(model) || !(model.ownedBy && model.ownedBy in values))
  )
    columns.set(importOwnerColumn(model), owner);
  return columns;
}

export const importOwnerColumn = (model: ModelIR): string => snake(ownerKey(model));

/**
 * The statement adding one record: the given fields, the owner (the importing user) and the
 * timestamps the schema otherwise sets in JavaScript. A date-time without a zone is the app's.
 */
export function insertRecord(
  model: ModelIR,
  auth: AuthIR,
  values: Record<string, StoredValue>,
  owner: string | null,
  now: number,
  timeZone?: string,
): { sql: string; params: (string | number | null)[] } {
  const given = importColumns(model, auth, values, owner, timeZone);
  const columns = [...given.keys(), "created_at", "updated_at"];
  const params = [...given.values(), now, now];
  return {
    sql: `INSERT INTO "${recordTable(model)}" (${columns.map((c) => `"${c}"`).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
    params,
  };
}

/**
 * The statements that give a new record's numbers counting up (`sequence: true`), by field: each
 * moves the field's counter to one more than it, and at least one more than the records' highest,
 * as the app's own create does (kit/sequence.server.ts). A number the record brings (`given`) is
 * its own, and moves the counter to it at least: run those of every record first.
 */
export function nextNumbers(
  model: ModelIR,
  auth: AuthIR,
  values: Record<string, StoredValue>,
  owner: string | null,
): { field: string; given: boolean; sql: string; params: (string | number | null)[] }[] {
  return model.fields
    .filter((f) => f.sequence)
    .map((f) => {
      const perOwner = uniqueScope(f.unique || true, model, auth) === "owner";
      const own = addressOwned(model) ? (values[model.ownedBy as string] ?? null) : owner;
      const whose = typeof own === "string" && addressOwned(model) ? own.trim().toLowerCase() : own;
      const key = `${model.name}.${f.name}${perOwner ? `:${whose}` : ""}`;
      const brought = values[f.name];
      if (typeof brought === "number")
        return {
          field: f.name,
          given: true,
          sql: 'INSERT INTO "sequences" ("key", "last") VALUES (?, ?) ON CONFLICT ("key") DO UPDATE SET "last" = max("last", excluded."last") RETURNING ? AS "last"',
          params: [key, brought, brought],
        };
      return {
        field: f.name,
        given: false,
        sql: `INSERT INTO "sequences" ("key", "last") VALUES (?, (SELECT coalesce(max("${fieldColumn(f)}"), 0) + 1 FROM "${recordTable(model)}"${perOwner ? ` WHERE "${snake(ownerKey(model))}" IS ?` : ""})) ON CONFLICT ("key") DO UPDATE SET "last" = max("last" + 1, excluded."last") RETURNING "last"`,
        params: perOwner ? [key, whose as string | number | null] : [key],
      };
    });
}

/** A value as its column keeps it: yes/no as 1/0, a date-time as milliseconds. */
export function storedValue(
  field: FieldIR,
  value: StoredValue,
  timeZone?: string,
): string | number | null {
  if (value === null) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  // One that names its zone (an app's export writes it so) is that moment.
  if (field.type.kind === "scalar" && field.type.name === "datetime" && typeof value === "string")
    return /(Z|[+-]\d{2}:?\d{2})$/i.test(value.slice(16))
      ? Date.parse(value)
      : instantOf(value, timeZone);
  return value;
}
