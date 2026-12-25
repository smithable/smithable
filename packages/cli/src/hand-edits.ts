import { existsSync } from "node:fs";
import { join } from "node:path";
import { unsaidChanges } from "@smithable/adapter-tanstack";
import type { SpecIR } from "@smithable/core";
import { treeText } from "./secrets.js";

/**
 * Why the project's schema cannot move on from its newest migration to this spec: a field, a model or
 * a section that keeps something was renamed or taken out in smithable.yml by hand, and only its
 * operation says which, or a required field was put in with nothing for the records already there.
 * Undefined when nothing is unsaid, or when the project has no migration yet. A journal that
 * cannot be read is runTools' to refuse.
 */
export function handEdits(dir: string, ir: SpecIR): string | undefined {
  const meta = join(dir, "drizzle", "meta");
  if (!existsSync(join(meta, "_journal.json"))) return undefined;
  let unsaid: string[];
  try {
    const { entries } = JSON.parse(treeText(join(meta, "_journal.json"))) as {
      entries: { idx: number }[];
    };
    const last = entries.at(-1);
    if (!last) return undefined;
    const snapshot = join(meta, `${String(last.idx).padStart(4, "0")}_snapshot.json`);
    unsaid = unsaidChanges(treeText(snapshot), ir);
  } catch {
    return undefined;
  }
  if (!unsaid.length) return undefined;
  return `smithable.yml was changed by hand in a way only an operation can carry out:\n${unsaid.map((line) => `  ${line}\n`).join("")}Nothing was written. Put smithable.yml back as it was there, then use the operation.\n`;
}
