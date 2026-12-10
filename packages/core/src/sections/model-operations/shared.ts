// What the model operations (../model-operations.ts) share: the model or calculator and the field
// an operation names, the checks of a field's name and type, and where a field lives.
import type { FieldIR, ModelIR, SpecIR } from "../../ir.js";
import { OperationError } from "../../operation.js";
import { parseFieldShorthand } from "../field-type.js";
import { FIELD_NAME_PATTERN, nameRule } from "../names.js";

export const name = { type: "string", minLength: 1 };

/**
 * The model named, or a calculator page's fields as a model (docs/design/calculator.md): the
 * field operations work on a calculator as on a model, at its own place in the spec.
 */
export function model(ir: SpecIR, name: string): ModelIR {
  const found = ir.models.find((m) => m.name === name);
  if (found) return found;
  const page = ir.pages.find((p) => p.id === name && p.pattern.kind === "calculator");
  if (page && page.pattern.kind === "calculator")
    return { name, fields: page.pattern.calculator.fields };
  throw new OperationError(`There is no model named "${name}".`);
}

/** Whether a name is a calculator page's, whose fields live under the page. */
export function isCalculator(ir: SpecIR, name: string): boolean {
  return ir.pages.some((p) => p.id === name && p.pattern.kind === "calculator");
}

export function field(ir: SpecIR, modelName: string, name: string): FieldIR {
  const found = model(ir, modelName).fields.find((f) => f.name === name);
  if (!found) throw new OperationError(`Model "${modelName}" has no field named "${name}".`);
  return found;
}

export function checkFieldName(name: string): void {
  if (!FIELD_NAME_PATTERN.test(name)) {
    throw new OperationError(nameRule("field", name));
  }
}

export function checkType(type: string): void {
  const parsed = parseFieldShorthand(type);
  if (!parsed.ok) throw new OperationError(parsed.message + (parsed.hint ? ` ${parsed.hint}` : ""));
}

/** Where a field lives (a calculator's under its page); smithable.content.yml keys texts the same way. */
export function fieldPath(m: string, f: string, ir?: SpecIR) {
  return ir && isCalculator(ir, m)
    ? ["pages", m, "calculator", "fields", f]
    : ["models", m, "fields", f];
}
