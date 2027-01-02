import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  KEPT_PATH,
  type OperationArgs,
  PEOPLE_PATH,
  type ProjectFiles,
  parseTheme,
  specBefore,
  validateSpec,
} from "@smithable/core";
import { git } from "./git.js";
import type { loadPlugins } from "./plugins.js";
import { treeText } from "./secrets.js";
import { specOptions } from "./spec-of.js";
import {
  projectDrawings,
  projectThemeFiles,
  projectThemes,
  projectTranslations,
} from "./validate.js";
import { writtenCode } from "./written-code.js";

export const SPEC = "smithable.yml";
export const CONTENT = "smithable.content.yml";
export const AUTH = "smithable.auth.yml";
export const UX = "smithable.ux.yml";

/**
 * What an editSpec records: the part it set, by its path, which Redo can set again; of a whole text
 * only which file, since the commit holds it.
 */
export function editedPart({ file, path, value }: OperationArgs): OperationArgs {
  return { ...(file ? { file } : {}), ...(path ? { path, value } : {}) };
}

/**
 * The newest smithable.yml in the project's history without errors, when the one it has now has
 * some no reading gets past: what a mend of it is compared with (core's specBefore). Only the
 * newest versions are looked through; none found, the mend asks first.
 */
export function lastValidSpec(dir: string, files: ProjectFiles): { lastValid?: string } {
  const options = specOptions(files);
  if (specBefore(files, options)) return {};
  const versions = git(dir, ["log", "--format=%H", "-n", "50", "--", SPEC]);
  for (const commit of versions.ok ? versions.out.split("\n").filter(Boolean) : []) {
    const { ok, out } = git(dir, ["show", `${commit}:./${SPEC}`]);
    if (ok && validateSpec({ path: SPEC, text: out }, options).ir) return { lastValid: out };
  }
  return {};
}

/** The project's files as the operation layer reads them: the spec files, plugins, themes and drawings. */
export function projectFiles(dir: string, plugins: ReturnType<typeof loadPlugins>) {
  const contentPath = join(dir, CONTENT);
  const authPath = join(dir, AUTH);
  const uxPath = join(dir, UX);
  const contextPath = join(dir, "smithable.context.yml");
  const peoplePath = join(dir, PEOPLE_PATH);
  const keptPath = join(dir, KEPT_PATH);
  return {
    spec: treeText(join(dir, SPEC)),
    ...(existsSync(contentPath) ? { content: treeText(contentPath) } : {}),
    ...(existsSync(authPath) ? { auth: treeText(authPath) } : {}),
    ...(existsSync(uxPath) ? { ux: treeText(uxPath) } : {}),
    ...(existsSync(contextPath) ? { context: treeText(contextPath) } : {}),
    ...(existsSync(peoplePath) ? { people: treeText(peoplePath) } : {}),
    ...(existsSync(keptPath) ? { kept: treeText(keptPath) } : {}),
    plugins,
    themes: projectThemes(dir),
    drawings: projectDrawings(dir),
    themePaths: Object.fromEntries(
      projectThemeFiles(dir).flatMap((path) => {
        const theme = parseTheme({ path, text: treeText(path) }).theme;
        return theme ? [[theme.name, `themes/${path.slice(path.lastIndexOf("/") + 1)}`]] : [];
      }),
    ),
    translations: projectTranslations(dir),
    written: writtenCode(dir),
  };
}
