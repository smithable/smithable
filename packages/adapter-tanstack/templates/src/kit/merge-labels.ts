// Smithable app kit: names for a merge preview, using only values shown to its viewer.
import type { FieldUi } from "./model";

export function mergeLabels(
  records: readonly { id: number }[],
  titles: readonly string[],
  fields: readonly FieldUi[],
  shown: (name: string, index: number) => string,
): string[] {
  return records.map(({ id }, at) => {
    const title = titles[at]?.trim();
    if (!title) return `#${id}`;
    const sameName = titles.flatMap((other, index) => (other.trim() === title ? [index] : []));
    if (sameName.length < 2) return title;
    for (const field of fields) {
      const name = field.relation?.key ?? field.name;
      const values = sameName.map((index) => shown(name, index));
      if (
        values.every((value) => value && value !== "—") &&
        new Set(values).size === sameName.length
      )
        return `${title} · ${shown(name, at)}`;
    }
    return `${title} (#${id})`;
  });
}
