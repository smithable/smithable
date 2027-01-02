import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { cleanBusinessSubject, type DraftedSamples } from "@smithable/ai";

type Preview = {
  version: 1;
  hasModel?: boolean;
  name: string;
  description: string;
  files: Record<string, string>;
  samples: DraftedSamples;
  businessSubject?: string;
};

function previewPath(dir: string, inputs: object): string {
  const key = createHash("sha256")
    .update(JSON.stringify([resolve(dir), inputs]))
    .digest("hex");
  return join(
    process.env.XDG_CACHE_HOME || join(homedir(), ".cache"),
    "smithable",
    "new-previews",
    `${key}.json`,
  );
}

type PreviewPaths = { current: string; withModel: string; withoutModel: string };

export function previewPaths(dir: string, inputs: object, drafting: object): PreviewPaths {
  return {
    current: previewPath(dir, { ...inputs, ...drafting }),
    // An older CLI hashed model availability between these two groups of inputs.
    withModel: previewPath(dir, { ...inputs, hasModel: true, ...drafting }),
    withoutModel: previewPath(dir, { ...inputs, hasModel: false, ...drafting }),
  };
}

export function readPreview(paths: PreviewPaths, hasModel: boolean): Preview | undefined {
  try {
    const newest = [
      { path: paths.current, madeWithModel: false },
      { path: paths.withoutModel, madeWithModel: false },
      { path: paths.withModel, madeWithModel: true },
    ]
      .flatMap((entry) => {
        const modified = statSync(entry.path, { throwIfNoEntry: false })?.mtimeMs;
        return modified === undefined ? [] : [{ ...entry, modified }];
      })
      .sort((a, b) => b.modified - a.modified)[0];
    if (!newest) return;
    const { path, madeWithModel } = newest;
    const { businessSubject: rawSubject, ...read } = JSON.parse(
      readFileSync(path, "utf8"),
    ) as Preview;
    const draft = { ...read, hasModel: read.hasModel ?? madeWithModel };
    if (
      draft.version === 1 &&
      typeof draft.hasModel === "boolean" &&
      (!hasModel || draft.hasModel) &&
      typeof draft.name === "string" &&
      typeof draft.description === "string" &&
      typeof draft.files?.["smithable.yml"] === "string" &&
      Object.entries(draft.files).every(
        ([file, text]) =>
          /^smithable\.(?:auth\.|ux\.|content(?:\.[a-zA-Z0-9-]+)?\.)?ya?ml$/.test(file) &&
          typeof text === "string",
      ) &&
      draft.samples &&
      !Array.isArray(draft.samples) &&
      typeof draft.samples === "object" &&
      Object.values(draft.samples).every(Array.isArray)
    ) {
      const businessSubject = cleanBusinessSubject(rawSubject);
      return businessSubject ? { ...draft, businessSubject } : draft;
    }
  } catch {
    // A missing or unreadable cache entry is a fresh draft.
  }
}

export function removePreviews(paths: PreviewPaths): void {
  for (const path of Object.values(paths)) rmSync(path, { force: true });
}

export function writePreview(
  paths: PreviewPaths,
  draft: Omit<Preview, "version" | "hasModel"> & { hasModel: boolean },
): void {
  // A failed replacement must leave no older draft available for confirmation.
  removePreviews(paths);
  const path = paths.current;
  const parent = dirname(path);
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const staging = mkdtempSync(join(parent, ".writing-"));
  try {
    const temporary = join(staging, "draft.json");
    writeFileSync(temporary, JSON.stringify({ version: 1, ...draft }), { mode: 0o600 });
    renameSync(temporary, path);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}
