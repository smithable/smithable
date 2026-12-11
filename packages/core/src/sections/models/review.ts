// A model's `review` (../models.ts): the pictures and files that wait for a reviewer, read as
// written and followed when a field is renamed or removed.
import { isScalar } from "yaml";
import { type Entry, type ParseContext, readNameList, readString } from "../../context.js";
import type { YamlEditor } from "../../edit.js";
import { isUpload, type ModelIR } from "../../ir.js";
import { capitalize } from "../../naming.js";
import { didYouMean } from "../../suggest.js";

/**
 * A field named in a model's `review` list that is renamed (to) or removed (no to): the list
 * follows, and goes when it is left empty. `review: all` names no field and needs nothing.
 */
export function followReview(spec: YamlEditor, model: string, field: string, to?: string): void {
  const path = ["models", model, "review"];
  const listed = spec.get(path);
  if (!Array.isArray(listed) || !listed.includes(field)) return;
  const next = listed.flatMap((f) => (f === field ? (to ? [to] : []) : [f as string]));
  if (next.length) spec.set(path, next);
  else spec.remove(path);
}

/**
 * A model's `review` (docs/design/file-review.md): `all`, every picture and file field, or a
 * list of them. A name that is no such field is an error; `all` with none is a warning.
 */
export function readReview(ctx: ParseContext, model: ModelIR, { value }: Entry): void {
  const uploads = model.fields.filter(isUpload).map((f) => f.name);
  const where = `"review" of "${model.name}"`;
  if (isScalar(value)) {
    if (readString(ctx, value, where) !== "all") {
      ctx.error(
        value,
        "invalid-value",
        `${capitalize(where)} is "all" or a list of picture and file fields.`,
      );
      return;
    }
    if (!uploads.length) {
      ctx.warning(
        value,
        "review-nothing",
        `${model.name} has no picture or file field, so "review: all" holds nothing.`,
        `Remove "review", or add a picture or file field.`,
      );
      return;
    }
    model.review = uploads;
    return;
  }
  const named = readNameList(ctx, value, where);
  const fields: string[] = [];
  for (const { name, at } of named) {
    if (uploads.includes(name)) {
      if (!fields.includes(name)) fields.push(name);
      continue;
    }
    const field = model.fields.find((f) => f.name === name);
    ctx.error(
      at,
      "review-not-file",
      field
        ? `"${name}" of ${model.name} is not a picture or a file, so there is nothing to review.`
        : `${model.name} has no field named "${name}".`,
      field
        ? `Review lists picture, pictures, file and files fields: ${uploads.join(", ") || "none here"}.`
        : didYouMean(name, uploads),
    );
  }
  if (fields.length) model.review = fields;
}
