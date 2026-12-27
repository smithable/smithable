// What a generated file imports: the kit's words and a page's words only where it reads them.

const WORDS_IMPORT = 'import { w } from "#/kit/words";\n';
/**
 * A generated file imports the words where it says one; a module whose fields have no message
 * to give (no required text, no email) would import them unused, which the app's type check
 * refuses.
 */
export function wordsIfUsed(content: string): string {
  if (!content.includes(WORDS_IMPORT)) return content;
  // Not the file of an action or a model called w ("./w.server").
  return /(?<!\/)\bw\./.test(content.replace(WORDS_IMPORT, ""))
    ? content
    : content.replace(WORDS_IMPORT, "");
}

const PAGES_IMPORT = /^import \{ ([^}]*) \} from "#\/generated\/pages";$/m;

/** A file that reads a page's words (`pageUi`, `pageHead`) imports them from src/generated/pages.ts. */
export function pagesImported(content: string): string {
  const used = ["pageUi", "pageHead"].filter((name) =>
    new RegExp(`\\b${name}\\b(?! as )`).test(content),
  );
  if (!used.length || content.includes("export const pageUi")) return content;
  const line = content.match(PAGES_IMPORT);
  if (!line)
    return content.replace(
      /^import /m,
      `import { ${used.join(", ")} } from "#/generated/pages";\nimport `,
    );
  const names = (line[1] as string).split(", ");
  const all = [...names, ...used.filter((name) => !names.includes(name))];
  return content.replace(PAGES_IMPORT, `import { ${all.join(", ")} } from "#/generated/pages";`);
}

/** Whether a file's imports from the kit's words name tx (one import a line, as generated). */
export const importsTx = (content: string) =>
  content.split("\n").some(
    (line) =>
      line.startsWith("import {") &&
      line.endsWith('} from "#/kit/words";') &&
      line
        .slice(8, line.indexOf("}"))
        .split(",")
        .some((name) => name.trim() === "tx"),
  );
