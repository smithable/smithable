// The kit's files an app gets in its own version: the words in its languages, and its formats.
import { formatsOf, type SpecIR } from "@smithable/core";
import type { GeneratedFile } from "../shared.js";
import { TEMPLATES } from "../templates.gen.js";

/** The kit's words, one file per language (docs/design/language.md). */
export const WORDS_DIR = "src/kit/words/";
export const WORDS_FILE = "src/kit/words.ts";

export const FORMATS_FILE = "src/kit/formats.ts";

/** src/kit/formats.ts with the app's own date order, first day and numbers (formats.md §4). */
export function formatsFile(ir: SpecIR, language = "en"): string {
  const { date, week, numbers } = formatsOf(ir.app, language);
  return (TEMPLATES[FORMATS_FILE] as string).replace(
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
    const own = languages.includes("en")
      ? words
      : words
          .replace(/^import type \{ Words \} from "\.\/en";\n\n?/m, "")
          .replace(/\} satisfies Words;\n$/, "};\n");
    return { path: `${WORDS_DIR}${language}.ts`, content: own, zone: "kit" };
  });
  const chooser = (TEMPLATES[WORDS_FILE] as string)
    .replace(
      'import { w as en } from "./words/en";',
      languages.map((l) => `import { w as ${l} } from "./words/${l}";`).join("\n"),
    )
    .replace("export type Words = typeof en;", `export type Words = typeof ${main};`)
    .replace(
      "const BY: Record<string, Words> = { en };",
      `const BY: Record<string, Words> = { ${languages.join(", ")} };`,
    )
    .replace('const MAIN = "en";', `const MAIN = ${JSON.stringify(main)};`)
    .replace(
      "const TEXTS: Record<string, Record<string, string>> = {};",
      `const TEXTS: Record<string, Record<string, string>> = ${JSON.stringify(texts, null, 2)};`,
    );
  return [...files, { path: WORDS_FILE, content: chooser, zone: "kit" }];
}
