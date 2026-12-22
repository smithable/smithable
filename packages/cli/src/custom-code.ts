// The project's own code held to the approved surface (docs/design/custom-code-surface.md §4):
// the files are read here, `surface-check.ts` says what is outside, and what was outside before
// there was a check is written down once, in .smithable/custom-code.json.
import { existsSync, lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { customPageSource, surfaceOf } from "@smithable/adapter-tanstack";
import type { AuthIR, ContentIR, Diagnostic, SpecIR, UxIR } from "@smithable/core";
import { declaredPackages } from "./generate.js";
import { treeText } from "./secrets.js";
import {
  type Import,
  importsOf,
  isCode,
  type Outside,
  outsideLine,
  outsideOf,
  type Rules,
  type SourceText,
} from "./surface-check.js";

/** What was outside the surface before: only what is in it, file by file, is let be. */
export const CUSTOM_CODE = ".smithable/custom-code.json";
type Before = Record<string, string[]>;

/** What the check needs of a loaded project. */
export interface Loaded {
  ir: SpecIR;
  auth: AuthIR;
  content?: ContentIR | undefined;
  ux?: UxIR | undefined;
}

/** Its sign-in has a contract of its own (§2). */
const OWN_CONTRACT = "src/custom/auth.ts";

function customSources(dir: string): { files: SourceText[]; links: string[] } {
  const files: SourceText[] = [];
  const links: string[] = [];
  const walk = (folder: string) => {
    for (const entry of readdirSync(join(dir, folder), { withFileTypes: true })) {
      const path = `${folder}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (entry.isSymbolicLink()) links.push(path);
      else if (isCode(path) && path !== OWN_CONTRACT)
        files.push({ path, text: treeText(join(dir, path)) });
    }
  };
  if (lstatSync(join(dir, "src/custom"), { throwIfNoEntry: false })?.isDirectory())
    walk("src/custom");
  files.sort((a, b) => (a.path < b.path ? -1 : 1));
  return { files, links: links.sort() };
}

/** What each customized page's starting file imports: that page's own file may too. */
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
    pages.set(path, importsOf({ path, text }));
  }
  return pages;
}

/** Everything in src/custom/ that is not on the surface, whoever wrote it and when. */
export function customOutside(dir: string, loaded: Loaded): Outside[] {
  const { files, links } = customSources(dir);
  const packages = declaredPackages(dir);
  const rules: Rules = {
    ir: loaded.ir,
    content: loaded.content,
    surface: surfaceOf(loaded.ir, loaded.content),
    packages: typeof packages === "string" ? [] : Object.keys(packages),
    pages: startingImports(loaded, files),
  };
  return [
    ...links.map((file) => ({
      file,
      line: 1,
      what: "link",
      says: "is a link, so what it is cannot be read. Put the file itself there.",
    })),
    ...outsideOf(files, rules),
  ];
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
 * (§4). It is the text of the file.
 */
export function customCodeText(dir: string, found: readonly Outside[]): string {
  const before = outsideBefore(dir);
  const outside: Before = {};
  for (const { file, what } of found)
    if (!before || before[file]?.includes(what)) outside[file] = [...(outside[file] ?? []), what];
  const sorted = Object.keys(outside)
    .sort()
    .map((file) => [file, [...new Set(outside[file])].sort()]);
  return `${JSON.stringify({ version: 1, outside: Object.fromEntries(sorted) }, null, 2)}\n`;
}

/**
 * What the app's own code takes that is neither on the surface nor written down as there before.
 * undefined when nothing was written down yet: then nothing can be told to be new.
 */
export function customNew(dir: string, loaded: Loaded): Outside[] | undefined {
  const before = outsideBefore(dir);
  return before && customOutside(dir, loaded).filter((o) => !before[o.file]?.includes(o.what));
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
