// Text the generator writes into an app's code: escaping, import lines and literals.

/** Text as a template literal's own part, exactly: backticks, backslashes and `${` kept literal. */
export const templateText = (text: string) =>
  text.replace(/[\\`]/g, "\\$&").replace(/\$\{/g, "\\${");

/** Text inside a double-quoted string in generated code, exactly: escaped as JSON escapes it. */
export const quotedText = (text: string) => JSON.stringify(text).slice(1, -1);

/** Text inside a single-quoted SQL string in a generated template literal, exactly. */
export const sqlText = (text: string) => templateText(text.replace(/'/g, "''"));

/**
 * Text from the spec as a comment's line: it cannot end the comment (a star and a slash) or the
 * line (line breaks, U+2028, U+2029 and U+0085 among them), and control and bidirectional-override
 * characters go, and an @ cannot start a pragma. For prose a developer reads; elsewhere in code,
 * `inert`.
 */
export function commentText(text: string): string {
  return (
    text
      .replace(/[\r\n\u2028\u2029\u0085]+/g, " ")
      .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, "")
      .replace(/\*\//g, "* /")
      // A pragma (@jsxImportSource, @ts-nocheck) in a comment is an instruction to the build.
      .replace(/@/g, "\uff20")
  );
}

/**
 * Text from the spec made inert where a generator writes it raw into the app's code: in a comment,
 * a quoted string, a template literal or JSX text it stays text. Line breaks (U+2028, U+2029 and
 * U+0085 too) become spaces; control and bidirectional-override characters go; the characters
 * that end a comment, a string or a template literal, open JSX or start a pragma (@) become
 * look-alikes. Where the
 * exact text matters (what the app shows) it is written with JSON.stringify instead.
 */
export function inert(text: string): string {
  return text
    .replace(/[\r\n\u2028\u2029\u0085]+/g, " ")
    .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, "")
    .replace(/\*\//g, "* /")
    .replace(/\\/g, "\u2216")
    .replace(/"/g, "\u201d")
    .replace(/'/g, "\u2019")
    .replace(/`/g, "\u02bc")
    .replace(/\{/g, "(")
    .replace(/\}/g, ")")
    .replace(/</g, "\u2039")
    .replace(/>/g, "\u203a")
    .replace(/@/g, "\uff20");
}

/** Code without its block comments and the lines that are only a comment, read once from start to end. */
export function withoutComments(text: string): string {
  let out = "";
  let at = 0;
  for (;;) {
    const open = text.indexOf("/*", at);
    const close = open < 0 ? -1 : text.indexOf("*/", open + 2);
    if (close < 0) break;
    out += text.slice(at, open);
    at = close + 2;
  }
  return (out + text.slice(at))
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("//"))
    .join("\n");
}

/**
 * `text` without the named imports it never uses: a generated module imports what its owner's
 * kind may need (kit/access's personOf, addressOf, addressOwner; kit/model's fits) and what a
 * record's links or an action's input ask for (and, inArray; AccessDenied), and keeps only
 * what its body names, so the app's type-check (noUnusedLocals) stays clean.
 */
export function dropUnused(text: string, names: string[]): string {
  let out = text;
  // Names are counted in code only: a comment naming one keeps no import. Dropping one name's
  // import leaves the others' counts as they were, so the code is read once, and only if needed.
  let code: string | undefined;
  for (const name of names) {
    if (!out.includes(name)) continue;
    code ??= withoutComments(text);
    if ((code.match(new RegExp(`\\b${name}\\b`, "g"))?.length ?? 0) !== 1) continue;
    out = out
      .replace(
        new RegExp(`^(import \\{[^}]*?)\\b${name}, ([^}]*\\} from .*)$`, "m"),
        (_, a, b) => `${a}${b}`,
      )
      .replace(
        new RegExp(`^(import \\{[^}]*?), ${name}( \\} from .*)$`, "m"),
        (_, a, b) => `${a}${b}`,
      )
      .replace(new RegExp(`^import \\{ ${name} \\} from .*\\n`, "m"), "");
  }
  return out;
}

