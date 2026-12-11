// What more than one family of page patterns uses (../patterns.ts).
import type { YamlEditor } from "../edit.js";
import type { Effect } from "../operation.js";

/** A rename or removal of a field in a list at `path`: the list follows, or goes when empty. */
export function followInList(
  spec: YamlEditor,
  path: string[],
  from: string,
  to: string | undefined,
  keepDepth: number,
): void {
  const list = spec.has(path) ? (spec.get(path) as string[]) : undefined;
  if (!list?.includes(from)) return;
  const next = to ? list.map((f) => (f === from ? to : f)) : list.filter((f) => f !== from);
  if (next.length) spec.set(path, next);
  else spec.removeAndPrune(path, keepDepth);
}

/** The field an effect renames or removes, if it is one of those. */
export function fieldEffect(
  effect: Effect,
): { model: string; from: string; to?: string } | undefined {
  if (effect.kind === "rename-field")
    return { model: effect.model, from: effect.from, to: effect.to };
  if (effect.kind === "remove-field") return { model: effect.model, from: effect.field };
  return undefined;
}

export const DATES = ["date", "datetime"];
