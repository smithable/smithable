import type { SpecIR } from "./ir.js";
import { namesAfter } from "./kept-rules.js";
import { humanize, plural } from "./naming.js";
import type { Effect } from "./operation.js";

/**
 * What new records start as, where a change gave a choice another default: a choice starts at its
 * first value (docs/ARCHITECTURE.md §2.4), so a new order of its values, or one added in front,
 * changes that too. A default that follows its value to a new name is the same one.
 */
export function changedDefaults(before: SpecIR, after: SpecIR, effects: Effect[]): string[] {
  const names = namesAfter(effects);
  return before.models.flatMap((model) => {
    const on = names.model(model.name);
    const now = after.models.find((m) => m.name === on);
    if (!now) return [];
    return model.fields.flatMap((field) => {
      const name = names.field(model.name, field.name);
      const next = now.fields.find((f) => f.name === name);
      if (field.type.kind !== "choice" || next?.type.kind !== "choice") return [];
      const renamed = effects.flatMap((e) =>
        e.kind === "change-field" && e.model === model.name && e.field === field.name
          ? [e.renamed?.[String(field.default)]]
          : [],
      )[0];
      if (next.default === (renamed || field.default)) return [];
      const as = (value: unknown) => (value === undefined ? "empty" : `as ${value}`);
      return `new ${humanize(plural(now.name)).toLowerCase()} now start ${as(next.default)}, not ${field.default ?? "empty"} (${humanize(next.name).toLowerCase()})`;
    });
  });
}
