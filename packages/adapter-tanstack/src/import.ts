// How imported records are stored (importRecords, ARCHITECTURE §4): the SQL the host runs in one
// transaction, in the columns the generated schema (schema.ts) has. Storage is this adapter's
// knowledge, so the host only runs statements; pure, so the same input gives the same SQL.
import { type AuthIR, type FieldIR, type ModelIR, plural, snake } from "@smithable/core";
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
  const columns: string[] = [];
  const params: (string | number | null)[] = [];
  for (const [name, value] of Object.entries(values)) {
    const field = model.fields.find((f) => f.name === name);
    if (!field) continue;
    columns.push(fieldColumn(field));
    // An address that owns is stored as it is compared, lower-case and trimmed (support-portal-path.md §2).
    params.push(
      addressOwned(model) && name === model.ownedBy && typeof value === "string"
        ? value.trim().toLowerCase()
        : storedValue(field, value, timeZone),
    );
  }
  // The importer owns what has no owner of its own: the creator's column, or a User owner left out;
  // an address owner stays the address written, or empty.
  if (
    hasSignIn(auth) &&
    !addressOwned(model) &&
    (creatorOwned(model) || !(model.ownedBy && model.ownedBy in values))
  ) {
    columns.push(snake(ownerKey(model)));
    params.push(owner);
  }
  columns.push("created_at", "updated_at");
  params.push(now, now);
  return {
    sql: `INSERT INTO "${recordTable(model)}" (${columns.map((c) => `"${c}"`).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
    params,
  };
}

/** A value as its column keeps it: yes/no as 1/0, a date-time as milliseconds. */
export function storedValue(
  field: FieldIR,
  value: StoredValue,
  timeZone?: string,
): string | number | null {
  if (value === null) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (field.type.kind === "scalar" && field.type.name === "datetime" && typeof value === "string")
    return instantOf(value, timeZone);
  return value;
}
