import { type FieldIR, type ModelIR, storesPictures, titleField } from "./ir.js";

/**
 * The columns a list shows when its page names none: the title, a picture, the required fields,
 * then the rest, in the spec's order, five at most, never a long text but the title: a model
 * with no short text (a message: its words, who sent it) is titled by its first long text, or its
 * list would say nothing of what each record is. The app and Studio both go by this. An order's `lines`
 * (orderOf) come after its title: what was ordered is what its list is read for.
 */
export function defaultColumns(model: ModelIR, lines?: string): string[] {
  const title = titleField(model);
  const rank = (f: FieldIR) =>
    f.name === title ? 0 : f.name === lines || storesPictures(f) ? 1 : f.required ? 2 : 3;
  return model.fields
    .filter((f) => f.name === lines || !(f.type.kind === "relation" && f.type.many))
    .filter(
      (f) =>
        f.name === title ||
        !(
          f.type.kind === "scalar" &&
          ["text", "markdown", "file", "files", "sound"].includes(f.type.name)
        ),
    )
    .map((f, i) => ({ f, i }))
    .sort((a, b) => rank(a.f) - rank(b.f) || a.i - b.i)
    .slice(0, 5)
    .map(({ f }) => f.name);
}
