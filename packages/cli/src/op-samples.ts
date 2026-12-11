import { existsSync } from "node:fs";
import { join } from "node:path";
import { type Effect, YamlEditor } from "@smithable/core";
import { treeText } from "./secrets.js";
import { changeTree, writeTreeFile } from "./tree-files.js";

/**
 * A renamed or removed field follows into the project's sample records (samples/<Model>.yml),
 * as it does into the companions: the key is renamed or dropped in every record, comments kept.
 */
export function followInSamples(dir: string, effects: Effect[]): void {
  for (const effect of effects) {
    // A sample file is named after its model.
    if (effect.kind === "rename-model") {
      const file = join(dir, "samples", `${effect.from}.yml`);
      if (existsSync(file))
        changeTree([{ path: join(dir, "samples", `${effect.to}.yml`), from: file }]);
      continue;
    }
    // A choice value that goes: each sample holding it gets the new one, or loses it.
    if (effect.kind === "change-field" && effect.renamed) {
      const file = join(dir, "samples", `${effect.model}.yml`);
      if (!existsSync(file)) continue;
      const editor = new YamlEditor(treeText(file));
      const rows = editor.get([]);
      for (let i = 0; Array.isArray(rows) && i < rows.length; i++) {
        const path = [String(i), effect.field];
        const value = editor.has(path) ? String(editor.get(path)) : undefined;
        if (value === undefined || !(value in effect.renamed)) continue;
        const to = effect.renamed[value];
        if (to) editor.set(path, to);
        else editor.remove(path);
      }
      writeTreeFile(file, editor.text);
      continue;
    }
    if (effect.kind !== "rename-field" && effect.kind !== "remove-field") continue;
    const file = join(dir, "samples", `${effect.model}.yml`);
    if (!existsSync(file)) continue;
    const editor = new YamlEditor(treeText(file));
    const rows = editor.get([]);
    const key = effect.kind === "rename-field" ? effect.from : effect.field;
    for (let i = 0; Array.isArray(rows) && i < rows.length; i++) {
      if (!editor.has([String(i), key])) continue;
      if (effect.kind === "rename-field") editor.renameKey([String(i), key], effect.to);
      else editor.remove([String(i), key]);
    }
    writeTreeFile(file, editor.text);
  }
}
