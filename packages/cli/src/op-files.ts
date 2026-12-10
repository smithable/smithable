import { existsSync } from "node:fs";
import { join } from "node:path";
import { PEOPLE_PATH, parseTheme } from "@smithable/core";
import type { loadPlugins } from "./plugins.js";
import { treeText } from "./secrets.js";
import { projectThemeFiles, projectThemes, projectTranslations } from "./validate.js";

export const SPEC = "smithable.yml";
export const CONTENT = "smithable.content.yml";
export const AUTH = "smithable.auth.yml";
export const UX = "smithable.ux.yml";

/** The project's files as the operation layer reads them: the spec files, plugins and themes. */
export function projectFiles(dir: string, plugins: ReturnType<typeof loadPlugins>) {
  const contentPath = join(dir, CONTENT);
  const authPath = join(dir, AUTH);
  const uxPath = join(dir, UX);
  const contextPath = join(dir, "smithable.context.yml");
  const peoplePath = join(dir, PEOPLE_PATH);
  return {
    spec: treeText(join(dir, SPEC)),
    ...(existsSync(contentPath) ? { content: treeText(contentPath) } : {}),
    ...(existsSync(authPath) ? { auth: treeText(authPath) } : {}),
    ...(existsSync(uxPath) ? { ux: treeText(uxPath) } : {}),
    ...(existsSync(contextPath) ? { context: treeText(contextPath) } : {}),
    ...(existsSync(peoplePath) ? { people: treeText(peoplePath) } : {}),
    plugins,
    themes: projectThemes(dir),
    themePaths: Object.fromEntries(
      projectThemeFiles(dir).flatMap((path) => {
        const theme = parseTheme({ path, text: treeText(path) }).theme;
        return theme ? [[theme.name, `themes/${path.slice(path.lastIndexOf("/") + 1)}`]] : [];
      }),
    ),
    translations: projectTranslations(dir),
  };
}
