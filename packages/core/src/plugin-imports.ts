// A plugin is one file without imports: the CLI requires it and Studio's tab imports it. Whether a
// file keeps to that is read off its text, before anything runs it, so this stays browser-safe.
// It is not a sandbox: a local plugin is trusted code, and this catches the ordinary ways in.

/** What a plugin file that imports or requires is told, by the CLI and by Studio's server. */
export const PLUGIN_IMPORTS =
  "A plugin is one file that runs both in the CLI and in Studio's tab, so it may not use import or require: what it needs of Smithable is handed to it (export default (api) => ({ … })).";

// Comments, strings, templates and regular expressions are skipped a character at a time, so no
// text is gone over twice, however it is made. The patterns left repeat one class each.
const SPACE = /\s+/y;
const WORD = /[\p{ID_Continue}$\u200c\u200d]+/uy;
const PUNCTUATOR = /\.\.\.|\?\.|\+\+|--|[\s\S]/y;
/** The words after which a / starts a regular expression, not a division. */
const BEFORE_REGEX = new Set(
  "return typeof instanceof in of new delete void throw case do else yield await".split(" "),
);
const LINE_ENDS = new Set(["\n", "\r", "\u2028", "\u2029"]);

function lineEnd(code: string, from: number): number {
  let at = from;
  while (at < code.length && !LINE_ENDS.has(code[at] as string)) at++;
  return at;
}

/** Where the space and comments at `from` end; a block comment without an end takes the rest. */
function pastSpace(code: string, from: number): number {
  let at = from;
  for (;;) {
    SPACE.lastIndex = at;
    if (SPACE.test(code)) at = SPACE.lastIndex;
    else if (code.startsWith("//", at)) at = lineEnd(code, at);
    else if (code.startsWith("/*", at)) {
      const end = code.indexOf("*/", at + 2);
      at = end < 0 ? code.length : end + 2;
    } else return at;
  }
}

/** Past the string that starts at `from`; one without an end stops with its line. */
function pastString(code: string, from: number): number {
  for (let at = from + 1; at < code.length; at++) {
    const c = code[at];
    if (c === "\\") at += code.startsWith("\r\n", at + 1) ? 2 : 1;
    else if (c === code[from]) return at + 1;
    else if (c === "\n" || c === "\r") return at;
  }
  return code.length;
}

/** Past the regular expression that starts at `from`, or nothing when its line does not end it. */
function pastRegex(code: string, from: number): number | undefined {
  let inClass = false;
  for (let at = from + 1; at < code.length; at++) {
    const c = code[at] as string;
    if (LINE_ENDS.has(c)) return undefined;
    if (c === "\\") {
      if (LINE_ENDS.has(code[at + 1] ?? "")) return undefined;
      at++;
    } else if (inClass) inClass = c !== "]";
    else if (c === "[") inClass = true;
    else if (c === "/") return at + 1;
  }
  return undefined;
}

/** Past a template's text from `from`: its closing backtick, or the next ${ (substitution). */
function pastTemplate(code: string, from: number): { end: number; substitution: boolean } {
  for (let at = from; at < code.length; at++) {
    const c = code[at];
    if (c === "\\") at++;
    else if (c === "`") return { end: at + 1, substitution: false };
    else if (c === "$" && code[at + 1] === "{") return { end: at + 2, substitution: true };
  }
  return { end: code.length, substitution: false };
}

/** The code's words and punctuators; a comment is left out, a string or template is one mark. */
function tokens(code: string): string[] {
  const found: string[] = [];
  /** The open braces inside each ${ } we are in. */
  const substitutions: number[] = [];
  let at = code.startsWith("#!") ? lineEnd(code, 0) : 0;
  /**
   * The end of a line on which a / closed no regular expression: none is looked for again before
   * it, so a line of slashes is read once. The rest of that line is read as code.
   */
  let noRegexBefore = 0;
  const read = (pattern: RegExp): string | undefined => {
    pattern.lastIndex = at;
    const match = pattern.exec(code)?.[0];
    if (match !== undefined) at += match.length;
    return match;
  };
  const template = () => {
    const { end, substitution } = pastTemplate(code, at);
    at = end;
    if (substitution) substitutions.push(0);
    found.push(substitution ? "${" : "`");
  };
  const regexMayStart = () => {
    const last = found.at(-1);
    if (last === undefined) return true;
    if (BEFORE_REGEX.has(last)) return found.at(-2) !== ".";
    WORD.lastIndex = 0;
    return !WORD.test(last) && !['"', "`", ")", "]", "++", "--"].includes(last);
  };
  const readRegex = (): boolean => {
    if (code[at] !== "/" || at < noRegexBefore || !regexMayStart()) return false;
    const end = pastRegex(code, at);
    if (end === undefined) noRegexBefore = lineEnd(code, at);
    else at = end;
    return end !== undefined;
  };
  while (at < code.length) {
    const past = pastSpace(code, at);
    if (past !== at) {
      at = past;
      continue;
    }
    const word = read(WORD);
    if (word !== undefined) {
      found.push(word);
      continue;
    }
    if (code[at] === '"' || code[at] === "'") {
      at = pastString(code, at);
      found.push('"');
      continue;
    }
    if (readRegex()) {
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

/** Whether the braces that open before `from` are followed by from, as in export { a } from. */
function reExports(all: string[], from: number): boolean {
  // The braces of an export list hold none: stopping at the next one keeps the reading linear.
  let at = from;
  while (at < all.length && all[at] !== "}" && all[at] !== "{") at++;
  return all[at] === "}" && all[at + 1] === "from";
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
    return next === "*" || (next === "{" && reExports(all, i + 2));
  });
}