/**
 * `text` without any named import its code never names: what a generated file imports for a part the
 * spec may leave out. A property (`.max`), a key (`max:`) and the string "max" are not the import;
 * anything else that spells it is taken for a use, so an import in doubt stays. Strings, patterns and
 * comments go whole, read once from start to end, so none opens inside another: a label may hold
 * a slash and a star. One that holds "${" may be part of a template string, and is read as code.
 */
export function dropUnusedImports(text: string): string {
  const named = /^import (type )?\{([^}]*)\} from ("[^"\n]*");\n/gm;
  const used = wordsUsed(text.replace(named, ""));
  return text.replace(named, (line, type: string | undefined, list: string, from: string) => {
    const names = list
      .split(",")
      .map((n) => n.trim())
      .filter(Boolean);
    const kept = names.filter((n) => used.has(n.replace(/^type /, "").replace(/^.* as /, "")));
    if (kept.length === names.length) return line;
    return kept.length ? `import ${type ?? ""}{ ${kept.join(", ")} } from ${from};\n` : "";
  });
}

/** The words a code uses, as dropUnusedImports says. */
function wordsUsed(text: string): Set<string> {
  const code = text
    .replace(
      /"(?:[^"\\\n]|\\.)*"|(?<=[(,=:?+[]\s*)(?:'(?:[^'\\\n]|\\.)*'|\/(?![*/])(?:[^/\\\n[]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\/)|(?:^|(?<=[;,{}()[\]]))[ \t]*\/\/.*|\/\*[\s\S]*?\*\//gm,
      (skipped) => (skipped.includes("${") ? skipped : " "),
    )
    .replace(/(?<!\.)\.[A-Za-z_$][\w$]*/g, "")
    .replace(/([{,]\s*)[\w$]+:/g, "$1");
  return new Set(code.match(/[\w$]+/g));
}

/**
 * The kit's address checks (kit/params.ts) that a route's code uses, to import exactly those:
 * a route checks its address and its query without a validation library, which would otherwise
 * be in every first page.
 */
export function paramsUsed(code: string): string[] {
  return [
    ...(code.includes("(s: Search)") ? ["type Search"] : []),
    ...["count", "listQuery", "oneOf", "optional", "shaped", "text"].filter((name) =>
      new RegExp(`(?<![.\\w])${name}\\(|\\(${name}\\)`).test(code),
    ),
  ];
}

/** Text placed deeper in generated code: every line after the first gets `spaces` more. */
export function indent(text: string, spaces: number): string {
  return text.split("\n").join(`\n${" ".repeat(spaces)}`);
}

/**
 * A text as a JSX attribute's value: a plain one as a string, as always; one with quotes, a
 * backslash or a line break in braces, since an attribute string keeps escapes as written.
 */
export function attr(value: string): string {
  const json = JSON.stringify(value);
  return json.includes("\\") ? `{${json}}` : json;
}

/** Import lines collected per module, merged and in first-use order. */
export function importList() {
  const modules = new Map<string, Set<string>>();
  return {
    add(module: string, ...names: string[]) {
      const set = modules.get(module) ?? new Set<string>();
      for (const name of names) set.add(name);
      modules.set(module, set);
      return this;
    },
    /** A namespace import ("* as schema") gets a line of its own. */
    render(): string {
      return [...modules]
        .map(([m, all]) => {
          const spaces = [...all].filter((name) => name.startsWith("* as "));
          const named = [...all].filter((name) => !name.startsWith("* as "));
          return [
            ...spaces.map((name) => `import ${name} from "${m}";\n`),
            ...(named.length ? [`import { ${named.join(", ")} } from "${m}";\n`] : []),
          ].join("");
        })
        .join("");
    },
    names(): Set<string> {
      return new Set([...modules.values()].flatMap((names) => [...names]));
    },
    /** Adds another list's imports, e.g. to put a route and its component in one file. */
    merge(other: { entries(): [string, Set<string>][] }) {
      for (const [module, names] of other.entries()) this.add(module, ...names);
      return this;
    },
    entries(): [string, Set<string>][] {
      return [...modules];
    },
  };
}

