// Small pieces of generated code that several data functions share: conditions, the with
// clause, a search word, and a composed name's first part.

import { type ModelIR, type SpecIR, USER_MODEL, type UxIR } from "@smithable/core";
import { linesParts, nameFunction } from "../names.js";
import { composedName, modelNamed, titleField } from "../shared.js";

/** One `where` entry as SQL: equality, or `inArray` for a list of choice values. */
export const fits = (table: string, [k, v]: [string, string | boolean | string[]]) =>
  Array.isArray(v)
    ? `inArray(${table}.${k}, ${JSON.stringify(v)})`
    : `eq(${table}.${k}, ${JSON.stringify(v)})`;

export const withClause = (entries: string[], indent: string) =>
  entries.length ? `\n${indent}with: { ${entries.join(", ")} },` : "";

/** A search word's condition: any of the conditions, none at all finding nothing. */
export function wordFits(own: string[], through: string[]): string {
  const all = [...own, ...through];
  if (!all.length) return "() => sql`false`";
  return `(word) => ${all.length === 1 ? all[0] : `or(${all.join(", ")})`}`;
}

/** Whether a model's name or the lines under it read a reference: it is then loaded, even back to a parent. */
export function namedThrough(ir: SpecIR, ux: UxIR, model: ModelIR, ref: string): boolean {
  return [...(model.nameParts ?? []), ...linesParts(ir, ux, model)].some(
    (p) => (p.through ?? p.field) === ref,
  );
}

/** A composed name's first part, for ordering by it: its value, or a reference's name. */
export function firstPart(model: ModelIR, ir: SpecIR): string {
  const part = model.nameParts?.[0];
  if (!part) return "row.id";
  const f = model.fields.find((x) => x.name === (part.through ?? part.field));
  // A record in the trash names nothing, so it sorts as an empty part (docs/design/trash.md).
  const live = (ref: string) =>
    f?.type.kind === "relation" && f.type.model !== USER_MODEL && modelNamed(ir, f.type.model).trash
      ? `${ref} && !${ref}.deletedAt`
      : ref;
  if (part.through)
    return `${live(`row.${part.through}`)} ? (row.${part.through}.${part.field} ?? null) : null`;
  if (f?.type.kind !== "relation") return `row.${part.field} ?? null`;
  if (f.type.model === USER_MODEL) return `row.${part.field}?.name ?? null`;
  const target = modelNamed(ir, f.type.model);
  return composedName(target)
    ? `${live(`row.${part.field}`)} ? ${nameFunction(target)}(row.${part.field}) : null`
    : `${live(`row.${part.field}`)} ? (row.${part.field}.${titleField(target)} ?? null) : null`;
}
