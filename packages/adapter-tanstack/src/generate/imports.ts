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

/** Local paths in the adapter's import declarations, re-exports and literal import() calls. */
export function localImports(content: string): string[] {
  const paths: string[] = [];
  const readPath = (source: string, start: number) => {
    while (/[ \t\r\n]/.test(source.charAt(start))) start++;
    const quote = source[start];
    if (quote !== '"' && quote !== "'") return;
    const path = start + 1;
    if (
      !source.startsWith("#/", path) &&
      !source.startsWith("./", path) &&
      !source.startsWith("../", path)
    )
      return;
    for (let end = path; end < source.length; end++) {
      const character = source[end];
      if (character === quote) {
        paths.push(source.slice(path, end));
        return;
      }
      if (character === "\n" || character === "\r" || character === "\\") return;
    }
  };
  for (const source of content.split("\n")) {
    const line = source.trimStart();
    if (/^import[ \t]/.test(line)) readPath(line, "import".length);
    // A multiline named import or re-export ends with `} from "…"`.
    if (!/^(?:import|export|\})[ \t]/.test(line)) continue;
    for (const token of line.matchAll(/\bfrom[ \t]/g))
      readPath(line, token.index + token[0].length);
  }
  for (const token of content.matchAll(/\bimport\(/g))
    readPath(content, token.index + token[0].length);
  return paths;
}

/** A local import relative to the project root, without adding an extension. */
export function importedPath(path: string, module: string): string {
  if (module.startsWith("#/")) return `src/${module.slice(2)}`;
  const target = path.split("/");
  target.pop();
  for (const part of module.split("/")) {
    if (part === "..") target.pop();
    else if (part !== ".") target.push(part);
  }
  return target.join("/");
}
