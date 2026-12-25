import type { Condition, FieldIR, ModelIR, SpecIR } from "./ir.js";

/**
 * A list closed by its record (docs/design/closed-lines.md): while `parent` fits `when`, no record
 * of `child` is added to its `list`, changed, moved or deleted. `back` is the reference that says
 * which record a child is in the list of.
 */
export interface ClosedList {
  parent: ModelIR;
  list: FieldIR;
  child: ModelIR;
  back: FieldIR;
  when: Condition;
}

/** Every list with a condition in `locked`, in the spec's order. */
export function closedLists(ir: SpecIR): ClosedList[] {
  return ir.models.flatMap((parent) =>
    parent.fields.flatMap((list) => {
      const { type, locked } = list;
      if (type.kind !== "relation" || !type.many || !locked || locked === true) return [];
      const child = ir.models.find((m) => m.name === type.model);
      const back = child?.fields.find(
        (f) => f.type.kind === "relation" && !f.type.many && f.type.model === parent.name,
      );
      return child && back ? [{ parent, list, child, back, when: locked }] : [];
    }),
  );
}

/** Whether two conditions are met by the same records: the same fields, each with the same values. */
export function sameCondition(a: Condition, b: Condition): boolean {
  const said = (c: Condition) =>
    JSON.stringify(
      Object.entries(c)
        .map(([key, wanted]) => [key, [wanted].flat().map(String).sort()])
        .sort(([x], [y]) => String(x).localeCompare(String(y))),
    );
  return said(a) === said(b);
}
