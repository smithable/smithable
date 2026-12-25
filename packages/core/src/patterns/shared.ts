// What more than one family of page patterns uses (../patterns.ts).
import type { YamlEditor } from "../edit.js";
import type { SpecIR } from "../ir.js";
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

/**
 * What a name on `model`'s records, a field or a reference's field (`client.city`), is after a field
 * was renamed or removed: undefined when it went, itself when it is another.
 */
export function namedAfter(
  ir: SpecIR,
  model: string | undefined,
  name: string,
  f: { model: string; from: string; to?: string },
): string | undefined {
  const [first = "", second] = name.split(".");
  const type = ir.models.find((m) => m.name === model)?.fields.find((x) => x.name === first)?.type;
  const own = model === f.model && first === f.from;
  const far =
    second !== undefined &&
    type?.kind === "relation" &&
    type.model === f.model &&
    second === f.from;
  if (!own && !far) return name;
  if (!f.to) return undefined;
  const parts = [own ? f.to : first, ...(second === undefined ? [] : [far ? f.to : second])];
  return parts.join(".");
}

export const DATES = ["date", "datetime"];
