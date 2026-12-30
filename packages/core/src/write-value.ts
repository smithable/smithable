// Writes a changed value into a section only where it differs (docs/design/plugin-version-and-follow.md
// §3, point 3): a changed text in its place, a renamed key as a rename, a list item as an item.
// Writing the section anew would lose the comments in it.
import {
  type Document,
  isMap,
  isScalar,
  isSeq,
  type Pair,
  type ParsedNode,
  parseDocument,
  type YAMLMap,
  type YAMLSeq,
} from "yaml";
import { EditError, flow, scalar, type YamlEditor, type YamlValue } from "./edit.js";

type Obj = { [key: string]: YamlValue };
type Path = readonly (string | number)[];
type Entry = Pair<ParsedNode, ParsedNode | null>;
type Collection = YAMLMap.Parsed | YAMLSeq.Parsed;

/**
 * Makes `value` the value at `path`, which must exist, leaving every entry that is the same as it
 * stands. A comment on the line of a changed entry stays. One on the line of a removed entry goes
 * with it, and so do the comment lines right above a removed key, as with YamlEditor's `remove`.
 * The order of a mapping's keys is not a difference: a new key goes last. When the value cannot be
 * written so that the document reads back as asked, it throws an EditError and changes nothing.
 */
export function writeValue(yaml: YamlEditor, path: readonly string[], value: YamlValue): void {
  const writer = new ValueWriter(yaml.text);
  const before = writer.read();
  writer.write(path, value);
  if (!changedOnly(before, writer.read(), path, value))
    throw new EditError(`Could not write the new value at ${path.join(".")}.`);
  if (writer.text !== yaml.text) yaml.replaceAll(writer.text);
}

class ValueWriter {
  private doc!: Document.Parsed;

  constructor(public text: string) {
    this.parse();
  }

  read(): unknown {
    try {
      return this.doc.toJS();
    } catch (error) {
      // An alias whose anchor went with a removed entry.
      throw new EditError(`Edit produced invalid YAML: ${(error as Error).message}`);
    }
  }

  write(path: Path, value: YamlValue): void {
    const node = this.at(path);
    const old = node ? node.toJS(this.doc) : null;
    if (same(old, value)) return;
    // An empty collection has no entry to go by, so to or from one the whole is written.
    const entries = isMap(node) || isSeq(node) ? node.items.length : 0;
    const some = entries > 0 && Object.keys(Object(value)).length > 0;
    if (some && isMap(node) && isObj(old) && isObj(value) && this.bracketed(node))
      this.writeMap(path, old, value);
    else if (some && isSeq(node) && Array.isArray(old) && Array.isArray(value))
      this.writeList(path, old, value);
    else this.replace(path, value);
  }

  private writeMap(path: Path, old: Obj, value: Obj): void {
    const renames = renamedKeys(old, value);
    for (const [from, to] of renames) this.rename([...path, from], to);
    const kept = new Set(Object.keys(old).map((key) => renames.get(key) ?? key));
    for (const [key, next] of Object.entries(value))
      if (kept.has(key)) this.write([...path, key], next);
      else this.insert(path, Number.POSITIVE_INFINITY, next, key);
    // Last, so that the mapping is never empty on the way.
    for (const key of kept) if (!Object.hasOwn(value, key)) this.remove([...path, key]);
  }

  private writeList(path: Path, old: YamlValue[], value: YamlValue[]): void {
    // From the end, so that the places before an edit still hold.
    for (const [from, to] of alignment(old, value).reverse()) {
      const next = value[to] as YamlValue;
      if (from.paired) this.write([...path, from.index], next);
      else if (to >= 0) this.insert(path, from.index, next);
      else this.remove([...path, from.index]);
    }
  }