/** What a file calls each part of the project's own by: a custom query, a component. */
export type Called = (name: string) => string;

/**
 * Writes a file that imports parts of the project's own, each by its name; one the file has another
 * use for (a table, a variable, what it imports) as `<name>_query` or `<name>_own`, since no name in
 * the spec has a "_".
 */
export function withOwnNames<T>(
  names: string[],
  kind: "query" | "own",
  write: (called: Called) => T,
  codeOf: (written: T) => string,
): T {
  if (!names.length) return write((name) => name);
  // Not its own import, an attribute of a tag (`label="…"`) or the words of an import and a type.
  const others = wordsUsed(
    codeOf(write((name) => `${name}_${kind}`)).replace(
      /\b(\w+) as \1_(?:query|own)\b|\b\w+=(?=["{])|\bfrom(?= ")|\b(?:as|type)(?= \w)/g,
      "",
    ),
  );
  // Added to a file that reads them once it is written (pagesImported).
  for (const name of ["pageUi", "pageHead"]) others.add(name);
  return write((name) => (others.has(name) ? `${name}_${kind}` : name));
}

/** A part of the project's own as its import names it. */
export const importedAs = (name: string, called: Called): string =>
  called(name) === name ? name : `${name} as ${called(name)}`;

/** Code written as is inside a literal (a function, a reference), not as data. */
class Code {
  constructor(readonly text: string) {}
}

export const code = (text: string) => new Code(text);

/**
 * A value read each time it is asked for, written as a getter: a text in the language now
 * (languages.md §4), `get label() { return tx("Customer"); }`.
 */
export class Getter {
  constructor(readonly text: string) {}
}

const key = (k: string) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k));

/**
 * A value's one-line form, or undefined when it or a part of it does not fit one line of 80:
 * found without the multi-line forms, so deep data costs no more than its size.
 */
function inline(value: unknown): string | undefined {
  if (value instanceof Code) return value.text.includes("\n") ? undefined : value.text;
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  const parts: string[] = [];
  if (Array.isArray(value)) {
    for (const v of value) {
      const one = inline(v);
      // An undefined item is written as nothing, as join writes it.
      if (one === undefined && typeof v === "object") return undefined;
      parts.push(one ?? "");
    }
  } else {
    for (const [k, v] of Object.entries(value)) {
      if (v === undefined) continue;
      if (v instanceof Getter) parts.push(`get ${key(k)}() { return ${v.text}; }`);
      else {
        const one = inline(v);
        if (one === undefined && typeof v === "object") return undefined;
        parts.push(`${key(k)}: ${one}`);
      }
    }
  }
  const out = Array.isArray(value) ? `[${parts.join(", ")}]` : `{ ${parts.join(", ")} }`;
  return out.length <= 80 && !out.includes("\n") ? out : undefined;
}

/** A TypeScript literal for plain data, formatted like Biome would. */
export function literal(value: unknown, indent = ""): string {
  if (value instanceof Code) return value.text;
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  const one = inline(value);
  if (one !== undefined) return one;
  const inner = `${indent}  `;
  if (Array.isArray(value))
    return `[\n${value.map((v) => `${inner}${literal(v, inner)},`).join("\n")}\n${indent}]`;
  const entry = ([k, v]: [string, unknown]) =>
    v instanceof Getter
      ? `get ${key(k)}() { return ${v.text}; }`
      : `${key(k)}: ${literal(v, inner)}`;
  return `{\n${Object.entries(value)
    .filter(([, v]) => v !== undefined)
    .map((e) => `${inner}${entry(e)},`)
    .join("\n")}\n${indent}}`;
}
