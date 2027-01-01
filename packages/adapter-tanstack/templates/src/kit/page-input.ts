// Smithable app kit: what a page or section of your own is asked, read from the page's address. A
// value that is not of its kind counts as not given, as in a list's filters; checked by hand for
// the reason params.ts gives.
import { text } from "./params";

/** A day of the calendar as written in an address (`?day=2026-05-01`), else nothing. */
export function askedDay(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const at = new Date(`${value}T00:00:00Z`);
  // The 31st of February is no day: it would be read as one in March.
  return Number.isFinite(at.getTime()) && at.toISOString().startsWith(value) ? value : undefined;
}

/** A number, else nothing. */
export function askedNumber(value: unknown): number | undefined {
  const n =
    typeof value === "string" && value.trim()
      ? Number(value)
      : typeof value === "number"
        ? value
        : Number.NaN;
  return Number.isFinite(n) ? n : undefined;
}

/** A whole number, else nothing. */
export function askedWhole(value: unknown): number | undefined {
  const n = askedNumber(value);
  return Number.isSafeInteger(n) ? n : undefined;
}

/** Yes or no, else nothing. */
export function askedYesNo(value: unknown): boolean | undefined {
  if (value === true || value === "true") return true;
  return value === false || value === "false" ? false : undefined;
}

/** A text of at most `max` characters; an empty one is none. */
export function askedText(value: unknown, max: number): string | undefined {
  return text(value, max)?.trim() || undefined;
}
