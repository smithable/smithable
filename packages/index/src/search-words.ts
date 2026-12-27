import { LANGUAGE_DATA } from "@smithable/core";

const ENTRIES = Object.values(LANGUAGE_DATA).flatMap((language) =>
  Object.entries(language.searchWords),
);

/** The English words a word stands for, from each language's searchWords; none when it is in none. */
export function standsFor(word: string): readonly string[] {
  return ENTRIES.filter(([stem]) =>
    stem.length < 5 ? word === stem : word.startsWith(stem),
  ).flatMap(([, words]) => words);
}
