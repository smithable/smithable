// What more than one reader of the content file uses (../content.ts).

import type { ParsedNode } from "yaml";
import { checkKeys, type Entry, mapEntries, type ParseContext, readString } from "../context.js";
import { missingIn, missingName, type Named } from "../plain.js";

/** Entries of a mapping whose keys must name things that exist in the spec. */
export function named(
  ctx: ParseContext,
  node: ParsedNode | null,
  what: string,
  known: string[],
  kind: Named | "field",
  /** What has the names, when it is not the file itself: the model of a field. */
  owner?: string,
): Entry[] {
  const entries = mapEntries(ctx, node, what) ?? [];
  return entries.filter((entry) => {
    if (known.includes(entry.key)) return true;
    ctx.error(
      entry.keyNode,
      `unknown-${kind}`,
      owner
        ? `${owner} has no ${kind} named "${entry.key}".`
        : `There is no ${kind} named "${entry.key}" in smithable.yml.`,
      ...(owner
        ? missingIn(owner, "field", entry.key, known)
        : missingName(kind as Named, entry.key, known)),
    );
    return false;
  });
}

/** Reads plain text keys of a mapping (or the given entries). */
export function readTexts(
  ctx: ParseContext,
  node: ParsedNode | null,
  where: string,
  allowed: string[],
  given?: Entry[],
): Record<string, string> {
  const entries =
    given ??
    checkKeys(ctx, mapEntries(ctx, node, where) ?? [], where, {
      textsOf: "That part",
      allowed,
    });
  const texts: Record<string, string> = {};
  for (const { key, value } of entries) {
    const text = readString(ctx, value, `"${key}" of ${where}`);
    if (text !== undefined) texts[key] = text;
  }
  return texts;
}
