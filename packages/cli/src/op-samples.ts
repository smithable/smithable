import { existsSync } from "node:fs";
import { join } from "node:path";
import { type Effect, YamlEditor } from "@smithable/core";
import { treeText } from "./secrets.js";
import { changeTree } from "./tree-files.js";

/** A model's sample file. It is named after its model. */
const sampleFile = (dir: string, model: string) => join(dir, "samples", `${model}.yml`);

/** A model's sample file as it is, or null where the project has none. */
export function sampleText(dir: string, model: string): string | null {
  const file = sampleFile(dir, model);
  return existsSync(file) ? treeText(file) : null;
}

/** A sample file to edit; none for one that is not YAML, which generation names with its line. */
function editorOf(text: string | null): YamlEditor | undefined {
  try {
    return text === null ? undefined : new YamlEditor(text);
  } catch {
    return undefined;
  }
}

/** The records of a sample file's text, by their place in it. */
export function sampleRows(text: string | null): unknown[] {
  const rows = editorOf(text)?.get([]);
  return Array.isArray(rows) ? rows : [];
}

/** Whether a sample record is without a value in a field. */
export const lacks = (row: unknown, field: string): boolean =>
  typeof row === "object" &&
  row !== null &&
  !Array.isArray(row) &&
  ((row as Record<string, unknown>)[field] ?? null) === null;

/**
 * The sample files (samples/<Model>.yml) a change follows into, by model, as it leaves them; null
 * for one that goes. A renamed or removed field is renamed or dropped in every record, as in the
 * companions, a choice value that goes gets the new one, and a record without a value gets the one
 * the change says. Comments are kept, and nothing is written.
 */
export function followedSamples(dir: string, effects: Effect[]): Map<string, string | null> {
  const files = new Map<string, string | null>();
  const read = (model: string) =>
    files.get(model) ?? (files.has(model) ? null : sampleText(dir, model));
  for (const effect of effects) {
    if (effect.kind === "rename-model") {
      const text = read(effect.from);
      if (text !== null) files.set(effect.to, text).set(effect.from, null);
      continue;
    }
    if (
      effect.kind !== "rename-field" &&
      effect.kind !== "remove-field" &&
      !(effect.kind === "change-field" && (effect.renamed || effect.samples !== undefined))
    )
      continue;
    const text = read(effect.model);
    const editor = editorOf(text);
    if (!editor) continue;
    for (const [i, row] of sampleRows(text).entries()) {
      const at = (key: string) => [String(i), key];
      if (effect.kind === "rename-field") {
        if (editor.has(at(effect.from))) editor.renameKey(at(effect.from), effect.to);
      } else if (effect.kind === "remove-field") {
        if (editor.has(at(effect.field))) editor.remove(at(effect.field));
      } else {
        const path = at(effect.field);
        const value = editor.has(path) ? String(editor.get(path)) : undefined;
        if (value !== undefined && effect.renamed && value in effect.renamed) {
          const to = effect.renamed[value];
          if (to) editor.set(path, to);
          else editor.remove(path);
        } else if (effect.samples !== undefined && lacks(row, effect.field)) {
          // A key written with nothing after it has no value to replace: it goes, and is added.
          if (editor.has(path)) editor.remove(path);
          editor.put(path, effect.samples);
        }
      }
    }
    files.set(effect.model, editor.text);
  }
  return files;
}

/** Writes the sample files a change follows into. */
export function followInSamples(dir: string, effects: Effect[]): void {
  const files = [...followedSamples(dir, effects)].map(([model, data]) => ({
    path: sampleFile(dir, model),
    data,
  }));
  // What goes first: where names differ only in case, the old file may be the new one's place.
  files.sort((a, b) => Number(a.data !== null) - Number(b.data !== null));
  if (files.length) changeTree(files);
}
