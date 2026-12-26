// A model's `namedBy` (../models.ts): what names a record, read as written and followed when a
// field it names is renamed or removed.

import { isSeq, type ParsedNode } from "yaml";
import { type Entry, type ParseContext, readString } from "../../context.js";
import type { YamlEditor } from "../../edit.js";
import type { ModelIR, NamePartIR, SpecIR } from "../../ir.js";
import { capitalize } from "../../naming.js";
import { plainly } from "../../plain.js";
import { isTextField, partText, readNamePart } from "../name-parts.js";

/**
 * A model's `namedBy` (docs/design/inference.md): the stored string, text or markdown field that
 * names a record. Said outright, so that no rule (and never a field's name) decides the title.
 */
export function readNamedBy(
  ctx: ParseContext,
  model: ModelIR,
  models: ModelIR[],
  { value, keyNode }: Entry,
): void {
  const where = `"namedBy" of "${model.name}"`;
  const written: { text: string; at: ParsedNode }[] = [];
  if (isSeq(value)) {
    for (const item of value.items as ParsedNode[]) {
      const text = readString(ctx, item, `Each part of ${where}`);
      if (text !== undefined) written.push({ text, at: item });
    }
    if (!written.length) {
      ctx.error(keyNode, "invalid-value", `${capitalize(where)} lists no parts.`);
      return;
    }
  } else {
    const text = readString(ctx, value, where);
    if (text === undefined) return;
    written.push({ text, at: value as ParsedNode });
  }
  const parts: NamePartIR[] = [];
  for (const { text, at } of written) {
    const read = readNamePart(text, model, models);
    if ("problem" in read) {
      ctx.error(
        at,
        read.code ?? "invalid-value",
        `${capitalize(where)}: ${read.problem}`,
        read.hint,
        read.plain ? plainly(read.plain) : undefined,
      );
      return;
    }
    if (parts.some((p) => p.field === read.part.field && p.through === read.part.through)) {
      ctx.error(at, "duplicate-name", `${capitalize(where)} names ${text} twice.`);
      return;
    }
    parts.push(read.part);
  }
  model.nameParts = parts;
  // One stored text field is today's title, read by everything through titleField.
  const only = parts.length === 1 ? parts[0] : undefined;
  const f = only && !only.through ? model.fields.find((x) => x.name === only.field) : undefined;
  if (f && isTextField(f)) model.namedBy = f.name;
  ctx.mark(`namedBy:${model.name}`, keyNode);
}

/**
 * A field a name's part names that is renamed (to) or removed (no to): the part follows in every
 * model's `namedBy`, its own fields and the fields one reference away; a removed part is taken
 * out, and the key with the last one.
 */
export function followNameParts(
  spec: YamlEditor,
  ir: SpecIR,
  model: string,
  field: string,
  to?: string,
): void {
  for (const m of ir.models) {
    if (!m.nameParts?.length) continue;
    const path = ["models", m.name, "namedBy"];
    if (!spec.has(path)) continue;
    const next = m.nameParts.flatMap((p) => {
      const refModel = p.through
        ? (m.fields.find((f) => f.name === p.through)?.type as { model?: string } | undefined)
            ?.model
        : undefined;
      // The model's own field: the part itself, or the reference a far part goes through. A far
      // part's field is the other model's, even when it has the same name.
      const ownField = m.name === model && !p.through && p.field === field;
      const ownThrough = m.name === model && p.through === field;
      const far = p.through !== undefined && refModel === model && p.field === field;
      if (!ownField && !ownThrough && !far) return [p];
      if (!to) return [];
      return [
        {
          field: ownField || far ? to : p.field,
          ...(p.through ? { through: ownThrough ? to : p.through } : {}),
        },
      ];
    });
    if (next.length === m.nameParts.length && next.every((p, i) => p === m.nameParts?.[i]))
      continue;
    if (!next.length) spec.remove(path);
    else if (next.length === 1 && next[0]) spec.set(path, partText(next[0]));
    else spec.set(path, next.map(partText));
  }
}
