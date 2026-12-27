import {
  type Document,
  isMap,
  isScalar,
  isSeq,
  type LineCounter,
  type ParsedNode,
  Scalar,
  visit,
} from "yaml";
import type { Diagnostic, Fix, Severity } from "./diagnostics.js";
import { humanize } from "./naming.js";
import { plainly, plainMissing } from "./plain.js";
import { didYouMean, nearOrNames } from "./suggest.js";

/** A key in a YAML mapping together with its value. */
export interface Entry {
  key: string;
  keyNode: Scalar.Parsed;
  value: ParsedNode | null;
}

/** Something a diagnostic can point at: a YAML node, or nothing (start of file). */
export type At = ParsedNode | Scalar.Parsed | null | undefined;

export type SymbolKind = "model" | "page" | "action" | "query" | "role" | "incoming" | "outgoing";

/** What the list of the names of a kind is a list of. */
const LIST_OF: Record<SymbolKind, string> = {
  model: "models",
  page: "pages",
  action: "actions",
  query: "queries",
  role: "roles",
  incoming: "incoming calls",
  outgoing: "outgoing messages",
};

interface Reference {
  kind: SymbolKind;
  name: string;
  at: At;
  /** What to say when nothing has the name, before a near miss among those there are. */
  hint?: string | undefined;
}

/** Where a name is written: the characters of the scalar that holds it, for a rename to follow. */
export interface NameReference {
  kind: SymbolKind;
  name: string;
  start: number;
  end: number;
}

/** Shared state while parsing one spec file: diagnostics and cross-section symbols. */
/** For text that YAML split: a ", " inside { … } or a ": " anywhere starts a new entry. */
const QUOTE_HINT = `A ", " inside { … } or a ": " inside a text starts a new entry: put the whole text in quotes.`;

/**
 * The code of a name that is refused while what it names is still in the parsed spec: with only
 * these errors the spec reads as a whole (ValidateResult.readable).
 */
export const TAKEN_NAME = "taken-name";

/**
 * What is wrong in the text itself (its shape, its keys, a name that nothing has), so true
 * whatever a field's type turns out to be (ParseContext.unreadField).
 */
const TEXT_CODES: ReadonlySet<string> = new Set([
  "invalid-key",
  "expected-mapping",
  "expected-text",
  "expected-boolean",
  "expected-number",
  "expected-list",
  "unknown-key",
  "moved-key",
  "text-in-spec",
  "not-yet-supported",
  "invalid-name",
  TAKEN_NAME,
  ...(["model", "page", "action", "query", "role", "incoming", "outgoing"] as const).map(
    (kind: SymbolKind) => `unknown-${kind}`,
  ),
]);

export class ParseContext {
  readonly diagnostics: Diagnostic[] = [];
  private readonly symbols = new Map<SymbolKind, Set<string>>();
  private readonly references: Reference[] = [];
  private readonly marks = new Map<string, At>();
  /** Where the plugins' keys start: what a plugin added carries the place of its key. */
  private readonly pluginKeys = new Set<number>();
  /** A language file's texts may be empty: not translated yet (docs/design/languages.md §2). */
  emptyTexts = false;
  /**
   * A field's type cannot be read. That is reported where it is written; what uses the field cannot
   * be judged before it reads, so while this is set only what is wrong in the text itself is said.
   */
  unreadField = false;

  constructor(
    readonly file: string,
    private readonly lines: LineCounter,
  ) {}

  error(at: At, code: string, message: string, hint?: string, plain?: Diagnostic["plain"]): void {
    this.report("error", at, code, message, hint, plain);
  }

  warning(at: At, code: string, message: string, hint?: string): void {
    this.report("warning", at, code, message, hint);
  }

  /** Advice, with the operation that does it (docs/design/advice.md): the app is fine without. */
  note(at: At, code: string, message: string, fix?: Fix, hint?: string): void {
    this.report("note", at, code, message, hint);
    const last = this.diagnostics[this.diagnostics.length - 1];
    if (last && fix) last.fix = fix;
  }

  /** Reports at a character offset, for YAML syntax errors that have no node. */
  errorAtOffset(offset: number, code: string, message: string): void {
    const pos = this.lines.linePos(offset);
    // "description: Works with contacts: deals" is the usual cause.
    const colon = /Nested mappings are not allowed|Implicit keys need to be on a single line/.test(
      message,
    );
    this.diagnostics.push({
      severity: "error",
      code,
      message,
      ...(colon ? { hint: QUOTE_HINT } : {}),
      file: this.file,
      line: pos.line,
      column: pos.col,
    });
  }

