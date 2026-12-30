// A field's formula and its examples (../models.ts): read as written, then type-checked once every
// model is known, with cycles between computed fields refused.
import { isScalar, isSeq, type ParsedNode } from "yaml";
import { type At, checkKeys, mapEntries, type ParseContext, readString } from "../../context.js";
import {
  checkFormula,
  type Expr,
  FormulaError,
  fieldsUsed,
  fitsType,
  parseFormula,
  valueTypeOf,
} from "../../formula.js";
import type { FieldExample, FieldIR, FieldValue, ModelIR } from "../../ir.js";
import { capitalize } from "../../naming.js";
import { didYouMean } from "../../suggest.js";
import { exampleKind, formulaHint } from "../field-type.js";

/** Parses a formula, reporting problems at the formula's position. */
function readFormula(ctx: ParseContext, node: ParsedNode | null, where: string): Expr | undefined {
  const text = readString(ctx, node, `The formula of ${where}`);
  if (text === undefined) return undefined;
  try {
    return parseFormula(text);
  } catch (error) {
    if (!(error instanceof FormulaError)) throw error;
    ctx.error(node, "invalid-formula", `${capitalize(where)}: ${error.message}`, error.hint);
    return undefined;
  }
}

/** Examples: a list of { input: { field: value }, expected: value }. */
function readExamples(ctx: ParseContext, node: ParsedNode | null, where: string): FieldExample[] {
  if (!isSeq(node)) {
    ctx.error(node, "expected-list", `The examples of ${where} must be a list.`);
    return [];
  }
  const examples: FieldExample[] = [];
  for (const item of node.items as ParsedNode[]) {
    const entries = mapEntries(ctx, item, `an example of ${where}`) ?? [];
    const known = checkKeys(ctx, entries, `an example of ${where}`, {
      allowed: ["input", "expected"],
    });
    const input = known.find((e) => e.key === "input");
    const expected = known.find((e) => e.key === "expected");
    if (!input || !expected) {
      ctx.error(item, "missing-key", `An example of ${where} needs "input" and "expected".`);
      continue;
    }
    // Each value is checked once every field is known, at its own place.
    const at = `examples:${where}:${examples.length}`;
    const values: Record<string, FieldValue | null> = {};
    for (const entry of mapEntries(ctx, input.value, "the input of an example") ?? []) {
      values[entry.key] = scalarValue(ctx, entry.value);
      ctx.mark(`${at}:input:${entry.key}`, entry.value);
    }
    ctx.mark(`${at}:expected`, expected.value);
    examples.push({ input: values, expected: scalarValue(ctx, expected.value) });
  }
  return examples;
}

function scalarValue(ctx: ParseContext, node: ParsedNode | null): FieldValue | null {
  if (node === null || (isScalar(node) && node.value === null)) return null;
  if (isScalar(node) && ["string", "number", "boolean"].includes(typeof node.value)) {
    return node.value as FieldValue;
  }
  ctx.error(
    node,
    "invalid-example",
    'Example values must be single values, like 150, "standard" or true.',
  );
  return null;
}

/** Whether an example's value is of its field's kind; reported where it stands when it is not. */
export function checkExampleValue(
  ctx: ParseContext,
  at: At,
  what: string,
  field: FieldIR,
  value: FieldValue,
): boolean {
  const kind = exampleKind(field, value);
  if (kind)
    ctx.error(at, "invalid-example", `${what} must be ${kind}, not ${JSON.stringify(value)}.`);
  return !kind;
}

/**
 * Type-checks formulas and formula defaults once every model is known (aggregates read
 * other models), rejects cycles between computed fields, and checks examples' inputs and values.
 */
export function checkFormulas(ctx: ParseContext, models: ModelIR[]): void {
  for (const model of models) checkModelFormulas(ctx, model, models);
}

