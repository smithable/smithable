// What a model's rules ask of a write: its locks, its computed conditions, and the values only
// the app itself sets.

import { closedLists, type FieldIR, type ModelIR, type SpecIR } from "@smithable/core";

/** Whether a field of the model is locked, so its change checks take what changes it (A 153). */
export function hasLocks(model: ModelIR, ir: SpecIR): boolean {
  return (
    model.fields.some((f) => lockOf(model, f)) ||
    // Another record's list closes the whole record (closed-lines.md).
    closedLists(ir).some((c) => c.child.name === model.name)
  );
}

/**
 * A field's lock (record-rules.md §2): always, while the record fits a condition, or none. The
 * reference a record belongs through is locked once the record exists: a message is never moved
 * to another case (support-portal-path.md §2). A list's own lock is not one of its record's
 * fields: it closes the records in the list (data/closed.ts).
 */
export function lockOf(model: ModelIR, f: FieldIR): FieldIR["locked"] {
  if (f.type.kind === "relation" && f.type.many) return undefined;
  return f.locked ?? (model.ownerKind === "through" && f.name === model.ownedBy ? true : undefined);
}

/**
 * Whether the model's rules name a computed field (record-rules.md §5), so its change checks read
 * the record as the page loads it, its formulas worked out (A 153).
 */
export function checksLoaded(model: ModelIR): boolean {
  const formulaNames = new Set(model.fields.filter((f) => f.formula).map((f) => f.name));
  return model.fields.some((f) =>
    [lockOf(model, f), f.requiredWhen].some(
      (c) => c && c !== true && Object.keys(c).some((k) => formulaNames.has(k)),
    ),
  );
}

/**
 * What the app keeps about a record itself, never given by a form, the API or an action: when and
 * by whom it went to the trash and with what, and its payment hold. Writing them is the trash's
 * and the payment's own work, straight to the table.
 */
export function systemKeys(model: ModelIR): string[] {
  return [
    ...(model.trash ? ["deletedAt", "deletedBy", "deletedWith"] : []),
    ...(model.heldByPayment ? ["payHeldAt"] : []),
  ];
}

/** The given values without what the app keeps itself, whatever the schema they came through. */
export function withoutSystem(model: ModelIR, given: string): string {
  const keys = systemKeys(model);
  return keys.length
    ? `(Object.fromEntries(Object.entries(${given}).filter(([key]) => !${JSON.stringify(keys)}.includes(key))) as typeof ${given})`
    : given;
}
