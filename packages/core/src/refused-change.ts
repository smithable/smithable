// What a refused change says (T5276). The checks read the text the change would have made, as if
// the person had written it: their lines are that text's, which is not on disk, and after a removal
// their hints ask for what was taken away again. Here both are said of the change instead.
import { isMap, isSeq, LineCounter, type Node, parseDocument, visit } from "yaml";
import type { Diagnostic } from "./diagnostics.js";

/** The project's files by name: smithable.yml, its companions and its languages. */
export type Texts = Readonly<Record<string, string | undefined>>;

interface Place {
  /** The keys that lead to it; an item of a list is known by what it says, not by its number. */
  id: string;
  start: number;
  end: number;
  /** What stands there; for a key, what it holds. */
  value: unknown;
}

interface FileText {
  lines: LineCounter;
  /** What the whole file says. */
  value: unknown;
  places: Place[];
}

/**
 * A file and the place of everything in it; undefined when there is none, its YAML is torn, or it
 * has an alias, which no file of a project may and which may stand for nothing.
 */
function readFile(text: string | undefined): FileText | undefined {
  if (text === undefined) return undefined;
  const lines = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lines, logLevel: "error" });
  let alias = false;
  visit(doc, {
    Alias() {
      alias = true;
      return visit.BREAK;
    },
  });
  if (doc.errors.length || alias) return undefined;
  const places: Place[] = [];
  const add = (node: Node | null, id: string, value: unknown) => {
    if (node?.range) places.push({ id, start: node.range[0], end: node.range[1], value });
  };
  const walk = (node: Node | null, id: string) => {
    add(node, id, node?.toJS(doc));
    if (isMap<Node, Node | null>(node))
      for (const { key, value } of node.items) {
        const at = `${id}/${JSON.stringify(key.toJS(doc))}`;
        add(key, `${at}:`, value?.toJS(doc));
        walk(value, at);
      }
    if (isSeq<Node>(node)) {
      const seen = new Map<string, number>();
      for (const item of node.items) {
        const says = JSON.stringify(item?.toJS(doc));
        const nth = (seen.get(says) ?? 0) + 1;
        seen.set(says, nth);
        walk(item, `${id}/[${says}#${nth}]`);
      }
    }
  };
  walk(doc.contents, "");
  return { lines, value: doc.toJS(), places };
}

/** The smallest thing at a problem's place; the start of a file stands for the whole of it. */
function placeOf({ lines, value, places }: FileText, { line, column }: Diagnostic) {
  const first = lines.lineStarts[line - 1];
  if (first === undefined) return undefined;
  const start = first + column - 1;
  if (start === 0) return { id: "", start, end: 0, value };
  return (
    places
      // At its start, or inside a text; a key left with nothing after it holds no characters.
      .filter(
        (p) =>
          p.start === start || (typeof p.value !== "object" && p.start <= start && start < p.end),
      )
      .reduce<Place | undefined>(
        (best, p) => (best && best.end - best.start < p.end - p.start ? best : p),
        undefined,
      )
  );
}

/** Whether something of what was there is not there now. */
function lacks(now: unknown, was: unknown): boolean {
  if (was === null || was === undefined) return false;
  if (Array.isArray(was))
    return !Array.isArray(now) || was.some((w) => !now.some((n) => !lacks(n, w)));
  if (typeof was !== "object") return now !== was;
  return (
    typeof now !== "object" ||
    now === null ||
    Object.entries(was).some(
      ([k, v]) => !Object.hasOwn(now, k) || lacks((now as Record<string, unknown>)[k], v),
    )
  );
}

/**
 * Where a problem of the edited texts stands in the texts of before: whether the change wrote what
 * is there, and its line and column in the old text when that has it.
 */
function comparer(edited: Texts, before: Texts) {
  const reader = (texts: Texts) => {
    const read = new Map<string, FileText | undefined>();
    return (file: string) => {
      if (!read.has(file)) read.set(file, readFile(texts[file]));
      return read.get(file);
    };
  };
  const [now, was] = [reader(edited), reader(before)];
  const compare = (d: Diagnostic): { wrote: boolean; line?: number; column?: number } => {
    if (edited[d.file] === before[d.file]) return { wrote: false, line: d.line, column: d.column };
    const [after, old] = [now(d.file), was(d.file)];
    const place = after && placeOf(after, d);
    if (!old || !place) return { wrote: true };
    // A problem of the whole file is at its start, in either text.
    if (place.id === "" && place.start === 0)
      return { wrote: lacks(old.value, place.value), line: 1, column: 1 };
    const there = old.places.find((p) => p.id === place.id);
    if (!there || lacks(there.value, place.value)) return { wrote: true };
    const within = (after.lines.lineStarts[d.line - 1] ?? 0) + d.column - 1 - place.start;
    const { line, col } = old.lines.linePos(there.start + within);
    return { wrote: false, line, column: col };
  };
  const takesAway = () =>
    Object.keys(before).some(
      (file) => edited[file] !== before[file] && lacks(now(file)?.value, was(file)?.value),
    );
  return { compare, takesAway };
}

/**
 * The problems with the lines of the files on disk; one in what the change would write keeps its
 * line in that text and is marked `changed`. In a file given anew as a whole (`whole`) the lines
 * stay those of the text given, which is what the person has before them.
 */
export function onDisk(
  problems: Diagnostic[],
  edited: Texts,
  disk: Texts,
  whole?: string,
): Diagnostic[] {
  const { compare } = comparer(edited, disk);
  return problems.map((d) => {
    if (d.file === whole) {
      const said = (texts: Texts) => texts[d.file]?.split("\n")[d.line - 1];
      return said(edited) === said(disk) ? d : { ...d, changed: true };
    }
    const { line, column } = compare(d);
    return line && column ? { ...d, line, column } : { ...d, changed: true };
  });
}

const NEAR = /(?:^| )Did you mean "([^"]+)"\?$/;

/**
 * The problems without the hints that would undo the change. When it takes something away, a
 * problem in what it did not write is that this still needs what went: that text was right, so a
 * near name or advice to add something is no help. A near name the change itself brought is.
 */
export function withoutUndoing(problems: Diagnostic[], edited: Texts, before: Texts): Diagnostic[] {
  const { compare, takesAway } = comparer(edited, before);
  if (!takesAway()) return problems;
  return problems.map((d) => {
    // Some problems end with the near name, instead of having it as their hint.
    const near = NEAR.exec(d.hint ?? d.message)?.[1];
    const brought = near && !Object.values(before).some((text) => text?.includes(near));
    // What still uses a kind that went (kind-still-used.ts) is told of the change already.
    const told = d.code === "kind-still-used";
    if (told || brought || !(d.hint || near) || compare(d).wrote) return d;
    const { hint: _, ...rest } = d;
    return { ...rest, message: d.message.replace(NEAR, "") };
  });
}
