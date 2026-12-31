// Smithable app kit: people by part of their name (docs/design/api-only.md §3.6), folded alike on
// both sides in JavaScript, since SQLite's lower() folds only A to Z ("ås" would miss "Åsa").

/**
 * How a text and the words looked for are compared: composed, then in lower case. In SQL too, where
 * src/db/index.ts gives it as fold().
 */
export const fold = (text: string) => text.normalize("NFC").toLowerCase();

/** The words looked for, folded; under two letters, none (no list of everyone). */
export function lookedFor(words: string): string | undefined {
  const text = fold(words.trim());
  return [...text].length >= 2 ? text : undefined;
}

/** The people whose name holds the words, in the order given, at most ten. */
export function namesHolding<T extends { name: string | null }>(people: T[], text: string): T[] {
  return people.filter((person) => fold(person.name ?? "").includes(text)).slice(0, 10);
}

/** An order key for the two app languages, with digit runs ordered as numbers. */
export function sortKey(value: string, language: string): string {
  const part = (weight: number) => weight.toString(16).padStart(6, "0");
  const swedish = "åäö";
  const z = "z".codePointAt(0) as number;
  // NFC keeps the three Swedish letters together even when input used combining marks.
  return (fold(value).match(/[0-9]+|[^0-9]/gu) ?? [])
    .map((token) => {
      if (/^[0-9]/.test(token)) {
        const digits = token.replace(/^0+(?=[0-9])/, "");
        return part(48 * 4) + part(digits.length) + digits;
      }
      const letter = language === "sv" ? swedish.indexOf(token) : -1;
      if (letter >= 0) return part(z * 4 + letter + 1);
      const base = token.normalize("NFD").replace(/\p{Mark}/gu, "");
      return [...base].map((c) => part((c.codePointAt(0) as number) * 4)).join("");
    })
    .join("");
}
