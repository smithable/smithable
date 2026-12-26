import { parse, stringify } from "yaml";
import { derivedTexts, LANGUAGES, notText } from "../content.js";
import type { SpecIR } from "../ir.js";
import { type Operation, OperationError } from "../operation.js";
import { put } from "./content-edit.js";

/** The app's language (docs/design/language.md §2): the kit's words follow it. */
export const setLanguage: Operation<{ language: string }> = {
  name: "setLanguage",
  summary: `The language of everything a person reads in the app: ${LANGUAGES.join(", ")}.`,
  schema: {
    type: "object",
    required: ["language"],
    additionalProperties: false,
    properties: {
      language: {
        enum: [...LANGUAGES],
        description: "A language the app kit has words in. The maker's own texts stay as written.",
      },
    },
  },
  positional: ["language"],
  describe: ({ language }) => `Set the app's language to ${language}`,
  destructive: () => false,
  apply(editors, { language }) {
    if (language === LANGUAGES[0]) {
      if (editors.content.has(["language"])) editors.content.remove(["language"]);
    } else put(editors.content, ["language"], language);
    return [];
  },
};

/**
 * A language file with every text a person reads, each to be filled in (languages.md §1): the
 * content file's own, in its shape, and those derived from names.
 */
function emptyTranslation(content: string, language: string, ir: SpecIR): string {
  const blank = (value: unknown, parent?: string): unknown =>
    typeof value === "string"
      ? ""
      : Array.isArray(value)
        ? value.map((v) => blank(v))
        : value && typeof value === "object"
          ? Object.fromEntries(
              Object.entries(value)
                .filter(([k, v]) => !notText(k, v, parent))
                .map(([k, v]) => [k, blank(v, k)]),
            )
          : value;
  const {
    smithableContent: _v,
    language: _l,
    languages: _ls,
    logo: _logo,
    initials: _initials,
    ...texts
  } = (parse(content) ?? {}) as Record<string, unknown>;
  const tree = blank(texts) as Record<string, unknown>;
  // The texts derived from names beside the content file's own (in the tree already, in its shape).
  paths: for (const path of derivedTexts(ir).keys()) {
    const keys = path.split(".");
    let at: Record<string, unknown> = tree;
    for (const key of keys.slice(0, -1)) {
      const next = at[key];
      if (Array.isArray(next)) continue paths;
      if (!next || typeof next !== "object") at[key] = {};
      at = at[key] as Record<string, unknown>;
    }
    const last = keys.at(-1) as string;
    if (!(last in at)) at[last] = "";
  }
  const body = Object.keys(tree).length ? stringify(tree) : "";
  return `# The app's texts in ${language}: the keys of smithable.content.yml, each to be filled in.
# One left empty shows in the app's own language.
smithableContent: 0.1
${body}`;
}

/** Another language the app is offered in (docs/design/languages.md §2), with its file to fill in. */
export const addLanguage: Operation<{ language: string }> = {
  name: "addLanguage",
  summary: `Offer the app in another language too, with its own file of the app's texts to fill in: ${LANGUAGES.join(", ")}.`,
  schema: {
    type: "object",
    required: ["language"],
    additionalProperties: false,
    properties: {
      language: {
        enum: [...LANGUAGES],
        description: "A language the app kit has words in, other than the app's own.",
      },
    },
  },
  positional: ["language"],
  describe: ({ language }) => `Offer the app in ${language} too`,
  destructive: () => false,
  apply({ content, translations }, { language }, ir) {
    const main = (content.get(["language"]) as string | undefined) ?? LANGUAGES[0];
    if (language === main)
      throw new OperationError(`${language} is the app's own language.`, {
        plain: "That is the app's own language already. Choose another one.",
      });
    const now = (content.get(["languages"]) as string[] | undefined) ?? [];
    // Listed already: its file is written again only when it is missing.
    if (now.includes(language) && translations.get(language))
      throw new OperationError(`The app is in ${language} already.`, {
        plain: "The app is offered in that language already. Choose another one.",
      });
    if (now.includes(language)) {
      translations.add(language, emptyTranslation(content.text, language, ir));
      return [];
    }
    content.put(["languages"], [...now, language]);
    translations.add(language, emptyTranslation(content.text, language, ir));
    return [];
  },
};

/** Takes a language away, and its file with its texts. */
export const removeLanguage: Operation<{ language: string }> = {
  name: "removeLanguage",
  summary: "Stop offering the app in one of its other languages; its file of texts goes too.",
  schema: {
    type: "object",
    required: ["language"],
    additionalProperties: false,
    properties: {
      language: { enum: [...LANGUAGES], description: "One of the app's other languages." },
    },
  },
  positional: ["language"],
  describe: ({ language }) => `Stop offering the app in ${language}`,
  // Its texts go with it.
  destructive: () => true,
  apply({ content, translations }, { language }) {
    const now = (content.get(["languages"]) as string[] | undefined) ?? [];
    if (!now.includes(language))
      throw new OperationError(`The app is not offered in ${language}.`, {
        plain: "The app is not offered in that language. It may have been taken away already.",
      });
    const rest = now.filter((l) => l !== language);
    if (rest.length) content.set(["languages"], rest);
    else content.remove(["languages"]);
    translations.remove(language);
    return [];
  },
};
