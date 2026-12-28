// How the formulas follow a model operation (../model-operations.ts): a field renamed, in a
// calculator's own formulas or in every model's, and a choice's values renamed.
import type { YamlEditor } from "../../edit.js";
import { renameInFormula, renameTextInFormula } from "../../formula.js";
import type { SpecIR } from "../../ir.js";
import { fieldPath } from "./shared.js";

/** Renames a field in a calculator's own formulas and examples. */
export function renameInCalculator(
  spec: YamlEditor,
  ir: SpecIR,
  page: string,
  from: string,
  to: string,
): void {
  const p = ir.pages.find((x) => x.id === page);
  if (p?.pattern.kind !== "calculator") return;
  const base = ["pages", page, "calculator"];
  for (const f of p.pattern.calculator.fields) {
    const path = [...base, "fields", f.name, "formula"];
    const text = spec.has(path) ? spec.get(path) : undefined;
    if (typeof text !== "string") continue;
    const next = renameInFormula(text, (name, list) =>
      name === from && list === undefined ? to : undefined,
    );
    if (next !== text) spec.set(path, next);
  }
  p.pattern.calculator.examples.forEach((e, i) => {
    for (const part of ["input", "expected"] as const)
      if (from in e[part]) spec.renameKey([...base, "examples", String(i), part, from], to);
  });
}

/**
 * Follows a choice field's renamed values where formulas compare with them: the model's own
 * formulas (and their examples' inputs) and `COUNTIF` over it from other models. A value whose
 * records were left empty is not followed: the formula then names a value that is gone, which
 * the check refuses.
 */
export function renameValuesInFormulas(
  spec: YamlEditor,
  ir: SpecIR,
  m: string,
  field: string,
  renamed: Record<string, string>,
): void {
  for (const x of ir.models)
    for (const f of x.fields) {
      if (!f.formula) continue;
      const path = [...fieldPath(x.name, f.name), "formula"];
      const text = spec.has(path) ? spec.get(path) : undefined;
      if (typeof text !== "string") continue;
      const next = renameTextInFormula(text, (name, list, value) => {
        const type = list === undefined ? undefined : x.fields.find((l) => l.name === list)?.type;
        const ours =
          list === undefined ? x.name === m : type?.kind === "relation" && type.model === m;
        return name === field && ours ? renamed[value] || undefined : undefined;
      });
      if (next !== text) spec.set(path, next);
      if (x.name !== m) continue;
      (f.examples ?? []).forEach((e, i) => {
        const to = renamed[String(e.input[field])];
        if (field in e.input && to)
          spec.set([...fieldPath(x.name, f.name), "examples", String(i), "input", field], to);
      });
    }
}

/**
 * Renames a field where formulas use it: the model's own formulas (and their examples' inputs),
 * the defaults worked out from it (`DATEADD(issuedOn, 30, "day")`) and aggregates over it from
 * other models (`SUM(lines.amount)`).
 */
export function renameInFormulas(
  spec: YamlEditor,
  ir: SpecIR,
  m: string,
  from: string,
  to: string,
): void {
  for (const x of ir.models)
    for (const f of x.fields) {
      if (!f.formula && !f.defaultFormula) continue;
      const listsOfM = (list: string) => {
        const type = x.fields.find((l) => l.name === list)?.type;
        return type?.kind === "relation" && type.many && type.model === m;
      };
      const rename = (name: string, list?: string) =>
        name !== from
          ? undefined
          : list === undefined
            ? x.name === m
              ? to
              : undefined
            : listsOfM(list)
              ? to
              : undefined;
      const at = fieldPath(x.name, f.name);
      // The default stands on its own, or after "=" in the type: `date = DATEADD(issuedOn, …)`.
      const written = f.formula ? [[...at, "formula"]] : [[...at, "default"], [...at, "type"], at];
      for (const path of written) {
        const text = spec.has(path) ? spec.get(path) : undefined;
        if (typeof text !== "string") continue;
        const start = f.formula || path.at(-1) === "default" ? 0 : text.indexOf("=") + 1;
        if (!start && path.at(-1) !== "formula" && path.at(-1) !== "default") continue;
        const next = text.slice(0, start) + renameInFormula(text.slice(start), rename);
        if (next !== text) spec.set(path, next);
      }
      if (x.name !== m) continue;
      (f.examples ?? []).forEach((e, i) => {
        if (from in e.input)
          spec.renameKey([...fieldPath(x.name, f.name), "examples", String(i), "input", from], to);
      });
    }
}
