/** One applied migration, as Drizzle lists it in __drizzle_migrations. */
export interface AppliedMigration {
  hash: string;
  created_at: number | string;
}

/**
 * The code of a list whose end is applied once more (docs/design/doubled-migration.md). It stands in
 * the refusal, and report.ts takes an error's name from there: a hosted service counts by it.
 */
export const REPEATED_MIGRATIONS = "RepeatedMigrationsError";

const same = (a?: AppliedMigration, b?: AppliedMigration) =>
  a?.hash === b?.hash && Number(a?.created_at) === Number(b?.created_at);

/**
 * How many migrations a list holds before its end comes once more, whole and in order, once or
 * several times (a b b, a b b b, a b c b c), and where that end begins. Undefined for any other list.
 */
export function repeatedEnd(
  rows: AppliedMigration[],
): { from: number; length: number } | undefined {
  const length = rows.findIndex((row, i) => rows.slice(0, i).some((r) => same(r, row)));
  if (length < 0) return undefined;
  const from = rows.findIndex((row) => same(row, rows[length]));
  const again = rows.slice(length);
  const end = length - from;
  return again.length % end === 0 && again.every((row, i) => same(row, rows[from + (i % end)]))
    ? { from, length }
    : undefined;
}
