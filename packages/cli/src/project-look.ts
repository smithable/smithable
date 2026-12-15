// The host supplies source text and validated IR; the editor resolves it without filesystem I/O.
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { type ProjectLook, parseTheme, sectionImages } from "@smithable/core";
import { projectRevision } from "./project-revision.js";
import { treeText } from "./secrets.js";
import { loadSpec, projectThemeFiles } from "./validate.js";

export function projectLook(app: string, page?: string): ProjectLook | undefined {
  const project = loadSpec(app, { out() {}, err() {} });
  if (!project.ir) return undefined;
  const path = join(app, "smithable.ux.yml");
  return {
    ir: project.ir,
    revision: projectRevision(app),
    specText: treeText(join(app, "smithable.yml")),
    auth: project.auth,
    sectionImages: sectionImages(project.content),
    themes: project.themes ?? [],
    uxText: existsSync(path) ? treeText(path) : "smithableUx: 0.1\n",
    themeFiles: projectThemeFiles(app).map((path) => ({
      name:
        parseTheme({ path, text: treeText(path) }).theme?.name ??
        basename(path).replace(/\.ya?ml$/, ""),
      text: treeText(path),
    })),
    page,
  };
}
