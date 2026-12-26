// What is unique (../models.ts): a field's own `unique`, the fields a model's `unique` makes unique
// together, and how those rules follow a field renamed or removed.

import { isMap, isScalar, isSeq, type ParsedNode } from "yaml";
import {
  checkKeys,
  type Entry,
  mapEntries,
  type ParseContext,
  readNameList,
  readString,
} from "../../context.js";
import type { YamlEditor, YamlValue } from "../../edit.js";
import { type FieldIR, isUpload, type ModelIR, type UniqueIR, type UniqueScope } from "../../ir.js";
import { capitalize } from "../../naming.js";
import { missingIn } from "../../plain.js";

/**
 * A field named in a model's `unique` rules (docs/design/uniqueness.md) that is renamed (to) or
 * removed (no to): the rules follow; a rule left with one field goes, and the key when none is left.
 */
export function followUnique(spec: YamlEditor, model: string, field: string, to?: string): void {
  const path = ["models", model, "unique"];
  const rules = spec.get(path);
  if (!Array.isArray(rules)) return;
  const names = (rule: unknown): string[] =>
    Array.isArray(rule) ? rule.map(String) : ((rule as { fields?: string[] })?.fields ?? []);
  if (!rules.some((rule) => names(rule).includes(field))) return;
  const next = rules.flatMap((rule) => {
    const fields = names(rule).flatMap((f) => (f === field ? (to ? [to] : []) : [f]));
    if (fields.length < 2) return [];
    const scope = Array.isArray(rule) ? undefined : (rule as { scope?: string }).scope;
    return [scope ? { fields, scope } : fields];
  });
  // A rule that shrank onto another goes too.
  const seen: string[][] = [];
  const kept = next.filter((rule) => {
    const fields = Array.isArray(rule) ? rule : rule.fields;
    if (seen.some((s) => s.length === fields.length && s.every((f) => fields.includes(f))))
      return false;
    seen.push(fields);
    return true;
  });
  if (kept.length) spec.set(path, kept as YamlValue);
  else spec.remove(path);
}

/** A field's `unique`: true or false, or where it is unique, `owner` or `app` (docs/design/uniqueness.md). */
export function readUniqueScope(
  ctx: ParseContext,
  node: ParsedNode | null,
  what: string,
): boolean | UniqueScope | undefined {
  if (isScalar(node) && typeof node.value === "boolean") return node.value;
  if (isScalar(node) && (node.value === "owner" || node.value === "app")) return node.value;
  ctx.error(
    node,
    "expected-boolean",
    `${capitalize(what)} is true or false, or where the value is unique: owner (among one owner's records) or app (in the whole app).`,
  );
  return undefined;
}

/**
 * A model's `unique`: lists of two or more stored fields that are unique together, each a list
 * of names or `{ fields, scope }` (docs/design/uniqueness.md). A field already unique by itself
 * makes the pair pointless, so that is refused.
 */
function readUniqueTogether(ctx: ParseContext, model: ModelIR, { value, keyNode }: Entry): void {
  const where = `"unique" of "${model.name}"`;
  if (!isSeq(value)) {
    ctx.error(
      value ?? keyNode,
      "invalid-value",
      `${capitalize(where)} is a list of field lists, e.g. [[customer, number]].`,
    );
    return;
  }
  const storable = (f: FieldIR) =>
    !f.formula && !isUpload(f) && !(f.type.kind === "relation" && f.type.many);
  const together: UniqueIR[] = [];
  for (const item of value.items) {
    let names: ParsedNode | null | undefined;
    let scope: true | UniqueScope = true;
    if (isSeq(item)) names = item as ParsedNode;
    else if (isMap(item)) {
      const entries = mapEntries(ctx, item as ParsedNode, where) ?? [];
      const known = checkKeys(ctx, entries, where, { allowed: ["fields", "scope"] });
      names = known.find((e) => e.key === "fields")?.value;
      const scopeEntry = known.find((e) => e.key === "scope");
      if (scopeEntry) {
        const read = readString(ctx, scopeEntry.value, `"scope" of ${where}`);
        if (read === "owner" || read === "app") scope = read;
        else if (read !== undefined) {
          ctx.error(scopeEntry.value, "invalid-value", `"scope" of ${where} is owner or app.`);
          continue;
        }
      }
      if (!names) {
        ctx.error(item as ParsedNode, "missing-key", `Each entry of ${where} needs "fields".`);
        continue;
      }
    } else {
      ctx.error(
        item as ParsedNode,
        "invalid-value",
        `${capitalize(where)} is a list of field lists, e.g. [[customer, number]].`,
      );
      continue;
    }
    const named = readNameList(ctx, names, `a list of ${where}`);
    if (!named.length) continue;
    const fields = named.map((n) => n.name);
    if (new Set(fields).size < 2) {
      ctx.error(names, "invalid-value", `A list of ${where} names two or more different fields.`);
      continue;
    }
    let ok = true;
    const sameSet = together.find(
      (u) => u.fields.length === fields.length && u.fields.every((f) => fields.includes(f)),
    );
    if (sameSet) {
      ctx.error(names, "invalid-value", `${fields.join(" and ")} are listed twice in ${where}.`);
      continue;
    }
    for (const name of fields) {
      const field = model.fields.find((f) => f.name === name);
      if (!field) {
        ctx.error(
          names,
          "unknown-field",
          `${model.name} has no field named "${name}" (in ${where}).`,
          ...missingIn(model.name, "field", name, []),
        );
        ok = false;
      } else if (!storable(field)) {
        ctx.error(
          names,
          "invalid-value",
          `${model.name}.${name} cannot be part of ${where}: a computed field, a picture, a file or a list of records is not stored as one value.`,
        );
        ok = false;
      } else if (field.unique || field.sequence) {
        ctx.error(
          names,
          "invalid-value",
          `${model.name}.${name} is unique by itself${field.sequence ? " (a number counting up)" : ""}, so ${fields.join(" and ")} together add nothing; remove one.`,
        );
        ok = false;
      }
    }
    if (ok) together.push({ fields, scope });
  }
  if (together.length) {
    model.unique = together;
    ctx.mark(`unique:${model.name}`, keyNode);
  }
}

export { readUniqueTogether };