  private rename(path: Path, name: string): void {
    const { key } = this.entry(path);
    const quoted = /^["']/.test(this.text.slice(key.range[0]));
    this.splice(key.range[0], key.range[1], quoted ? JSON.stringify(name) : flow(name));
  }

  /** Writes a value in the place of the whole one at `path`. */
  private replace(path: Path, value: YamlValue): void {
    const parent = this.parent(path);
    const node = this.at(path);
    const mark = this.mark(path);
    const start = node && !isEmpty(node) ? node.range[0] : undefined;
    const block = isObj(value) && Object.keys(value).length > 0 && !parent.flow;
    if (mark === undefined || (start === undefined && parent.flow)) {
      // { key } or { key: }: there is no text to replace.
      const at = mark ?? this.entry(path).key.range[1];
      this.splice(at, at, `${mark === undefined ? ":" : ""} ${inline(value)}`);
      return;
    }
    const line = this.lineEnd(mark);
    const nested = isBlockCollection(node);
    if (start !== undefined && !block && !nested && (parent.flow || start < line)) {
      this.splice(start, this.end(node as ParsedNode), inline(value));
      return;
    }
    // The comment that stays: on the key's own line, or after a value that is on that line.
    const below = start === undefined || start > line;
    const end = start === undefined ? mark : this.end(node as ParsedNode);
    const comment = nested && !below ? "" : this.comment(below ? mark : end);
    const column = this.column(path);
    const text = !block
      ? ` ${inline(value)}${comment}`
      : typeof path.at(-1) === "number" && !comment
        ? ` ${lines(value, column + 2).trimStart()}`
        : `${comment}\n${lines(value, column + 2)}`;
    this.splice(mark, this.lineEnd(end), text);
  }

  /** Adds an item before place `index` of a collection that has one, or a key after its last. */
  private insert(path: Path, index: number, value: YamlValue, key?: string): void {
    const node = this.at(path) as Collection;
    const count = node.items.length;
    if (node.flow) {
      const text = key === undefined ? inline(value) : `${flow(key)}: ${inline(value)}`;
      this.insertInFlow(node, path, index, text);
      return;
    }
    const place = Math.min(index, count - 1);
    const at = this.start(this.child(path, place));
    const column = at - this.lineStart(at);
    const indent = " ".repeat(column);
    const text =
      key !== undefined
        ? lines({ [key]: value }, column).trimStart()
        : isObj(value) && Object.keys(value).length
          ? `- ${lines(value, column + 2).trimStart()}`
          : `- ${inline(value)}`;
    if (index >= count) {
      const end = this.lineEnd(this.entryEnd(this.child(path, place)));
      this.splice(end, end, `\n${indent}${text}`);
    } else if (this.isFirstOnLine(at)) {
      const top = this.commentsAbove(at);
      this.splice(top, top, `${indent}${text}\n`);
    } else this.splice(at, at, `${text}\n${indent}`);
  }

  private insertInFlow(node: Collection, path: Path, index: number, text: string): void {
    const place = Math.min(index, node.items.length - 1);
    const at = this.start(this.child(path, place));
    const own = this.isFirstOnLine(at);
    const newLine = `\n${" ".repeat(at - this.lineStart(at))}`;
    if (index < node.items.length) {
      this.splice(at, at, `${text},${own ? newLine : " "}`);
      return;
    }
    const end = this.entryEnd(this.child(path, place));
    const comma = /^(?:\s|#.*\n)*,/.exec(this.text.slice(end))?.[0];
    const from = end + (comma?.length ?? 0);
    const line = this.lineEnd(from);
    // On a line of its own when the last entry has one, after that entry's comment.
    if (own && line < node.range[1]) {
      const rest = this.text.slice(from, line);
      const lead = comma ? "" : ",";
      this.splice(from, line, `${lead}${rest}${newLine}${text}${comma ? "," : ""}`);
    } else this.splice(from, from, `${comma ? "" : ","}${own ? newLine : " "}${text}`);
  }

  /** Removes an entry of a collection that has another. */
  private remove(path: Path): void {
    const parent = this.parent(path);
    const at = this.start(path);
    const end = this.entryEnd(path);
    const top = typeof path.at(-1) === "string" ? this.commentsAbove(at) : this.lineStart(at);
    if (!parent.flow) {
      const next = Math.min(this.lineEnd(end) + 1, this.text.length);
      if (this.isFirstOnLine(at)) this.splice(top, next, "");
      // After a list's "- ": what follows in the item moves up to it.
      else this.splice(at, next + (/^\s*/.exec(this.text.slice(next))?.[0].length ?? 0), "");
      return;
    }
    const items: readonly unknown[] = parent.items;
    const place = items.indexOf(isMap(parent) ? this.entry(path) : this.at(path));
    const last = place === parent.items.length - 1;
    const alone = /^[ \t]*(,?)[ \t]*(?:#.*)?\n/.exec(this.text.slice(end));
    if (alone && (alone[1] || last) && this.isFirstOnLine(at)) {
      this.splice(top, end + alone[0].length, "");
      return;
    }
    const after = /^\s*,[ \t]*/.exec(this.text.slice(end));
    if (after) {
      const next = end + after[0].length;
      // A comment needs a space before it.
      const space = this.text[next] === "#" && /\S/.test(this.text[at - 1] ?? "") ? " " : "";
      this.splice(at, next, space);
      return;
    }
    // The last: the comma before it goes too, unless a comment stands between them.
    const before = this.entryEnd(this.child(path.slice(0, -1), place - 1));
    this.splice(/^\s*,\s*$/.test(this.text.slice(before, at)) ? before : at, end, "");
  }

  /** The path of the entry in place `index` of the collection at `path`. */
  private child(path: Path, index: number): Path {
    const node = this.at(path);
    return [...path, isMap(node) ? keyName((node.items[index] as Entry).key) : index];
  }

  private at(path: Path): ParsedNode | null {
    if (!path.length) return this.doc.contents;
    const key = path.at(-1);
    return typeof key === "number"
      ? ((this.parent(path) as YAMLSeq.Parsed).items[key] as ParsedNode)
      : this.entry(path).value;
  }

  private parent(path: Path): Collection {
    const parent = this.at(path.slice(0, -1));
    if (isMap(parent) || isSeq(parent)) return parent as Collection;
    throw new EditError(`Nothing at ${path.join(".")}.`);
  }

  private entry(path: Path): Entry {
    const parent = this.parent(path);
    const found = isMap(parent) && parent.items.find((p) => keyName(p.key) === path.at(-1));
    if (!found) throw new EditError(`Nothing at ${path.join(".")}.`);
    return found as Entry;
  }

  /** Right after the ":" or "-" that an entry's value follows; undefined where there is none. */
  private mark(path: Path): number | undefined {
    const key = path.at(-1);
    if (typeof key === "string") {
      const token = this.entry(path).srcToken?.sep?.find((t) => t.type === "map-value-ind");
      return token && token.offset + 1;
    }
    const parent = this.parent(path) as YAMLSeq.Parsed;
    return parent.flow ? this.at(path)?.range[0] : afterDash(parent, key as number);
  }

  /** Where an entry begins: its key, its dash, or in a flow list the item itself. */
  private start(path: Path): number {
    if (typeof path.at(-1) === "string") return this.entry(path).key.range[0];
    const mark = this.mark(path) as number;
    return this.parent(path).flow ? mark : mark - 1;
  }

  private entryEnd(path: Path): number {
    const node = this.at(path);
    if (node && !isEmpty(node)) return this.end(node);
    return this.mark(path) ?? this.entry(path).key.range[1];
  }

  /** Where a node's text ends, without the line breaks and comments a block's range runs on over. */
  private end(node: ParsedNode): number {
    if (isBlockCollection(node)) {
      const last = node.items.at(-1) as Entry | ParsedNode;
      if (!("key" in last))
        return isEmpty(last)
          ? afterDash(node as YAMLSeq.Parsed, node.items.length - 1)
          : this.end(last);
      if (last.value && !isEmpty(last.value)) return this.end(last.value);
      const mark = last.srcToken?.sep?.find((t) => t.type === "map-value-ind");
      return mark ? mark.offset + 1 : last.key.range[1];
    }
    const [start, stop] = node.range;
    const text = this.text.slice(start, stop);
    // A text kept with its last line breaks (|+) ends with them.
    if (/^[|>]\d?\+/.test(text)) return text.endsWith("\n") ? stop - 1 : stop;
    return start + text.trimEnd().length;
  }

  /** Whether a mapping has a text of its own to add to; a: 1 as an item of [ … ] has not. */
  private bracketed(node: YAMLMap.Parsed): boolean {
    return !node.flow || this.text[node.range[0]] === "{";
  }

  /** The comment on the rest of a line, with the space before it. */
  private comment(offset: number): string {
    return /\s+#.*$/.exec(this.text.slice(offset, this.lineEnd(offset)))?.[0] ?? "";
  }

  /** The start of the line, or of the comment lines right above it at the same indent. */
  private commentsAbove(offset: number): number {
    let start = this.lineStart(offset);
    const indent = offset - start;
    while (start > 0) {
      const above = this.lineStart(start - 1);
      if (this.text.slice(above, start).search(/\S/) !== indent) break;
      if (this.text[above + indent] !== "#") break;
      start = above;
    }
    return start;
  }

  private column(path: Path): number {
    const at = this.start(path);
    return at - this.lineStart(at);
  }

  private isFirstOnLine(offset: number): boolean {
    return this.text.slice(this.lineStart(offset), offset).trim() === "";
  }

  private lineStart(offset: number): number {
    return offset === 0 ? 0 : this.text.lastIndexOf("\n", offset - 1) + 1;
  }

  private lineEnd(offset: number): number {
    const end = this.text.indexOf("\n", offset);
    return end === -1 ? this.text.length : end;
  }

  private splice(start: number, end: number, insert: string): void {
    this.text = this.text.slice(0, start) + insert + this.text.slice(end);
    this.parse();
  }

  private parse(): void {
    this.doc = parseDocument(this.text, { keepSourceTokens: true });
    const [error] = this.doc.errors;
    if (error) throw new EditError(`Edit produced invalid YAML: ${error.message}`);
  }
}

/**
 * The keys of `old` that have another name in `value`: first one with the same value, nearest its
 * old place, then one in the same place of as many keys.
 */
function renamedKeys(old: Obj, value: Obj): Map<string, string> {
  const was = Object.keys(old);
  const is = Object.keys(value);
  const came = new Set(is.filter((key) => !Object.hasOwn(old, key)));
  const gone = was.filter((key) => !Object.hasOwn(value, key));
  const renames = new Map<string, string>();
  const take = (from: string, to: string | undefined) => {
    if (to !== undefined && came.delete(to)) renames.set(from, to);
  };
  const away = (from: string, to: string) => Math.abs(is.indexOf(to) - was.indexOf(from));
  for (const from of gone) {
    const equal = [...came].filter((to) => same(old[from], value[to]));
    take(from, equal.sort((a, b) => away(from, a) - away(from, b))[0]);
  }
  if (was.length === is.length)
    for (const from of gone) if (!renames.has(from)) take(from, is[was.indexOf(from)]);
  return renames;
}

/**
 * What becomes of a list, in order: an item of `old` paired with one of `value`, one that goes
 * (-1), or a new one that comes before the item at that index. Equal items are paired first, and
 * between them the others in turn.
 */
function alignment(
  old: YamlValue[],
  value: YamlValue[],
): [from: { index: number; paired: boolean }, to: number][] {
  // The longest run of equal items from each pair of places on.
  const longest = Array.from({ length: old.length + 1 }, () =>
    Array<number>(value.length + 1).fill(0),
  );
  const at = (i: number, j: number) => longest[i]?.[j] ?? 0;
  for (let i = old.length - 1; i >= 0; i--)
    for (let j = value.length - 1; j >= 0; j--)
      (longest[i] as number[])[j] = same(old[i], value[j])
        ? at(i + 1, j + 1) + 1
        : Math.max(at(i + 1, j), at(i, j + 1));
  const steps: [{ index: number; paired: boolean }, number][] = [];
  let i = 0;
  let j = 0;
  while (i < old.length || j < value.length) {
    // The next pair of equal items; without one, the ends.
    let a = i;
    let b = j;
    while (at(a, b) && !same(old[a], value[b])) at(a + 1, b) === at(a, b) ? a++ : b++;
    const equal = at(a, b) > 0;
    if (!equal) [a, b] = [old.length, value.length];
    while (i < a || j < b) {
      if (i < a && j < b) steps.push([{ index: i++, paired: true }, j++]);
      else if (i < a) steps.push([{ index: i++, paired: false }, -1]);
      else steps.push([{ index: i, paired: false }, j++]);
    }
    if (equal) steps.push([{ index: i++, paired: true }, j++]);
  }
  return steps;
}

/** Whether `after` is `before` with `value` at `path` and nothing else changed (as an anchor's other uses would be). */
function changedOnly(before: unknown, after: unknown, path: Path, value: YamlValue): boolean {
  const [key, ...rest] = path;
  if (key === undefined) return same(after, value);
  if (!isObj(before) || !isObj(after)) return false;
  const keys = Object.keys(before);
  return (
    keys.length === Object.keys(after).length &&
    keys.every(
      (k) =>
        Object.hasOwn(after, k) &&
        (k === key ? changedOnly(before[k], after[k], rest, value) : same(before[k], after[k])),
    )
  );
}

/** Whether two values are the same, whatever the order of their keys. */
function same(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((item, i) => same(item, b[i]));
  if (!isObj(a) || !isObj(b)) return Object.is(a, b);
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && same(a[key], b[key]))
  );
}

function isObj(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isBlockCollection(node: ParsedNode | null): node is Collection {
  return (isMap(node) || isSeq(node)) && !node.flow;
}

/** Right after the "-" of a block list's item. */
function afterDash(list: YAMLSeq.Parsed, index: number): number {
  const items = list.srcToken?.type === "block-seq" ? list.srcToken.items : [];
  const dashes = items.flatMap((i) => i.start.filter((t) => t.type === "seq-item-ind"));
  return (dashes[index]?.offset ?? list.range[0]) + 1;
}

/** Whether a value is left out ("key:"), so that there is no text where the parser puts it. */
function isEmpty(node: ParsedNode): boolean {
  return isScalar(node) && node.range[0] === node.range[1];
}

/** A key as it is named in the value read from the document. */
function keyName(key: ParsedNode): string {
  return isScalar(key) ? String(key.value ?? "") : key.toString();
}

/** A value on one line. */
function inline(value: YamlValue): string {
  if (Array.isArray(value)) return `[${value.map(inline).join(", ")}]`;
  if (!isObj(value)) return flow(value);
  const entries = Object.entries(value).map(([k, v]) => `${flow(k)}: ${inline(v)}`);
  return entries.length ? `{ ${entries.join(", ")} }` : "{}";
}

/** A mapping's entries as lines at an indent. */
function lines(value: Obj, indent: number): string {
  return Object.entries(value)
    .map(([k, v]) => `${" ".repeat(indent)}${flow(k)}:${afterKey(v, indent + 2)}`)
    .join("\n");
}

function afterKey(value: YamlValue, indent: number): string {
  if (isObj(value) && Object.keys(value).length) return `\n${lines(value, indent)}`;
  // Outside brackets a text needs no quotes for its commas.
  return ` ${typeof value === "object" && value !== null ? inline(value) : scalar(value)}`;
}
