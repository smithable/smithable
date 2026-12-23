// The code written for the project's own actions and queries, which follows an operation that
// removes or renames one (the effects of core's sections/written-code.ts): the files go or move in
// the same change, so undo brings them back.
import { lstatSync, readdirSync, realpathSync } from "node:fs";
import { basename, join } from "node:path";
import { type Effect, pascal, renamedPath } from "@smithable/core";
import { ownFiles } from "./custom-code.js";
import { hashFile, readRecord } from "./generate.js";
import { treeText } from "./secrets.js";
import { isNode, moduleOf, type Node, nodes, program } from "./surface-check.js";
import type { TreeChange } from "./tree-files.js";

const CODE = /^[a-z][a-z0-9-]*(?:\.test)?\.ts$/;

/** The files that hold written code: every one but a stub that is as Smithable made it. */
export function writtenCode(dir: string): string[] {
  const files = ["src/custom/actions", "src/custom/queries"].flatMap((folder) => {
    const path = join(dir, folder);
    // A folder that is a link leads out of the project: nothing in it is taken or moved.
    return lstatSync(path, { throwIfNoEntry: false })?.isDirectory() &&
      realpathSync(path) === join(realpathSync(dir), folder)
      ? readdirSync(path, { withFileTypes: true })
          .filter((entry) => entry.isFile() && CODE.test(entry.name))
          .map((entry) => `${folder}/${entry.name}`)
      : [];
  });
  if (!files.length) return [];
  const stubs = readRecord(dir).contractStubs ?? {};
  return files.filter((path) => hashFile(join(dir, path)) !== stubs[path]).sort();
}

export interface CodeMove {
  changes: TreeChange[];
  /** The files removed or moved, by the path they had. */
  gone: string[];
  /** Where each moved file went. */
  moved: Map<string, string>;
}

/** What a change's effects do to the written code, or why it cannot be done. */
export function moveCode(dir: string, effects: readonly Effect[]): CodeMove | string {
  // Several steps of one change: each file by the path it has now, with where it came from.
  const now = new Map<string, { from: string; text: string }>();
  const gone = new Set<string>();
  for (const effect of effects) {
    if (!("code" in effect) || !effect.code) continue;
    for (const path of effect.code) {
      const file = now.get(path) ?? { from: path, text: treeText(join(dir, path)) };
      now.delete(path);
      gone.add(file.from);
      if (!("to" in effect)) continue;
      const text = renamedCode(path, file.text, effect);
      if (text === undefined)
        return `${path} could not follow the new name "${effect.to}": it cannot be read as TypeScript, or uses that name already. Put it right first, then rename.`;
      now.set(renamedPath(path, effect.to), { from: file.from, text });
    }
  }
  const moved = new Map([...now].map(([p, { from }]) => [from, p]));
  // A file the owner took as their own is marked by its path, and only they mark one (own.ts).
  const own = moved.size ? ownFiles(dir).find((path) => moved.has(path)) : undefined;
  if (own)
    return `${own} is your own file, outside the approved surface by your choice, and a rename would move it. Give it back first (smithable own --back ${own}), rename, then make it your own again.`;
  return {
    changes: [
      ...[...gone].filter((p) => !now.has(p)).map((p) => ({ path: join(dir, p), data: null })),
      ...[...now].map(([p, { text }]) => ({ path: join(dir, p), data: text })),
    ],
    gone: [...gone],
    moved,
  };
}

type Rename = { kind: "rename-action" | "rename-query"; from: string; to: string };

/**
 * The code with its action's or query's name changed: the function the app calls, the types and
 * the modules made after the name, and the names of its rules. By its syntax tree, so the same
 * word as a key, a member or in a sentence stays. Undefined when it cannot be done.
 */
