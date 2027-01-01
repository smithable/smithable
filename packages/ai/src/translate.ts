// A language file's first draft (docs/design/languages.md §1): the app's texts a person reads,
// given in its own language by their paths, put into another by the configured model, a
// part at a time. Only the paths asked for come back; the person reads and changes them after.
import { placeholdersOf } from "@smithable/core";
import {
  CutOffAnswerError,
  completeJson,
  FailedAnswerError,
  JsonAnswerError,
  ModelTimeoutError,
  type Paused,
  PausedError,
  type Provider,
  rejectAnswer,
  type Usage,
} from "./provider.js";

const SYSTEM = `You translate the interface texts of a small business app.
You get the app's language, the language to translate into, and a list of texts, each with its path.
Translate each text: keep it as short as the original, in the register an app's buttons, labels and page titles use.
Keep names of people, places, products and the app itself as they are. Keep placeholders like {name} unchanged.
Answer with every path you were given and its translation, nothing else.`;

const SCHEMA = {
  type: "object",
  required: ["texts"],
  additionalProperties: false,
  properties: {
    texts: {
      type: "array",
      items: {
        type: "object",
        required: ["path", "text"],
        additionalProperties: false,
        properties: { path: { type: "string" }, text: { type: "string" } },
      },
    },
  },
};

/** A language's name in English, for the model: "Swedish". */
const nameOf = (code: string) =>
  new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? code;

/** Texts in one request: few enough that a long language's answer is not cut off. */
export const PART = 40;

/**
 * Why a text has no translation: its part's last answer was cut off or could not be read, no model
 * answered, free building is paused, or the answer changed its placeholders or left it out.
 */
export type Untranslated =
  | "cut-off"
  | "unreadable"
  | "unreachable"
  | "paused"
  | "placeholders"
  | "left-out";

export interface TranslationDraft {
  texts: Record<string, string>;
  /** The paths left empty, by why. */
  missing: Partial<Record<Untranslated, string[]>>;
  /** The models whose texts were kept. */
  models: string[];
  paused?: Paused;
  usage: Usage[];
}

const samePlaceholders = (a: string, b: string) =>
  JSON.stringify(placeholdersOf(a).sort()) === JSON.stringify(placeholdersOf(b).sort());

/** What a failed call says of its part. */
function failureOf(error: unknown): Untranslated {
  if (error instanceof CutOffAnswerError) return "cut-off";
  if (error instanceof JsonAnswerError || (error instanceof FailedAnswerError && error.malformed))
    return "unreadable";
  return "unreachable";
}

/**
 * The texts in another language, by path: only the paths given, each a non-empty text with its
 * source's placeholders. They are sent in parts, and each part that arrives is kept. A part that
 * failed goes to the next model: the stronger one behind the same address when the answer was cut
 * off or unreadable, then the next provider. A pause ends the draft, since no model on the service
 * would answer. What has no translation is named in `missing` (the person fills it in).
 */
export async function draftTranslation(options: {
  /** Path in dots → the text in the app's own language. */
  texts: Record<string, string>;
  from: string;
  to: string;
  providers: Provider[];
}): Promise<TranslationDraft> {
  const draft: TranslationDraft = { texts: {}, missing: {}, models: [], usage: [] };
  const miss = (why: Untranslated, paths: string[]) => {
    if (paths.length) draft.missing[why] = [...(draft.missing[why] ?? []), ...paths];
  };
  const steps = options.providers.flatMap((provider) => [
    { provider, repair: false },
    ...(provider.stronger ? [{ provider, repair: true }] : []),
  ]);
  // A model that took too long once is not waited for again at every part.
  const slow = new Set<Provider>();

  /** One part's answer by path, from the first model that gives one, or why none did. */
  const ask = async (paths: string[]): Promise<Map<string, string> | Untranslated> => {
    const user = `From ${nameOf(options.from)} into ${nameOf(options.to)}.\n\n${paths
      .map((path) => `${path}: ${options.texts[path]}`)
      .join("\n")}`;
    let why: Untranslated = "unreachable";
    for (const { provider, repair } of steps) {
      // The stronger model is behind the address that just did not answer.
      if (repair && why === "unreachable") continue;
      if (slow.has(provider)) {
        why = "unreachable";
        continue;
      }
      const before = draft.usage.length;
      try {
        const answer = (await completeJson(
          provider,
          { system: SYSTEM, user, schema: SCHEMA, ...(repair ? { repair } : {}) },
          draft.usage,
        )) as { texts?: unknown } | null;
        if (!Array.isArray(answer?.texts)) {
          rejectAnswer(draft.usage.at(-1));
          why = "unreadable";
          continue;
        }
        const said = new Map<string, string>();
        for (const item of answer.texts) {
          const { path, text } = (item ?? {}) as { path?: unknown; text?: unknown };
          if (typeof path === "string" && typeof text === "string" && text.trim())
            said.set(path, text.trim());
        }
        if (
          !paths.some((path) => {
            const value = said.get(path);
            return value && samePlaceholders(options.texts[path] ?? "", value);
          })
        )
          rejectAnswer(draft.usage.at(-1));
        return said;
      } catch (error) {
        if (error instanceof PausedError) {
          draft.paused = error.paused;
          return "paused";
        }
        if (draft.usage.length > before) rejectAnswer(draft.usage.at(-1));
        if (error instanceof ModelTimeoutError) slow.add(provider);
        why = failureOf(error);
      }
    }
    return why;
  };

  const all = Object.keys(options.texts);
  for (let start = 0; start < all.length; start += PART) {
    const paths = all.slice(start, start + PART);
    const said = draft.paused ? "paused" : await ask(paths);
    if (typeof said === "string") {
      miss(said, paths);
      continue;
    }
    for (const path of paths) {
      const text = said.get(path);
      if (text === undefined) miss("left-out", [path]);
      else if (!samePlaceholders(options.texts[path] ?? "", text)) miss("placeholders", [path]);
      else draft.texts[path] = text;
    }
    // The part's last call is the one that answered.
    const model = draft.usage.at(-1)?.model;
    if (model && !draft.models.includes(model) && paths.some((path) => path in draft.texts))
      draft.models.push(model);
  }
  return draft;
}
