import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { DraftedSamples } from "@smithable/ai";

type Preview = {
  version: 1;
  name: string;
  description: string;
  files: Record<string, string>;
  samples: DraftedSamples;
};

export function previewPath(dir: string, inputs: object): string {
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

export function readPreview(path: string): Preview | undefined {
  try {
    const draft = JSON.parse(readFileSync(path, "utf8")) as Preview;
    if (
      draft.version === 1 &&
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
    )
      return draft;
  } catch {
    // A missing or unreadable cache entry is a fresh draft.
  }
}

export function writePreview(path: string, draft: Omit<Preview, "version">): void {
  // A failed replacement must leave no older draft available for confirmation.
  rmSync(path, { force: true });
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
