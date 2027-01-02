// Smithable app kit: a list of things said in one line, for a mail and a column.
import { w } from "./words";

const SAID = 3;

/** "2 × Sourdough, 1 × Buns, 1 × Rye and 4 more": the first three, and how many follow them. */
export function inShort<T>(all: readonly T[], said: (one: T) => string): string {
  const first = all.slice(0, SAID).map(said).join(", ");
  return all.length > SAID ? w.andMore(first, all.length - SAID) : first;
}
