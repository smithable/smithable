// Calculator pages: a calculator's schema, its reader and its pattern (../patterns.ts).

import { isScalar as isScalarNode, isSeq, type ParsedNode } from "yaml";
import { checkKeys, mapEntries, type ParseContext } from "../context.js";
import {
  type CalculatorExample,
  type CalculatorIR,
  type FieldIR,
  type FieldValue,
  isSound,
  storesFiles,
  storesPictures,
} from "../ir.js";
import { capitalize } from "../naming.js";
import type { PagePattern } from "../patterns.js";
import type { JsonSchema } from "../section.js";
import { checkExampleValue, checkModelFormulas, readField } from "../sections/models.js";
import { calculatorOperations } from "../sections/page-operations.js";
import { didYouMean } from "../suggest.js";

/** A calculator's schema: a page's, and a landing section's (`estimate: { calculator: … }`). */
export const CALCULATOR_SCHEMA: JsonSchema = {
  type: "object",
  required: ["fields"],
  additionalProperties: false,
  properties: {
    fields: {
      type: "object",
      description: "Fields as a model's: entered ones are the inputs, formula fields the results.",
      additionalProperties: true,
    },
    examples: {
      type: "array",
      description: "Inputs and the results they must give; each becomes a test.",
      items: {
        type: "object",
        required: ["input", "expected"],
        properties: {
          input: { type: "object", description: "The values entered." },
          expected: { type: "object", description: "The results they must give." },
        },
      },
    },
  },
  description: "Inputs and results computed as you type, stored nowhere.",
};

/**
 * A calculator's fields, written as a model's, and its examples. No references, lists or
 * pictures (nothing to point at), nothing required or unique (nothing is stored). The formulas
 * are checked as a model's are, over the calculator's own fields.
 */
export function readCalculator(
  ctx: ParseContext,
  node: ParsedNode | null,
  where: string,
  /** The calculator's name for messages and formula marks, e.g. "mortgage" or "home.estimate". */
  name: string,
): CalculatorIR | undefined {
  const entries = mapEntries(ctx, node, `"calculator" in ${where}`);
  if (!entries) return undefined;
  const known = checkKeys(ctx, entries, `"calculator" in ${where}`, {
    allowed: ["fields", "examples"],
  });
  const fieldsEntry = known.find((e) => e.key === "fields");
  if (!fieldsEntry) {
    ctx.error(node, "missing-key", `${capitalize(where)} needs "fields": its inputs and results.`);
    return undefined;
  }
  // Judged by its own fields: a model's field that cannot be read says nothing about these.
  const unreadField = ctx.unreadField;
  ctx.unreadField = false;
  let unread = false;
  const fields: FieldIR[] = [];
  for (const entry of mapEntries(ctx, fieldsEntry.value, `the fields of ${where}`) ?? []) {
    const field = readField(ctx, name, entry);
    if (!field) {
      unread = true;
      continue;
    }
    const fieldWhere = `field "${name}.${field.name}"`;
    const unfit =
      field.type.kind === "relation"
        ? "cannot refer to records"
        : storesPictures(field)
          ? "cannot be a picture"
          : storesFiles(field)
            ? `cannot be a ${isSound(field) ? "sound" : "document"}`
            : field.unique
              ? "cannot be unique"
              : field.required && !field.formula
                ? 'cannot be required ("!"): nothing is stored, and an empty input counts as 0'
                : undefined;
    if (unfit) {
      ctx.error(
        entry.value ?? entry.keyNode,
        "invalid-field",
        `${capitalize(fieldWhere)} in a calculator ${unfit}.`,
      );
      unread = true;
      continue;
    }
    fields.push(field);
  }
  ctx.unreadField = unread;
  if (!fields.some((f) => f.formula))
    ctx.warning(
      fieldsEntry.keyNode,
      "calculator-no-result",
      `${capitalize(where)} has no formula field, so it calculates nothing.`,
    );
  const examples: CalculatorExample[] = [];
  const examplesEntry = known.find((e) => e.key === "examples");
  if (examplesEntry) {
    const items = isSeq(examplesEntry.value) ? (examplesEntry.value.items as ParsedNode[]) : [];
    if (!isSeq(examplesEntry.value))
      ctx.error(
        examplesEntry.value,
        "expected-list",
        `"examples" in ${where} is a list of { input, expected }.`,
      );
    for (const item of items) {
      const parts = checkKeys(
        ctx,
        mapEntries(ctx, item, `an example of ${where}`) ?? [],
        `an example of ${where}`,
        {
          allowed: ["input", "expected"],
        },
      );
      const read = (
        key: "input" | "expected",
        allow: (f: FieldIR) => boolean,
      ): Record<string, FieldValue> | undefined => {
        const part = parts.find((e) => e.key === key);
        if (!part) {
          ctx.error(item, "missing-key", `An example of ${where} needs "${key}".`);
          return undefined;
        }
        const values: Record<string, FieldValue> = {};
        for (const v of mapEntries(ctx, part.value, `"${key}" of an example of ${where}`) ?? []) {
          const field = fields.find((f) => f.name === v.key);
          if (!field || !allow(field)) {
            ctx.error(
              v.keyNode,
              "invalid-example",
              `"${v.key}" is not ${key === "input" ? "an input" : "a result"} of ${where}.`,
              didYouMean(
                v.key,
                fields.filter(allow).map((f) => f.name),
              ),
            );
            continue;
          }
          const value = isScalarNode(v.value) ? v.value.value : undefined;
          if (
            typeof value === "string" ||
            typeof value === "number" ||
            typeof value === "boolean"
          ) {
            if (
              checkExampleValue(ctx, v.value, `"${v.key}" in an example of ${where}`, field, value)
            )
              values[v.key] = value;
          } else
            ctx.error(
              v.value,
              "invalid-value",
              `"${v.key}" in an example of ${where} must be a single value.`,
            );
        }
        return values;
      };
      const input = read("input", (f) => !f.formula);
      const expected = read("expected", (f) => Boolean(f.formula));
      if (input && expected) examples.push({ input, expected });
    }
  }
  // The formulas, defaults and cycles, as for a model, over the calculator's own fields.
  checkModelFormulas(ctx, { name, fields }, []);
  ctx.unreadField = unreadField;
  return { fields, examples };
}

export const calculator: PagePattern<"calculator"> = {
  kind: "calculator",
  schema: CALCULATOR_SCHEMA,
  example: "calculator: { fields: { … } }",
  parse(ctx, value, where) {
    const name = /page "([^"]+)"/.exec(where)?.[1] ?? "calculator";
    const calculator = readCalculator(ctx, value, where, name);
    return calculator ? { kind: "calculator", calculator } : undefined;
  },
  models: () => [],
  icon: "chart",
  inMenu: true,
  parts: () => ({ results: "results" }),
  operations: calculatorOperations,
};
