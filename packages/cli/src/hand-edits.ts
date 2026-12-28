import { existsSync } from "node:fs";
import { join } from "node:path";
import { columnOf, convertedValue, unsaidChanges } from "@smithable/adapter-tanstack";
import { type FieldIR, kebab, type SpecIR, storageOf } from "@smithable/core";
import { showAt } from "./managed.js";
import { treeText } from "./secrets.js";

/** The snapshot of the project's newest migration. Undefined without one, or when it cannot be read. */
function newestSnapshot(dir: string): string | undefined {
  const meta = join(dir, "drizzle", "meta");
  if (!existsSync(join(meta, "_journal.json"))) return undefined;
  try {
    const { entries } = JSON.parse(treeText(join(meta, "_journal.json"))) as {
      entries: { idx: number }[];
    };
    const last = entries.at(-1);
    return last && treeText(join(meta, `${String(last.idx).padStart(4, "0")}_snapshot.json`));
  } catch {
    return undefined;
  }
}

/** Whether the project's newest migration has the payments' tables, the kit's and not a model's. */
export function keepsPayments(dir: string): boolean {
  try {
    const { tables } = JSON.parse(newestSnapshot(dir) ?? "{}") as {
      tables?: Record<string, { columns: Record<string, unknown> }>;
    };
    return Boolean(tables?.payments?.columns.provider_mode && tables.payment_refunds);
  } catch {
    return false;
  }
}

/**
 * The fields whose type was changed in smithable.yml by hand where the stored values have to be
 * converted, which only changeField does. The database cannot tell (an int and an amount of money
 * are both an integer, and 8 would be read as 0.08), so what the field was is read from the
 * model's module as it was last generated, by the column it is kept in: a reference `customer` and a
 * field `customerId` have the same one.
 */
function retyped(dir: string, ir: SpecIR): string[] {
  return ir.models.flatMap((model) => {
    const path = `src/generated/${kebab(model.name)}.ts`;
    // Taken away to be written anew: as the project has it committed.
    const text = existsSync(join(dir, path))
      ? treeText(join(dir, path))
      : showAt(dir, "HEAD", path);
    if (!text) return [];
    // However it is laid out or quoted since; the model's own fields stand the furthest out.
    const found: { depth: number; name: string; kind: string }[] = [];
    let open = 0;
    for (const [token, name, kind] of text.matchAll(
      /\bname: ["']([^"']+)["'],\s*(?:label: (?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'),\s*)?kind: ["']([a-z]+)["'],\s*required: \w+\b(?!,\s*computed: true)|\/\/.*|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|[[{\]}]/g,
    )) {
      if (name && kind) found.push({ depth: open, name, kind });
      else if (token === "{" || token === "[") open += 1;
      else if (token === "}" || token === "]") open -= 1;
    }
    const depth = Math.min(...found.map((f) => f.depth));
    const refers = (kind: string) => kind === "relation" || kind === "user";
    const kept = new Map(
      found
        .filter((f) => f.depth === depth)
        .map((f) => [columnOf(model.name, f.name, refers(f.kind)).column, f]),
    );
    return model.fields.flatMap((field) => {
      const reference = storageOf(field) === "reference";
      const was = kept.get(columnOf(model.name, field.name, reference).column);
      if (!was || storageOf(field) === "none") return [];
      const { kind } = was;
      if (refers(kind) !== reference)
        return [
          `${model.name}.${was.name} was ${refers(kind) ? "a reference" : "a value"}, and ${model.name}.${field.name} would read what is saved in it as ${reference ? "a reference" : "a value"}: both are kept in the same column. Give ${field.name} another name.`,
        ];
      if (reference) return [];
      const type = kind === "choice" ? { kind, values: [] } : { kind: "scalar", name: kind };
      if (convertedValue({ ...field, type } as FieldIR, field, "x") === undefined) return [];
      const now = field.type.kind === "scalar" ? field.type.name : "a choice";
      return [
        `${model.name}.${field.name} was ${kind === "choice" ? "a choice" : kind} and is now ${now}: the values saved in it have to be converted. To change its type, use "smithable op changeField ${model.name} ${field.name} <type>".`,
      ];
    });
  });
}

/**
 * Why the project's schema cannot move on from its newest migration to this spec: a field, a model or
 * a section that keeps something was renamed or taken out in smithable.yml by hand, and only its
 * operation says which, a field's type was changed so that its values have to be converted, or a
 * required field was put in with nothing for the records already there.
 * Undefined when nothing is unsaid, or when the project has no migration yet. A journal that
 * cannot be read is runTools' to refuse.
 */
export function handEdits(dir: string, ir: SpecIR): string | undefined {
  const snapshot = newestSnapshot(dir);
  if (!snapshot) return undefined;
  let unsaid: string[];
  try {
    unsaid = [...unsaidChanges(snapshot, ir), ...retyped(dir, ir)];
  } catch {
    return undefined;
  }
  if (!unsaid.length) return undefined;
  return `smithable.yml was changed by hand in a way only an operation can carry out:\n${unsaid.map((line) => `  ${line}\n`).join("")}Nothing was written. Put smithable.yml back as it was there, then use the operation.\n`;
}
