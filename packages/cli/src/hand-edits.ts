import { existsSync } from "node:fs";
import { join } from "node:path";
import { unsaidChanges } from "@smithable/adapter-tanstack";
import type { SpecIR } from "@smithable/core";
import { treeText } from "./secrets.js";

/** The snapshot of the project's newest migration. Undefined without one, or when it cannot be read. */
function newestSnapshot(dir: string): string | undefined {
  const meta = join(dir, "drizzle", "meta");
  if (!existsSync(join(meta, "_journal.json"))) return undefined;
  try {
    const { entries } = JSON.parse(treeText(join(meta, "_journal.json"))) as {
      entries: { idx: number }[];
    };
    const last = entries.at(-1);
    return last && treeText(join(meta, `${String(last.idx).padStart(4, "0")}_snapshot.json`));
  } catch {
    return undefined;
  }
}

/** Whether the project's newest migration has the payments' tables, the kit's and not a model's. */
export function keepsPayments(dir: string): boolean {
  try {
    const { tables } = JSON.parse(newestSnapshot(dir) ?? "{}") as {
      tables?: Record<string, { columns: Record<string, unknown> }>;
    };
    return Boolean(tables?.payments?.columns.provider_mode && tables.payment_refunds);
  } catch {
    return false;
  }
}

/**
 * Why the project's schema cannot move on from its newest migration to this spec: a field, a model or
 * a section that keeps something was renamed or taken out in smithable.yml by hand, and only its
 * operation says which, or a required field was put in with nothing for the records already there.
 * Undefined when nothing is unsaid, or when the project has no migration yet. A journal that
 * cannot be read is runTools' to refuse.
 */
export function handEdits(dir: string, ir: SpecIR): string | undefined {
  const snapshot = newestSnapshot(dir);
  if (!snapshot) return undefined;
  let unsaid: string[];
  try {
    unsaid = unsaidChanges(snapshot, ir);
  } catch {
    return undefined;
  }
  if (!unsaid.length) return undefined;
  return `smithable.yml was changed by hand in a way only an operation can carry out:\n${unsaid.map((line) => `  ${line}\n`).join("")}Nothing was written. Put smithable.yml back as it was there, then use the operation.\n`;
}
