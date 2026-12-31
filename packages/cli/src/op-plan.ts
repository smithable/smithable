import { type applyOperation, type Effect, PEOPLE_PATH } from "@smithable/core";
import { SPEC_FILES } from "./managed.js";
import type { OpFlags } from "./op-flags.js";

/**
 * A change given as the files it ends with, not as an operation: the undo of an earlier change
 * (undo.ts), whose files are the change's commit reverted, or a version applied (restore.ts). It
 * goes through the same pipeline as an operation: validated, written, regenerated, migrated
 * forward and committed, with a data loss asking first.
 */
export interface FilesPlan {
  /** Each managed file's new text by its path (managed.ts), or null for one the change takes away. */
  files: Record<string, string | null>;
  /**
   * What the change does to the records' shape that the files alone do not say: the renames a
   * version applied takes back, so the migration renames the columns instead of dropping them.
   */
  effects?: Effect[];
  /** The stored fields (Model.field) and models the change empties, when the plan worked them out. */
  lost?: string[];
  /** What else the change does to values the records hold (Model.field), each asked for in words. */
  asks?: { key: string; says: string }[];
  /**
   * The queries that find which records lose what (heldDigest). A yes holds for these: they are read
   * with the question, and again in the transaction that migrates.
   */
  records?: string[];
  /** What it writes beside the managed files: pictures with their records, a page's own code. */
  brings?: OpFlags["files"];
  /** It touches no record: undoing it puts no database back and asks nothing about records added since. */
  filesOnly?: true;
  /** The commit's subject (the trace reads it) and the lines of its body before the trailers. */
  subject: string;
  body: string;
  /** What the change is, for the log and the answer ("Undid: …"). */
  description: string;
  /** The operation recorded for the change, in the Smithable-Op trailer. */
  recorded: { op: string; args: Record<string, unknown> };
}

/**
 * A plan made under the project's lock, after the revision check and before anything else: its
 * checks see the project as the change will find it. A string is a refusal, said as it is.
 */
export type PlanBuilder = (dir: string) => FilesPlan | string;

/** A plan's files as an operation's result: the texts given over the project's, a removed one out. */
export function planResult(
  files: Parameters<typeof applyOperation>[0],
  plan: FilesPlan,
): ReturnType<typeof applyOperation> {
  const next = { ...files };
  const removed: string[] = [];
  const added: { path: string; text: string }[] = [];
  const keys = Object.fromEntries(
    Object.entries(SPEC_FILES).map(([key, path]) => [path, key]),
  ) as Record<string, keyof typeof SPEC_FILES>;
  const translations = { ...(files.translations ?? {}) };
  for (const [path, text] of Object.entries(plan.files)) {
    const key = keys[path] ?? (path === PEOPLE_PATH ? "people" : undefined);
    const language = /^smithable\.content\.([A-Za-z-]+)\.yml$/.exec(path)?.[1];
    if (text === null) {
      removed.push(path);
      if (key && key !== "spec") delete next[key];
      if (language) delete translations[language];
    } else if (key) next[key] = text;
    else if (language) translations[language] = text;
    else added.push({ path, text });
  }
  next.translations = translations;
  return {
    ok: true,
    files: next,
    added,
    removed,
    description: plan.description,
    destructive: false,
    effects: plan.effects ?? [],
  };
}