export function renamedCode(
  path: string,
  text: string,
  { kind, from, to }: Rename,
): string | undefined {
  const folder = kind === "rename-action" ? "actions" : "queries";
  const file = (name: string) => basename(renamedPath("x.ts", name), ".ts");
  const [was, is] = [file(from), file(to)];
  const names = new Map([
    [from, to],
    ...(kind === "rename-action" ? ["Input", "Output", "Touches"] : ["Rows"]).map(
      (end) => [`${pascal(from)}${end}`, `${pascal(to)}${end}`] as const,
    ),
  ]);
  const ours = new Set([
    `src/custom/${folder}/${was}`,
    `#/generated/${folder}/${was}`,
    `#/generated/${folder}/${was}.input`,
    `#/generated/${folder}/${was}.server`,
  ]);
  let tree: [Node, Node | undefined][];
  try {
    tree = [...nodes(program(text, false))];
  } catch {
    return undefined;
  }
  const parents = new Map(tree);
  const edits = new Map<number, { end: number; text: string }>();
  // Two nodes of one place (`{ name }`, `import { name }`) are one edit: the first says it whole.
  const put = (node: Node, value: string) => {
    const start = node.start as number;
    if (!edits.has(start)) edits.set(start, { end: node.end as number, text: value });
  };
  const nameOf = (node: unknown) =>
    isNode(node) && node.type === "Identifier" ? (node.name as string) : undefined;
  const sourceOf = (node: Node | undefined) =>
    isNode(node?.source) ? moduleOf(node.source.value as string, path) : undefined;
  /** A key or a member of something: a word of its own, not the name this is about. */
  const isMember = (node: Node, parent: Node | undefined) =>
    (parent?.key === node && !parent.computed && !parent.shorthand) ||
    (parent?.property === node && !parent.computed) ||
    (parent?.type === "TSQualifiedName" && parent.right === node) ||
    (parent?.type === "TSEnumMember" && parent.id === node);

  // A name another module gives is not ours; one the file has already cannot be given twice.
  const foreign = new Set<string | undefined>();
  const used = new Set<string | undefined>();
  for (const [node, parent] of tree) {
    if (!isMember(node, parent)) used.add(nameOf(node));
    if (/^Import\w*Specifier$/.test(node.type) && !ours.has(sourceOf(parent) ?? ""))
      foreign.add(nameOf(node.local));
  }
  for (const [name, next] of names)
    if (used.has(name) && !foreign.has(name) && used.has(next)) return undefined;

  for (const [node, parent] of tree) {
    // A module named after it, in an import or a mock: only the end of its path changes.
    if (node.type === "StringLiteral") {
      const value = node.value as string;
      if (!/^(?:#\/|\.)/.test(value) || !ours.has(moduleOf(value, path))) continue;
      const raw = text.slice(node.start as number, node.end as number);
      const at = raw.lastIndexOf(was);
      put(node, `${raw.slice(0, at)}${is}${raw.slice(at + was.length)}`);
      continue;
    }
    const name = nameOf(node);
    const next = names.get(name ?? "");
    if (!name || !next || !parent || isMember(node, parent)) continue;
    if (parent.type === "ExportSpecifier") {
      // What is given out has the new name; what it is in here only when it is ours.
      const theirs = sourceOf(parents.get(parent)) !== undefined || foreign.has(name);
      if (parent.local === node && nameOf(parent.exported) === name)
        put(node, theirs ? `${name} as ${next}` : next);
      else if (parent.exported === node || !theirs) put(node, next);
      continue;
    }
    // `import { name as other }`: the name is the module's it comes from.
    if (parent.type === "ImportSpecifier" && parent.imported === node) {
      if (ours.has(sourceOf(parents.get(parent)) ?? "")) put(node, next);
      continue;
    }
    if (foreign.has(name)) continue;
    // `{ name }` keeps its key.
    put(node, parent.key === node && parent.shorthand ? `${name}: ${next}` : next);
  }
  let out = text;
  for (const [start, { end, text: value }] of [...edits].sort(([a], [b]) => b - a))
    out = `${out.slice(0, start)}${value}${out.slice(end)}`;
  // The stub's first line, and the rules this code says it implements or tests.
  const what = kind === "rename-action" ? "action" : "query";
  return out
    .replaceAll(`the "${from}" ${what} in smithable.yml`, `the "${to}" ${what} in smithable.yml`)
    .replace(new RegExp(`\\brule ${from}\\.(?=[a-z])`, "g"), `rule ${to}.`);
}
