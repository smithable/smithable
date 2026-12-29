// The records a yes was given for, told apart by one short text: read with the question
// (database.ts) and again inside the transaction that migrates (tool-steps.ts), by two SQLite drivers.
import { createHash } from "node:crypto";

/** The queries that find the records a change takes a value from, and what they found at the question. */
export interface Agreed {
  queries: string[];
  held: string;
  strict?: true;
}

/** Marks the refusal of a migration whose records are no longer those the yes was given for. */
export const RECORDS_CHANGED = "RecordsChangedError";

/** What a query for heldDigest selects of each record: a number as it is, as each SQLite writes it its own way. */
export const heldColumns = (column: string) =>
  `CAST("id" AS TEXT) AS "id", typeof("${column}") AS "kind", CASE typeof("${column}") WHEN 'real' THEN "${column}" WHEN 'blob' THEN hex("${column}") ELSE CAST("${column}" AS TEXT) END AS "held"`;

/** What these queries find, as one short text that differs when any of it does. A table or column that is not there holds nothing. */
export function heldDigest(
  queries: string[],
  rows: (query: string) => Iterable<object>,
  strict = false,
  /** What to call each query, where the same records are asked for under other names later. */
  names: string[] = queries,
): string {
  const hash = createHash("sha256");
  for (const [i, query] of queries.entries()) {
    hash.update(`${JSON.stringify(names[i])}\n`);
    try {
      for (const row of rows(query)) hash.update(`${JSON.stringify(Object.values(row))}\n`);
    } catch (error) {
      if (strict || !/no such (table|column)/.test(error instanceof Error ? error.message : ""))
        throw error;
    }
  }
  return hash.digest("hex");
}
