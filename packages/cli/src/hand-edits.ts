import { existsSync } from "node:fs";
import { join } from "node:path";
import { columnOf, convertedValue, unsaidChanges } from "@smithable/adapter-tanstack";
import {
  camel,
  type FieldIR,
  kebab,
  SCALAR_TYPES,
  type ScalarType,
  type SpecIR,
  storageOf,
} from "@smithable/core";
import { isOldAppCard } from "./card.js";
import { showAt } from "./managed.js";
import { treeText } from "./secrets.js";
import { isNode, type Node, program } from "./surface-check.js";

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

type Snapshot = { tables?: Record<string, { columns?: Record<string, { type?: string }> }> };
type PriorKind = ScalarType | "choice" | "relation" | "user";

function objectProperties(node: unknown): Map<string, Node> | undefined {
  if (!isNode(node) || node.type !== "ObjectExpression" || !Array.isArray(node.properties))
    return undefined;
  const properties = new Map<string, Node>();
  for (const prop of node.properties) {
    if (
      !isNode(prop) ||
      (prop.type !== "ObjectProperty" && prop.type !== "ObjectMethod") ||
      prop.computed ||
      !isNode(prop.key)
    )
      return undefined;
    const key = prop.key.type === "Identifier" ? prop.key.name : prop.key.value;
    // Translated labels are getters. Keep them opaque and still detect duplicate keys.
    const value = prop.type === "ObjectMethod" ? prop : prop.value;
    if (typeof key !== "string" || properties.has(key) || !isNode(value)) return undefined;
    properties.set(key, value);
  }
  return properties;
}

/** Read the model's exported field list without evaluating generated or project code. */
function priorFields(text: string, model: string) {
  const name = `${camel(model)}Ui`;
  const body = program(text, false).body as Node[];
  const declarations = body.flatMap((statement) => {
    const declaration = statement.declaration;
    return statement.type === "ExportNamedDeclaration" &&
      isNode(declaration) &&
      declaration.type === "VariableDeclaration" &&
      Array.isArray(declaration.declarations)
      ? (declaration.declarations as Node[]).filter(
          (entry) => isNode(entry.id) && entry.id.type === "Identifier" && entry.id.name === name,
        )
      : [];
  });
  const fields = objectProperties(
    declarations.length === 1 ? declarations[0]?.init : undefined,
  )?.get("fields");
  if (fields?.type !== "ArrayExpression" || !Array.isArray(fields.elements)) return undefined;
  const kept = new Map<string, { name: string; kind: PriorKind }>();
  for (const entry of fields.elements) {
    const props = objectProperties(entry);
    const field = props?.get("name"),
      kind = props?.get("kind"),
      computed = props?.get("computed");
    if (
      field?.type !== "StringLiteral" ||
      typeof field.value !== "string" ||
      kind?.type !== "StringLiteral" ||
      typeof kind.value !== "string" ||
      (computed && computed.type !== "BooleanLiteral")
    )
      return undefined;
    if (computed?.value === true) continue;
    const name = field.value,
      type = kind.value;
    if (type !== "choice" && !refers(type) && !(SCALAR_TYPES as readonly string[]).includes(type))
      return undefined;
    // The generated UI name is the stored key, including Id for references.
    const reference = refers(type);
    if (reference && !name.endsWith("Id")) return undefined;
    const key = columnOf(model, name).column;
    if (kept.has(key)) return undefined;
    kept.set(key, { name: reference ? name.slice(0, -2) : name, kind: type as PriorKind });
  }
  return kept;
}

const refers = (kind: string) => kind === "relation" || kind === "user";

/**
 * The fields whose type was changed in smithable.yml by hand where the stored values have to be
 * converted, which only changeField does. The database cannot tell (an int and an amount of money
 * are both an integer, and 8 would be read as 0.08), so what the field was is read from the
 * model's module as it was last generated, by the column it is kept in: a reference `customer` and a
 * field `customerId` have the same one.
 */
function retyped(dir: string, ir: SpecIR, snapshot: Snapshot): string[] {
  return ir.models.flatMap((model) => {
    const path = `src/generated/${kebab(model.name)}.ts`;
    const previous = snapshot.tables?.[columnOf(model.name, "id").table]?.columns;
    const persisted = model.fields.filter(
      (field) =>
        storageOf(field) !== "none" &&
        Object.hasOwn(
          previous ?? {},
          columnOf(model.name, field.name, storageOf(field) === "reference").column,
        ),
    );
    const ambiguous = `The previous field types for ${model.name} could not be verified. Restore its last generated module before generating again.`;
    // An INTEGER column cannot distinguish an amount from a count, timestamp, flag, or reference.
    const ambiguousInteger = (column: string) =>
      previous?.[column]?.type?.toLowerCase() === "integer";
    let kept: ReturnType<typeof priorFields>;
    try {
      // Taken away to be written anew: as the project has it committed.
      const text = existsSync(join(dir, path))
        ? treeText(join(dir, path))
        : showAt(dir, "HEAD", path);
      // The old generated app card sometimes occupied the Card model's path.
      if (!text || isOldAppCard(path, text)) {
        return persisted.some((field) =>
          ambiguousInteger(
            columnOf(model.name, field.name, storageOf(field) === "reference").column,
          ),
        )
          ? [ambiguous]
          : [];
      }
      kept = priorFields(text, model.name);
    } catch {
      return persisted.length ? [ambiguous] : [];
    }
    if (!kept) return persisted.length ? [ambiguous] : [];
    return model.fields.flatMap((field) => {
      if (storageOf(field) === "none") return [];
      const reference = storageOf(field) === "reference";
      const { column } = columnOf(model.name, field.name, reference);
      const was = kept.get(column);
      if (!was) return ambiguousInteger(column) ? [ambiguous] : [];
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
    unsaid = [
      ...unsaidChanges(snapshot, ir),
      ...retyped(dir, ir, JSON.parse(snapshot) as Snapshot),
    ];
  } catch {
    return undefined;
  }
  if (!unsaid.length) return undefined;
  return `smithable.yml was changed by hand in a way only an operation can carry out:\n${unsaid.map((line) => `  ${line}\n`).join("")}Nothing was written. Put smithable.yml back as it was there, then use the operation.\n`;
}