  /**
   * Reports what YAML could not read in the file, each error at its own place and in one line.
   * The parser notices a quote left open only where it stops reading, often the end of the file:
   * that one is reported where the quote opens. Parse with `prettyErrors: false`.
   */
  yamlErrors(doc: Pick<Document.Parsed, "errors" | "contents">): void {
    for (const error of doc.errors) {
      const message = error.message.split("\n")[0] ?? "";
      let offset = error.pos[0];
      if (/^Missing closing ["']/.test(message))
        visit(doc.contents, {
          Scalar: (_key, node) => {
            const quoted = node.type === Scalar.QUOTE_DOUBLE || node.type === Scalar.QUOTE_SINGLE;
            if (!quoted || !node.range) return;
            const [start, end] = node.range;
            if (start >= error.pos[0] || end < error.pos[0]) return;
            offset = start;
            return visit.BREAK;
          },
        });
      this.errorAtOffset(offset, "yaml", message);
    }
  }

  /** Records that a model, page, … with this name exists. */
  define(kind: SymbolKind, name: string): void {
    let names = this.symbols.get(kind);
    if (!names) {
      names = new Set();
      this.symbols.set(kind, names);
    }
    names.add(name);
  }

  /** The names defined of a kind; undefined when none is, so the kind goes unchecked. */
  defined(kind: SymbolKind): ReadonlySet<string> | undefined {
    return this.symbols.get(kind);
  }

  /** Records a reference, checked by `checkReferences` once every section is parsed. */
  reference(kind: SymbolKind, name: string, at: At, hint?: string): void {
    this.references.push({ kind, name, at, hint });
  }

  /**
   * Every reference written as a scalar of its own (a key, a list item, a value), with its place
   * in the text: what a rename of a model or a page rewrites (rename.ts). Not those in what a
   * plugin added, which the text does not hold.
   */
  nameReferences(): NameReference[] {
    const found: NameReference[] = [];
    for (const { kind, name, at } of this.references)
      if (isScalar(at) && at.range && !this.pluginKeys.has(at.range[0]))
        found.push({ kind, name, start: at.range[0], end: at.range[1] });
    return found;
  }

  /** Gives a node a plugin added the place of the plugin's key: its problems are reported there. */
  placeAtPlugin(node: { range?: unknown }, key: Scalar.Parsed): void {
    node.range = key.range;
    this.pluginKeys.add(key.range[0]);
  }

  /** Remembers where something was written, for checks that run after parsing. */
  mark(key: string, at: At): void {
    this.marks.set(key, at);
  }

  at(key: string): At {
    return this.marks.get(key);
  }

  /** Reports references to undefined symbols, except those of the `unchecked` kinds. */
  checkReferences(unchecked: SymbolKind[] = []): void {
    for (const { kind, name, at, hint } of this.references) {
      if (unchecked.includes(kind)) continue;
      const names = this.symbols.get(kind) ?? new Set<string>();
      if (!names.has(name)) {
        this.error(
          at,
          `unknown-${kind}`,
          `There is no ${kind} named "${name}".`,
          hint ?? nearOrNames(name, names, LIST_OF[kind]),
          plainly(plainMissing(kind, name, names)),
        );
      }
    }
  }

  private report(
    severity: Severity,
    at: At,
    code: string,
    message: string,
    hint?: string,
    plain?: Diagnostic["plain"],
  ): void {
    if (this.unreadField && !TEXT_CODES.has(code)) return;
    const pos = at?.range ? this.lines.linePos(at.range[0]) : { line: 1, col: 1 };
    this.diagnostics.push({
      severity,
      code,
      message,
      ...(hint === undefined ? {} : { hint }),
      ...(plain === undefined ? {} : { plain }),
      file: this.file,
      line: pos.line,
      column: pos.col,
    });
  }
}

/** Entries of a mapping, or an error if `node` is not one. Keys must be plain strings. */
export function mapEntries(ctx: ParseContext, node: At, what: string): Entry[] | undefined {
  if (!isMap(node)) {
    ctx.error(node, "expected-mapping", `${what} must be a mapping of keys to values.`);
    return undefined;
  }
  const entries: Entry[] = [];
  for (const pair of node.items) {
    const keyNode = pair.key as ParsedNode | null;
    if (!isScalar(keyNode) || typeof keyNode.value !== "string") {
      ctx.error(keyNode, "invalid-key", `Keys in ${what} must be plain names.`);
      continue;
    }
    entries.push({ key: keyNode.value, keyNode, value: pair.value as ParsedNode | null });
  }
  return entries;
}

export interface KeyRules {
  /** Keys allowed in this spec version. */
  allowed: readonly string[];
  /** Keys planned for later spec versions: reported as "not available yet" rather than typos. */
  later?: readonly string[];
  /** Keys holding visible text, which belongs in smithable.content.yml. */
  content?: readonly string[];
  /** What a person calls the thing whose texts these keys are, as a sentence starts with it. */
  textsOf?: string;
  /** Keys that moved to another file: key → where it is said now. */
  moved?: Readonly<Record<string, string>>;
}

/** Reports keys that are not allowed, with a tailored message. Returns the allowed entries. */
export function checkKeys(ctx: ParseContext, entries: Entry[], where: string, rules: KeyRules) {
  const allowed = entries.filter((entry) => rules.allowed.includes(entry.key));
  for (const { key, keyNode } of entries) {
    if (rules.allowed.includes(key)) continue;
    if (rules.later?.includes(key)) {
      ctx.error(
        keyNode,
        "not-yet-supported",
        `"${key}" in ${where} is not available in spec version 0.1 yet.`,
      );
    } else if (rules.moved && Object.hasOwn(rules.moved, key)) {
      ctx.error(
        keyNode,
        "moved-key",
        `"${key}" in ${where} is not in smithable.yml any more: ${rules.moved[key]}`,
      );
    } else if (rules.content?.includes(key)) {
      ctx.error(
        keyNode,
        "text-in-spec",
        `"${key}" in ${where} is visible text, which does not belong in smithable.yml.`,
        "Put visible text in smithable.content.yml. Smithable derives default texts from names.",
      );
    } else {
      ctx.error(
        keyNode,
        "unknown-key",
        `Unknown key "${key}" in ${where}.`,
        // "{ description: Contacts, deals }" makes "deals" a key.
        /\s/.test(key) ? QUOTE_HINT : didYouMean(key, rules.allowed),
        rules.textsOf === undefined
          ? undefined
          : plainly(
              `${rules.textsOf} has no “${humanize(key).toLowerCase()}” text. Quote the words you want changed, or change them under Content.`,
            ),
      );
    }
  }
  return allowed;
}

export function readString(ctx: ParseContext, node: At, what: string): string | undefined {
  if (
    isScalar(node) &&
    typeof node.value === "string" &&
    (node.value.trim() !== "" || ctx.emptyTexts)
  )
    return node.value;
  // A key left with nothing after it, in a language file: not translated yet.
  if (ctx.emptyTexts && isScalar(node) && node.value === null) return "";
  ctx.error(node, "expected-text", `${what} must be a non-empty text.`);
  return undefined;
}

export function readBoolean(ctx: ParseContext, node: At, what: string): boolean | undefined {
  if (isScalar(node) && typeof node.value === "boolean") return node.value;
  ctx.error(node, "expected-boolean", `${what} must be true or false.`);
  return undefined;
}

export function readNumber(ctx: ParseContext, node: At, what: string): number | undefined {
  if (isScalar(node) && typeof node.value === "number") return node.value;
  ctx.error(node, "expected-number", `${what} must be a number.`);
  return undefined;
}

/** A list of plain names, each reported with its own node for precise positions. */
export function readNameList(
  ctx: ParseContext,
  node: At,
  what: string,
): { name: string; at: At }[] {
  if (!isSeq(node)) {
    ctx.error(node, "expected-list", `${what} must be a list, like [a, b].`);
    return [];
  }
  const names: { name: string; at: At }[] = [];
  for (const item of node.items as ParsedNode[]) {
    const name = readString(ctx, item, `Each item in ${what}`);
    if (name !== undefined) names.push({ name, at: item });
  }
  return names;
}

/**
 * A list of roles from smithable.auth.yml, checked once every section is parsed. "owner"
 * (the record's owner) is accepted only where a record is involved.
 */
export function readRoleList(
  ctx: ParseContext,
  node: At,
  what: string,
  allowOwner: boolean,
): string[] {
  return readNameList(ctx, node, what).flatMap(({ name, at }) => {
    if (name === "owner" && !allowOwner) {
      ctx.error(
        at,
        "invalid-role",
        `"owner" does not apply to ${what}: no single record is involved.`,
      );
      return [];
    }
    if (name !== "owner") ctx.reference("role", name, at);
    return [name];
  });
}
