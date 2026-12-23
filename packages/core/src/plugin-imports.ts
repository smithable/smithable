// A plugin is one file without imports: the CLI requires it and Studio's tab imports it. Whether a
// file keeps to that is read off its text, before anything runs it, so this stays browser-safe.
// It is not a sandbox: a local plugin is trusted code, and this catches the ordinary ways in.

/** What a plugin file that imports or requires is told, by the CLI and by Studio's server. */
export const PLUGIN_IMPORTS =
  "A plugin is one file that runs both in the CLI and in Studio's tab, so it may not use import or require: what it needs of Smithable is handed to it (export default (api) => ({ … })).";

const SPACE = /(?:\s|\/\/[^\n\r\u2028\u2029]*|\/\*[\s\S]*?(?:\*\/|$))+/y;
const WORD = /[\p{ID_Continue}$\u200c\u200d]+/uy;
const STRING = /"(?:\\[\s\S]|[^"\\\n\r])*"?|'(?:\\[\s\S]|[^'\\\n\r])*'?/y;
const REGEX = /\/(?:\\.|\[(?:\\.|[^\]\\\n\r])*\]|[^/\\[\n\r])+\//y;
/** A template's text, up to its end or the next ${. */
const TEMPLATE = /(?:\\[\s\S]|\$(?!\{)|[^`\\$])*(`|\$\{)?/y;
const PUNCTUATOR = /\.\.\.|\?\.|\+\+|--|[\s\S]/y;
/** The words after which a / starts a regular expression, not a division. */
const BEFORE_REGEX = new Set(
  "return typeof instanceof in of new delete void throw case do else yield await".split(" "),
);

/** The code's words and punctuators; a comment is left out, a string or template is one mark. */
function tokens(code: string): string[] {
  const found: string[] = [];
  /** The open braces inside each ${ } we are in. */
  const substitutions: number[] = [];
  let at = code.startsWith("#!") ? code.search(/[\n\r]|$/) : 0;
  const read = (pattern: RegExp): string | undefined => {
    pattern.lastIndex = at;
    const match = pattern.exec(code)?.[0];
    if (match !== undefined) at += match.length;
    return match;
  };
  const template = () => {
    if (read(TEMPLATE)?.endsWith("${")) {
      substitutions.push(0);
      found.push("${");
    } else found.push("`");
  };
  const regexMayStart = () => {
    const last = found.at(-1);
    if (last === undefined) return true;
    if (BEFORE_REGEX.has(last)) return found.at(-2) !== ".";
    WORD.lastIndex = 0;
    return !WORD.test(last) && !['"', "`", ")", "]", "++", "--"].includes(last);
  };
  while (at < code.length) {
    if (read(SPACE) !== undefined) continue;
    const word = read(WORD);
    if (word !== undefined) {
      found.push(word);
      continue;
    }
    if (read(STRING) !== undefined || (code[at] === "/" && regexMayStart() && read(REGEX))) {
      found.push('"');
      continue;
    }
    const mark = read(PUNCTUATOR) as string;
    const open = substitutions.length - 1;
    if (mark === "`") template();
    else if (mark === "}" && substitutions[open] === 0) {
      substitutions.pop();
      template();
    } else {
      if (open >= 0 && mark === "{") substitutions[open] = (substitutions[open] as number) + 1;
      if (open >= 0 && mark === "}") substitutions[open] = (substitutions[open] as number) - 1;
      found.push(mark);
    }
  }
  return found;
}

/**
 * Whether the code has an import statement (or an export … from), a require( or a dynamic import.
 * What only looks like one in a string, a template's text or a comment does not count.
 */
export function pluginImports(code: string): boolean {
  const all = tokens(code);
  return all.some((token, i) => {
    // A property of something else, like api.require(…).
    if ([".", "?.", "#"].includes(all[i - 1] ?? "")) return false;
    const next = all[i + 1];
    // "import:" names a property, and import.meta imports nothing.
    if (token === "import") return next !== ":" && next !== ".";
    if (token === "require") return next === "(" || (next === "?." && all[i + 2] === "(");
    if (token !== "export") return false;
    return next === "*" || (next === "{" && all[all.indexOf("}", i + 2) + 1] === "from");
  });
}
