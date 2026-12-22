// `smithable record-kinds`: which kinds of records the project's own database holds, by their
// plural names, for a host that tells the owner what stays behind when the app is published.
// Names only, never a record.
import { columnOf, plural } from "@smithable/adapter-tanstack";
import { emptyContent, humanize } from "@smithable/core";
import { countValues } from "./database.js";
import type { Io } from "./io.js";
import { loadSpec } from "./validate.js";

export function recordKinds(dir: string, io: Io): number {
  const { ir, content = emptyContent() } = loadSpec(dir, io);
  if (!ir) return 1;
  const kinds = ir.models.flatMap((model) => {
    const { table } = columnOf(model.name, "id");
    // What is in the trash is not a record the owner sees.
    const counts = countValues(dir, table, model.trash ? "deleted_at" : "id");
    const rows = counts ? counts.total - (model.trash ? counts.filled : 0) : 0;
    return rows > 0
      ? [content.models[model.name]?.pluralLabel ?? humanize(plural(model.name))]
      : [];
  });
  io.out(`${JSON.stringify(kinds)}\n`);
  return 0;
}
