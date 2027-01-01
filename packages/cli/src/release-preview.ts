import { readProject, type SpecIR } from "@smithable/core";
import { previewPageVersions } from "@smithable/index";
import { gitRead } from "./git.js";
import { showAt } from "./managed.js";
import { loadSpec } from "./validate.js";

/** Optional display evidence. It must never prevent an otherwise valid deployment. */
export function deployedPreviewPages(dir: string): [string, string][] | undefined {
  try {
    const current = loadSpec(dir, { out: () => {}, err: () => {} });
    return current.ir && [...previewPageVersions(current)];
  } catch {
    return undefined;
  }
}

/** Which current pages we can tell have changed since the live or recorded deployment. */
export function changedPreviewPages(
  dir: string,
  current: ReturnType<typeof loadSpec>,
  live: string | undefined,
  deployed: SpecIR | undefined,
  captured?: [string, string][],
): string[] {
  if (!current.ir) return [];
  const { pages } = current.ir;
  if (!live) {
    if (captured) {
      const old = new Map(captured);
      return [...previewPageVersions(current)]
        .filter(([id, version]) => old.get(id) !== version)
        .map(([id]) => id);
    }
    if (!deployed) return [];
    const stored = previewPageVersions({ ir: deployed });
    const now = previewPageVersions({ ir: current.ir });
    return pages.filter(({ id }) => stored.get(id) !== now.get(id)).map(({ id }) => id);
  }
  const spec = showAt(dir, live, "smithable.yml");
  if (spec === null) return [];
  const files = gitRead(dir, [
    "diff",
    "--name-only",
    "-z",
    live,
    "--",
    "src/custom",
    "themes",
    "drawings",
    "smithable.content.*.yml",
  ]);
  if (files.ok && files.out.length) return pages.map(({ id }) => id);
  const old = readProject(
    {
      spec,
      auth: showAt(dir, live, "smithable.auth.yml") ?? undefined,
      content: showAt(dir, live, "smithable.content.yml") ?? undefined,
      ux: showAt(dir, live, "smithable.ux.yml") ?? undefined,
    },
    { plugins: current.plugins, themes: current.themes },
  );
  if (!old.ir || old.files.some((file) => file.diagnostics.some((d) => d.severity === "error")))
    return [];
  const stored = previewPageVersions(old);
  const content = current.content && { ...current.content, translations: undefined };
  const now = previewPageVersions({ ...current, content });
  return pages.filter(({ id }) => stored.get(id) !== now.get(id)).map(({ id }) => id);
}
