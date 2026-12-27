// The languages Smithable knows, each one file in languages/ (docs/design/language.md §4).
import { en } from "./languages/en.js";
import { fi } from "./languages/fi.js";
import type { LanguageData } from "./languages/language.js";
import { sv } from "./languages/sv.js";

/** The languages the app kit has words for (docs/design/language.md §3); the first is the default. */
export const LANGUAGE_DATA = { en, sv } satisfies Record<string, LanguageData>;
export type Language = keyof typeof LANGUAGE_DATA;
export const LANGUAGES = Object.keys(LANGUAGE_DATA) as [Language, ...Language[]];

/** The words of a request in every language one is recognised in: Finnish too, before the kit has words in it. */
export const REQUEST_WORDS: LanguageData["requests"][] = [...Object.values(LANGUAGE_DATA), fi].map(
  (language) => language.requests,
);
