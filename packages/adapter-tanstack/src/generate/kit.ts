// The kit's files an app gets in its own version: the words in its languages, and its formats.
import { formatsOf, type Language, type SpecIR } from "@smithable/core";
import type { GeneratedFile } from "../shared.js";
import { TEMPLATES } from "../templates.gen.js";
import { edit } from "./edit.js";

/** The kit's words, one file per language (docs/design/language.md). */
export const WORDS_DIR = "src/kit/words/";
export const WORDS_FILE = "src/kit/words.ts";
export const CELL_WORDS_FILE = `${WORDS_DIR}cells.ts`;

export const FORMATS_FILE = "src/kit/formats.ts";

/** src/kit/formats.ts with the app's own date order, first day and numbers (formats.md §4). */
export function formatsFile(ir: SpecIR, language: Language = "en"): string {
  const { date, week, numbers } = formatsOf(ir.app, language);
  return edit(
    FORMATS_FILE,
    TEMPLATES[FORMATS_FILE] as string,
    '} = { date: "day-month", week: "monday", numbers: "point" };',
    `} = { date: "${date.value}", week: "${week.value}", numbers: "${numbers.value}" };`,
  );
}

/**
 * The kit's words in the app's languages (docs/design/languages.md §4), the first the app's
 * own: a file per language, and src/kit/words.ts choosing among them at run time.
 */
export function wordsFiles(
  languages: string[],
  texts: Record<string, Record<string, string>> = {},
): GeneratedFile[] {
  const [main = "en"] = languages;
  const files = languages.map((language): GeneratedFile => {
    const words = TEMPLATES[`${WORDS_DIR}${language}.ts`];
    if (!words) throw new Error(`The kit has no words for the language "${language}".`);
    // Another language's file is checked against English (`satisfies Words`); without English
    // beside it in the app, it stands on its own.
    const path = `${WORDS_DIR}${language}.ts`;
    let own = words;
    if (!languages.includes("en")) {
      own = edit(path, own, /^import type \{ Words \} from "\.\/en";\n\n?/m, "");
      own = edit(path, own, /\} satisfies Words;\n$/, "};\n");
    }
    return { path, content: own, zone: "kit" };
  });
  let chooser = TEMPLATES[WORDS_FILE] as string;
  for (const [from, to] of [
    [
      'import { w as en } from "./words/en";',
      languages.map((l) => `import { w as ${l} } from "./words/${l}";`).join("\n"),
    ],
    ["export type Words = typeof en;", `export type Words = typeof ${main};`],
    [
      "const BY: Record<string, Words> = { en };",
      `const BY: Record<string, Words> = { ${languages.join(", ")} };`,
    ],
    ['const MAIN = "en";', `const MAIN = ${JSON.stringify(main)};`],
    [
      "const TEXTS: Record<string, Record<string, string>> = {};",
      `const TEXTS: Record<string, Record<string, string>> = ${JSON.stringify(texts, null, 2)};`,
    ],
  ] as const)
    chooser = edit(WORDS_FILE, chooser, from, to);
  return [...files, { path: WORDS_FILE, content: chooser, zone: "kit" }];
}
