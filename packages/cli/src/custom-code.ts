// The project's own code held to the approved surface (docs/design/custom-code-surface.md §4):
// the files are read here, `surface-check.ts` says what is outside, and what was outside before
// there was a check is written down once, in .smithable/custom-code.json, with the files the owner
// has taken as their own (§5, `own.ts`).
import { existsSync, lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { customPageSource, earlierActionName, surfaceOf } from "@smithable/adapter-tanstack";
import type { AuthIR, ContentIR, Diagnostic, SpecIR, UxIR } from "@smithable/core";
import { declaredPackages } from "./generate.js";
import { git } from "./git.js";
import { treeText } from "./secrets.js";
import {
  DRAWN,
  type Import,
  importsOf,
  isCode,
  isTypes,
  type Outside,
  outsideLine,
  outsideOf,
  type Rules,
  type SourceText,
  takenOf,
} from "./surface-check.js";

/** What was outside the surface before: only what is in it, file by file, is let be. */
export const CUSTOM_CODE = ".smithable/custom-code.json";
type Before = Record<string, string[]>;

/** The files the text of the list names as the owner's own; one that cannot be read names none. */
function ownIn(text: string): string[] {
  try {
    const { own } = JSON.parse(text) as { own?: unknown };
    return Array.isArray(own) ? [...new Set(own.map(String))].sort() : [];
  } catch {
    return [];
  }
}

/** Whether the owner may take it as their own: a file of code in src/custom/ that is held to the surface. */
export const mayBeOwn = (dir: string, path: string): boolean =>
  ownable(dir).some((f) => f.path === path);

const ownable = (dir: string) => {
  const { files, types } = customSources(dir);
  return [...files, ...types];
};

/** The owner's own files that are there (§5). What a link leads to is never one. */
export function ownFiles(dir: string): string[] {
  const path = join(dir, CUSTOM_CODE);
  const named = existsSync(path) ? ownIn(treeText(path)) : [];
  if (!named.length) return [];
  const files = ownable(dir);
  return named.filter((name) => files.some((f) => f.path === name));
}

/**
 * The list without the marks of files that are gone, to write before a new file is put in such a
 * place: that one is not what the owner took as their own. Nothing when every marked file is there.
 */
export function withoutGone(dir: string): { path: string; data: string }[] {
  const path = join(dir, CUSTOM_CODE);
  const named = existsSync(path) ? ownIn(treeText(path)) : [];
  const own = ownFiles(dir);
  const gone = named.filter((name) => !own.includes(name));
  if (!gone.length) return [];
  const before = Object.entries(outsideBefore(dir) ?? {}).filter(([file]) => !gone.includes(file));
  return [{ path, data: listText(own, before, versionOf(dir)) }];
}

/** The list with what a file had before under the file's new path: the same code, moved. */
export function movedInList(
  dir: string,
  moved: ReadonlyMap<string, string>,
): { path: string; data: string }[] {
  const before = Object.entries(outsideBefore(dir) ?? {});
  if (!before.some(([file]) => moved.has(file))) return [];
  const now = before.map(([file, uses]): [string, string[]] => [moved.get(file) ?? file, uses]);
  return [{ path: join(dir, CUSTOM_CODE), data: listText(ownFiles(dir), now, versionOf(dir)) }];
}

/** What undoing a change would make the owner's own again. */
export function ownAgain(dir: string, change: string): string[] {
  const at = (revision: string) => {
    const shown = git(dir, ["show", `${revision}:./${CUSTOM_CODE}`]);
    return shown.ok ? ownIn(shown.out) : [];
  };
  const after = at(change);
  return at(`${change}^`).filter((file) => !after.includes(file));
}

/** "1 file is outside …: src/custom/actions/merge.ts.", or "" without any. */
export function ownText(files: readonly string[]): string {
  if (!files.length) return "";
  return `${files.length === 1 ? "1 file is" : `${files.length} files are`} outside the approved surface by the owner's choice: ${files.join(", ")}.`;
}

/** Which of the owner's own files each other file takes, the sign-in's too, a line each. */
export function ownTaken(
  dir: string,
  own: readonly string[],
): { file: string; line: number; own: string }[] {
  if (!own.length) return [];
  return customSources(dir, true)
    .files.filter(({ path }) => !own.includes(path))
    .flatMap((file) => takenOf(file, own).map((t) => ({ file: file.path, ...t })));
}

/** What the check needs of a loaded project. */
export interface Loaded {
  ir: SpecIR;
  auth: AuthIR;
  content?: ContentIR | undefined;
  ux?: UxIR | undefined;
}

/** Its sign-in has a contract of its own (§2). */
const OWN_CONTRACT = "src/custom/auth.ts";

/** The first part of a path that is a link, the path itself too: nothing is read through one. */
export function linkIn(dir: string, path: string): string | undefined {
  const parts = path.split("/");
  for (let i = 1; i <= parts.length; i++) {
    const at = parts.slice(0, i).join("/");
    const stat = lstatSync(join(dir, at), { throwIfNoEntry: false });
    if (stat?.isSymbolicLink()) return at;
    // Nothing lies under a file, and looking there is an error.
    if (!stat?.isDirectory()) return undefined;
  }
}

/**
 * Every file under a folder, src/custom/ unless said, sorted, with its size: the one walk that
 * lists them. A link is named and never followed, the folder itself and those above it too.
 */
export function customTree(
  dir: string,
  root = "src/custom",
): { path: string; bytes: number; link: boolean }[] {
  const found: { path: string; bytes: number; link: boolean }[] = [];
  const visit = (path: string) => {
    const stat = lstatSync(join(dir, path), { throwIfNoEntry: false });
    if (!stat) return;
    if (!stat.isDirectory()) found.push({ path, bytes: stat.size, link: stat.isSymbolicLink() });
    else for (const name of readdirSync(join(dir, path)).sort()) visit(`${path}/${name}`);
  };
  const link = linkIn(dir, root);
  if (link) return [{ path: link, bytes: lstatSync(join(dir, link)).size, link: true }];
  visit(root);
  return found;
}

/** The files of code in src/custom/ that are held to the surface, or `all` of them; its files of types apart. */
export function customSources(
  dir: string,
  all = false,
  root = "src/custom",
): { files: SourceText[]; links: string[]; types: SourceText[] } {
  const files: SourceText[] = [];
  const types: SourceText[] = [];
  const links: string[] = [];
  const walk = (folder: string) => {
    for (const entry of readdirSync(join(dir, folder), { withFileTypes: true })) {
      const path = `${folder}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (entry.isSymbolicLink()) links.push(path);
      else if (entry.isFile()) {
        if (isCode(path) && (all || path !== OWN_CONTRACT))
          files.push({ path, text: treeText(join(dir, path)) });
        else if (isTypes(path)) types.push({ path, text: treeText(join(dir, path)) });
      }
    }
  };
  const stat = lstatSync(join(dir, root), { throwIfNoEntry: false });
  if (stat?.isDirectory()) walk(root);
  else if (stat?.isSymbolicLink()) links.push(root);
  files.sort((a, b) => (a.path < b.path ? -1 : 1));
  return { files, links: links.sort(), types };
}

/** Kit modules used by code that is already in the app, including copied pages. */
export function customKitImports(dir: string): string[] {
  if (linkIn(dir, "src/custom")) return [];
  const { files, types } = customSources(dir, true);
  const modules = new Set<string>();
  for (const file of [...files, ...types]) {
    try {
      for (const { module } of importsOf(file)) {
        if (module.startsWith("#/kit/")) modules.add(module);
      }
    } catch {
      // The custom-code check reports invalid source.
    }
  }
  return [...modules].sort();
}

/** The files of code in src/custom/ that the code scan is to read, so not its tests, and the links there. */
export function ownSources(dir: string): { files: string[]; links: string[] } {
  const { files, links } = customSources(dir, true);
  return {
    files: files.map((f) => f.path).filter((path) => !/\.test\.([jt]sx?|[cm][jt]s)$/.test(path)),
    links,
  };
}

/** What each customized page's starting file imports, now or when it was made: that page's own file may too. */
export function startingImports(
  { ir, auth, content, ux }: Loaded,
  files: readonly { path: string }[],
): Map<string, Import[]> {
  const pages = new Map<string, Import[]>();
  for (const page of ir.pages) {
    const path = `src/custom/pages/${page.id}.tsx`;
    const kind = page.pattern.kind;
    if ((kind !== "crud" && kind !== "dashboard") || !files.some((f) => f.path === path)) continue;
    const text = customPageSource(ir, page.id, {
      smithableVersion: "",
      auth,
      ...(content ? { content } : {}),
      ...(ux ? { ux } : {}),
    });
    pages.set(
      path,
      importsOf({ path, text }).flatMap((i) =>
        i.name && i.module.startsWith("#/generated/actions/")
          ? [i, { ...i, name: earlierActionName(i.name) }]
          : [i],
      ),
    );
  }
  return pages;
}

/** Everything in src/custom/, and in the drawing components it may use, that is not on the surface, whoever wrote it and when. */
export function customOutside(dir: string, loaded: Loaded): Outside[] {
  const { files, links, types } = customSources(dir);
  // What custom code draws with is on the surface by its folder, so what is in it is read too.
  const drawn = customSources(dir, true, DRAWN.slice(0, -1));
  const packages = declaredPackages(dir);
  const rules: Rules = {
    ir: loaded.ir,
    content: loaded.content,
    surface: surfaceOf(loaded.ir, loaded.content),
    packages: typeof packages === "string" ? [] : Object.keys(packages),
    pages: startingImports(loaded, files),
  };
  return [
    ...[...links, ...drawn.links].map((file) => ({
      file,
      line: 1,
      what: "link",
      says: "is a link, so what it is cannot be read. Put the file itself there.",
    })),
    ...outsideOf([...files, ...drawn.files, ...types, ...drawn.types], rules),
  ];
}

/** What the check has read since its first version, so a list of that version says nothing of it. */
const readSince = ({ file, what }: Outside) =>
  file === "src/custom" ||
  `${file}/`.startsWith(DRAWN) ||
  (isTypes(file) && what !== "link") ||
  /^#\/components\/ui\/.*\.(?:test|spec)(?: |$)/.test(what);

/** The list's version: 1 until `customCodeText` has added to it what `readSince` is there. */
function versionOf(dir: string): 1 | 2 {
  try {
    const { version } = JSON.parse(treeText(join(dir, CUSTOM_CODE))) as { version?: unknown };
    return version === 1 ? 1 : 2;
  } catch {
    return 2;
  }
}

/** What was written down, or undefined for an app that has not been generated since the check. */
export function outsideBefore(dir: string): Before | undefined {
  const path = join(dir, CUSTOM_CODE);
  if (!existsSync(path)) return undefined;
  try {
    const { outside } = JSON.parse(treeText(path)) as { outside?: unknown };
    if (typeof outside !== "object" || outside === null) return {};
    return Object.fromEntries(
      Object.entries(outside).map(([file, uses]) => [
        file,
        Array.isArray(uses) ? uses.map(String) : [],
      ]),
    );
  } catch {
    // A list that cannot be read lets nothing be.
    return {};
  }
}

/**
 * The list as it goes on: the first time all there is, and after that never more than it had
 * (§4). It is the text of the file. What an own file had before stays on it as it was, used at the
 * moment or not, so that one given back is held to just that.
 */
export function customCodeText(
  dir: string,
  found: readonly Outside[],
  own: readonly string[] = ownFiles(dir),
): string {
  const before = outsideBefore(dir);
  const first = versionOf(dir) === 1;
  const outside: Before = {};
  for (const { file, what, ...rest } of found)
    if (
      !before ||
      (first && readSince({ file, what, ...rest })) ||
      (!own.includes(file) && before[file]?.includes(what))
    )
      outside[file] = [...(outside[file] ?? []), what];
  for (const file of own) if (before?.[file]) outside[file] = before[file];
  return listText(own, Object.entries(outside), 2);
}

function listText(own: readonly string[], outside: [string, string[]][], version: 1 | 2): string {
  const sorted = outside
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([file, uses]) => [file, [...new Set(uses)].sort()]);
  const list = { version, ...(own.length ? { own: [...own].sort() } : {}) };
  return `${JSON.stringify({ ...list, outside: Object.fromEntries(sorted) }, null, 2)}\n`;
}

/**
 * What the app's own code takes that is neither on the surface nor written down as there before,
 * apart from the owner's own files, unless a host `refusesOwn`.
 * undefined when nothing was written down yet: then nothing can be told to be new.
 */
export function customNew(
  dir: string,
  loaded: Loaded,
  { refusesOwn = false }: { refusesOwn?: boolean } = {},
): Outside[] | undefined {
  const before = outsideBefore(dir);
  const own = refusesOwn ? [] : ownFiles(dir);
  const first = versionOf(dir) === 1;
  return (
    before &&
    customOutside(dir, loaded).filter(
      (o) => !own.includes(o.file) && !before[o.file]?.includes(o.what) && !(first && readSince(o)),
    )
  );
}

/** The new uses as `smithable validate` warns of them. */
export const customDiagnostics = (dir: string, loaded: Loaded): Diagnostic[] =>
  (customNew(dir, loaded) ?? []).map(({ file, line, says }) => ({
    severity: "warning" as const,
    code: "custom-code-outside",
    message: `This file ${says}`,
    file: join(dir, file),
    line,
    column: 1,
  }));

/** The new uses, a line each, with the first few when there are many. */
export function outsideLines(found: readonly Outside[], most = 20): string[] {
  // Two names of one module on one line say the same.
  const all = [...new Set(found.map(outsideLine))];
  return all.length > most ? [...all.slice(0, most), `… and ${all.length - most} more`] : all;
}