/** The formulas, defaults and examples of one model (or a calculator, which is one to them). */
export function checkModelFormulas(ctx: ParseContext, model: ModelIR, models: ModelIR[]): void {
  for (const field of model.fields) {
    const where = `field "${model.name}.${field.name}"`;
    const expected = valueTypeOf({ ...field, type: field.type });
    for (const [kind, expr] of [
      ["formula", field.formula],
      ["default", field.defaultFormula],
    ] as const) {
      if (!expr) continue;
      try {
        const actual = checkFormula(expr, model, models);
        if (!fitsType(actual, expected))
          throw new FormulaError(
            `The ${kind === "formula" ? "formula" : "default"} gives a ${actual}, but the field is a ${expected ?? "relation"}.`,
            0,
          );
        if (kind === "default" && fieldsUsed(expr).includes(field.name)) {
          throw new FormulaError(`A default cannot use the field itself.`, 0);
        }
      } catch (error) {
        if (!(error instanceof FormulaError)) throw error;
        ctx.error(
          ctx.at(`${kind}:${where}`),
          "invalid-formula",
          `${capitalize(where)}: ${error.message}`,
          // A default that is one name in brackets, "(mobile)", may be meant as a text.
          kind === "default" && expr.kind === "field" ? formulaHint(field, error.hint) : error.hint,
        );
      }
    }
    const cycle = field.formula && cycleOf(model, field, models);
    if (cycle) {
      ctx.error(
        ctx.at(`formula:${where}`),
        "formula-cycle",
        `${capitalize(where)} depends on itself through other formulas.`,
        `${model.name}.${field.name} reads ${cycle.map((s) => `${s.model.name}.${s.field.name}`).join(", which reads ")}.`,
      );
    }
    for (const [i, example] of (field.examples ?? []).entries()) {
      const at = `examples:${where}:${i}`;
      const named = `an example of ${where}`;
      if (example.expected !== null)
        checkExampleValue(
          ctx,
          ctx.at(`${at}:expected`),
          `"expected" in ${named}`,
          field,
          example.expected,
        );
      for (const [key, value] of Object.entries(example.input)) {
        const input = model.fields.find((f) => f.name === key);
        if (!input || input.formula) {
          ctx.error(
            ctx.at(`examples:${where}`),
            "invalid-example",
            `An example of ${where} uses "${key}", which is not a stored field of ${model.name}.`,
            didYouMean(
              key,
              model.fields.filter((f) => !f.formula).map((f) => f.name),
            ),
          );
        } else if (value !== null) {
          checkExampleValue(
            ctx,
            ctx.at(`${at}:input:${key}`),
            `"${key}" in ${named}`,
            input,
            value,
          );
        }
      }
    }
  }
}

interface Computed {
  model: ModelIR;
  field: FieldIR;
}

/** The computed fields a formula on `model` reads: the record's own, and those of the records in its lists. */
function computedRead(expr: Expr, model: ModelIR, models: ModelIR[]): Computed[] {
  const named = (of: ModelIR | undefined, name: string | undefined): Computed[] => {
    const field = of?.fields.find((f) => f.name === name);
    return of && field?.formula ? [{ model: of, field }] : [];
  };
  switch (expr.kind) {
    case "field":
      return named(model, expr.name);
    case "unary":
      return computedRead(expr.operand, model, models);
    case "binary":
      return [expr.left, expr.right].flatMap((e) => computedRead(e, model, models));
    case "call":
      return expr.args.flatMap((e) => computedRead(e, model, models));
    case "aggregate": {
      const type = model.fields.find((f) => f.name === expr.list)?.type;
      const listed = type?.kind === "relation" && models.find((m) => m.name === type.model);
      return [
        // COUNT counts the records, whatever they hold.
        ...(listed && expr.name !== "COUNT" ? named(listed, expr.field) : []),
        ...(expr.value ? computedRead(expr.value, model, models) : []),
      ];
    }
    default:
      return [];
  }
}

/** The way from a computed field back to itself through the formulas it reads, if there is one. */
function cycleOf(model: ModelIR, field: FieldIR, models: ModelIR[]): Computed[] | undefined {
  const seen = new Set<FieldIR>();
  const back = (from: Computed): Computed[] | undefined => {
    for (const next of computedRead(from.field.formula as Expr, from.model, models)) {
      if (next.field === field) return [next];
      if (seen.has(next.field)) continue;
      seen.add(next.field);
      const rest = back(next);
      if (rest) return [next, ...rest];
    }
    return undefined;
  };
  return back({ model, field });
}

export { readExamples, readFormula };
