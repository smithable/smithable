/**
 * What Smithable knows of a language beside the app kit's words
 * (packages/adapter-tanstack/templates/src/kit/words/<language>.ts): a file here for each, with
 * every part filled in. Data only: a place that needs something of a language reads it from here
 * and keeps no list of its own.
 */
export interface LanguageData {
  /** Its English name, for prompts and messages. */
  name: string;
  /** Its own name for itself, as Studio offers it. */
  ownName: string;
  /** Its names as a description may write them, in small letters: in English, in itself, in Finnish. */
  said: readonly string[];
  /** Short words that any sentence about an app has a few of: they tell a description's language. */
  shortWords: readonly string[];
  /** How it writes numbers (docs/design/formats.md §3): 1,234.56 is point, 1 234,56 is comma. */
  numbers: "point" | "comma";
  /** A show window's own words (show-window.md §9), as the kit says them. */
  window: { title: string; from: string; until: string };
  /** What a button moved to a contact form says: the kit's own words for it (contactUs). */
  contactUs: string;
  /** How a request for a change starts: the words before it, and the verbs of one. */
  requests: { openers: readonly string[]; verbs: readonly string[] };
  /**
   * The words of a question about who may do what (T844 C): the asking words, the verbs of the
   * grants (read, create, write, delete, run, see) and the persons who ask for themselves, whose
   * "can I" is a request, not a question about rights.
   */
  rights: {
    who: readonly string[];
    ask: readonly string[];
    verbs: readonly string[];
    self: readonly string[];
  };
  /**
   * The words the search reads as the words of the docs and the starters (T844 E): a stem (an
   * inflected word starts with it; one under five letters must be the whole word) and the English
   * words it stands for.
   */
  searchWords: Readonly<Record<string, readonly string[]>>;
}
