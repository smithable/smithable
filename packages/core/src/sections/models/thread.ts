// A model's `thread` (../models.ts): its records as the messages of a conversation, read as
// written and followed when a field is renamed or removed.

import { checkKeys, type Entry, mapEntries, type ParseContext, readString } from "../../context.js";
import type { YamlEditor, YamlValue } from "../../edit.js";
import { type FieldIR, type ModelIR, type ThreadIR, USER_MODEL } from "../../ir.js";
import { missingIn } from "../../plain.js";

/**
 * A model's `thread` (docs/design/conversation.md §2): which field is a message's body (text,
 * markdown or string), who wrote it (a person or an email) and which side is ours (a two-valued
 * choice and one of its values). Each part optional; the rest is read from the fields.
 */
export function readThread(ctx: ParseContext, model: ModelIR, { value, keyNode }: Entry): void {
  const where = `"thread" of "${model.name}"`;
  const entries = mapEntries(ctx, value, where);
  if (!entries) return;
  const known = checkKeys(ctx, entries, where, { allowed: ["body", "author", "side"] });
  const thread: ThreadIR = {};
  const field = (name: string, what: string, fits: (f: FieldIR) => boolean, kinds: string) => {
    const f = model.fields.find((x) => x.name === name);
    if (!f) {
      ctx.error(
        keyNode,
        "unknown-field",
        `${model.name} has no field named "${name}" (${what} of ${where}).`,
        ...missingIn(model.name, "field", name, []),
      );
      return undefined;
    }
    if (!fits(f)) {
      ctx.error(
        keyNode,
        "invalid-value",
        `${model.name}.${name} cannot be the ${what} of a thread: it is ${kinds}.`,
      );
      return undefined;
    }
    return f;
  };
  const scalar = (f: FieldIR, ...names: string[]) =>
    f.type.kind === "scalar" && names.includes(f.type.name);
  const body = known.find((e) => e.key === "body");
  if (body) {
    const name = readString(ctx, body.value, `"body" of ${where}`);
    if (
      name &&
      field(
        name,
        "body",
        (f) => scalar(f, "text", "markdown", "string"),
        "a text, markdown or string field",
      )
    )
      thread.body = name;
  }
  const author = known.find((e) => e.key === "author");
  if (author) {
    const name = readString(ctx, author.value, `"author" of ${where}`);
    if (
      name &&
      field(
        name,
        "author",
        (f) =>
          scalar(f, "email") ||
          (f.type.kind === "relation" && f.type.model === USER_MODEL && !f.type.many),
        "a field that refers to User, or an email",
      )
    )
      thread.author = name;
  }
  const side = known.find((e) => e.key === "side");
  if (side) {
    const parts = mapEntries(ctx, side.value, `"side" of ${where}`);
    if (parts) {
      const sideKnown = checkKeys(ctx, parts, `"side" of ${where}`, { allowed: ["field", "ours"] });
      const fieldEntry = sideKnown.find((e) => e.key === "field");
      const oursEntry = sideKnown.find((e) => e.key === "ours");
      const name = fieldEntry && readString(ctx, fieldEntry.value, `"field" of "side" of ${where}`);
      const ours = oursEntry && readString(ctx, oursEntry.value, `"ours" of "side" of ${where}`);
      if (!name || !ours)
        ctx.error(
          side.keyNode,
          "missing-key",
          `"side" of ${where} needs "field" (a two-valued choice) and "ours" (the value that is our side).`,
        );
      else {
        const f = field(
          name,
          "side",
          (x) => x.type.kind === "choice" && x.type.values.length === 2,
          "not a choice with two values",
        );
        if (f?.type.kind === "choice") {
          if (!f.type.values.includes(ours))
            ctx.error(
              oursEntry?.value ?? side.keyNode,
              "invalid-value",
              `"${ours}" is not one of ${model.name}.${name}'s values (${f.type.values.join(", ")}).`,
            );
          else thread.side = { field: name, ours };
        }
      }
    }
  }
  if (Object.keys(thread).length) {
    model.thread = thread;
    ctx.mark(`thread:${model.name}`, keyNode);
  }
}

/**
 * A field a model's `thread` names that is renamed (to) or removed (no to): the setting follows,
 * and goes when nothing is left.
 */
export function followThread(spec: YamlEditor, model: string, field: string, to?: string): void {
  const path = ["models", model, "thread"];
  const current = spec.get(path);
  if (typeof current !== "object" || current === null) return;
  const thread = { ...(current as Record<string, YamlValue>) };
  let touched = false;
  for (const key of ["body", "author"] as const) {
    if (thread[key] !== field) continue;
    touched = true;
    if (to) thread[key] = to;
    else delete thread[key];
  }
  const side = thread.side as { field?: string; ours?: string } | undefined;
  if (side?.field === field) {
    touched = true;
    if (to) thread.side = { ...side, field: to };
    else delete thread.side;
  }
  if (!touched) return;
  if (Object.keys(thread).length) spec.set(path, thread);
  else spec.remove(path);
}
