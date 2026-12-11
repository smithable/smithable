// What a write fills in and names: formula defaults in order, the reference the database
// refused, and whether a stored file is still on a record.

import { type FieldIR, fieldsUsed, type SpecIR, USER_MODEL } from "@smithable/core";
import { dataKey, modelNamed, tableRef } from "../shared.js";

/**
 * Fields with a formula default, each after the defaulted fields its formula reads, so a default
 * computed from another (dueOn from issuedOn) is filled after it. Defaults may read each other
 * (startOn from endOn and endOn from startOn, so either given fills the other): when nothing is
 * ready, the first field on such a cycle in the spec's order goes next, alone, and the sorting
 * resumes, so a field reading into the cycle still comes after the fields it reads (T1383).
 */
export function defaultOrder(fields: FieldIR[]): FieldIR[] {
  const reads = (f: FieldIR) =>
    fieldsUsed(f.defaultFormula as NonNullable<FieldIR["defaultFormula"]>).filter(
      (name) => name !== f.name,
    );
  const placed: FieldIR[] = [];
  let left = [...fields];
  const leftNamed = (name: string) => left.find((o) => o.name === name);
  // Whether following the reads among the fields left comes back to start.
  const onCycle = (start: FieldIR) => {
    const seen = new Set<string>();
    const walk = (f: FieldIR): boolean =>
      reads(f).some((name) => {
        if (name === start.name) return true;
        const next = leftNamed(name);
        if (!next || seen.has(name)) return false;
        seen.add(name);
        return walk(next);
      });
    return walk(start);
  };
  while (left.length) {
    const ready = left.filter((f) => reads(f).every((name) => !leftNamed(name)));
    // Nothing ready means every field left waits on another left, so one is on a cycle.
    const next = ready.length ? ready : [left.find(onCycle) as FieldIR];
    placed.push(...next);
    left = left.filter((f) => !next.includes(f));
  }
  return placed;
}

/** What missingReference reads of the model: its references and their labels. */
export interface MissingReferenceBlock {
  ir: SpecIR;
  pointers: FieldIR[];
  label: (f: FieldIR) => string;
}

/** missingReference: the reference of a refused add or change that names no record, by its label. */
export function missingReferenceFunction(c: MissingReferenceBlock): string {
  const { ir, pointers, label } = c;
  return `
/** The reference of an add or a change that names no record, by its label, once the database refused one. */
function missingReference(values: Record<string, unknown>): string | undefined {
${pointers
  .map((f) => {
    const target = f.type.kind === "relation" ? f.type.model : "";
    const table = target === USER_MODEL ? "schema.user" : tableRef(modelNamed(ir, target));
    const key = dataKey(f);
    return `  if (values.${key} != null && !db.select({ id: ${table}.id }).from(${table}).where(eq(${table}.id, values.${key} as never)).get()) return ${label(f)};`;
  })
  .join("\n")}
  return undefined;
}
`;
}

/** What withFormulaDefaults reads of the model: a line per field with a formula default. */
export interface FormulaDefaultsBlock {
  formulaDefaults: string[];
}

/** withFormulaDefaults: each formula default the values leave out, filled in on the server. */
export function formulaDefaultsFunction(c: FormulaDefaultsBlock): string {
  const { formulaDefaults } = c;
  return `
/**
 * A formula default (\`default: TODAY()\`) for a field the values leave out: a form fills it in before
 * it is sent, but a visitor's form that does not ask it, a field the app fills, an action that adds
 * a record and custom code leave it to the server. A value given, null too, is kept.
 */
function withFormulaDefaults<T extends Record<string, unknown>>(given: T): T {
  const values: Record<string, unknown> = { ...given };
${formulaDefaults.join("\n")}
  return values as T;
}
`;
}

/** What uses reads of the model: whether a record still shows a file. */
export interface UsesBlock {
  stillShown: (k: string, file: string) => string;
}

/** uses, for a model with pictures or documents: whether a stored file is on any record. */
export function usesFunction(c: UsesBlock): string {
  const { stillShown } = c;
  return `\n  /** Whether a stored picture or document is on any record (the trash too): a file no record has may go. */\n  uses(file: string): boolean {\n    return ${stillShown("", "file")};\n  },\n`;
}
