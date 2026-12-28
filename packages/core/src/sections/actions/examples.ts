// A custom action's examples (../actions.ts): the tests the app runs.
import { isScalar, isSeq, type ParsedNode } from "yaml";
import {
  checkKeys,
  type Entry,
  mapEntries,
  type ParseContext,
  readBoolean,
  readString,
} from "../../context.js";
import type { ActionExampleIR, FieldIR, FieldValue, ModelIR } from "../../ir.js";
import { capitalize } from "../../naming.js";
import { didYouMean } from "../../suggest.js";

const EXAMPLE_KEYS = ["as", "now", "given", "input", "after", "nothingElse", "output"];
/** A date, or a date and time with an optional zone: what "now" of an example takes. */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})?)?$/;

/**
 * A custom action's examples (docs/design/intents.md §6): each a map with `given`, the records
 * before by model, and the rest optional. The models and fields named must exist and the values
 * be single; the role in `as` is the access file's to check, since the roles are written there.
 */
export function readExamples(
  ctx: ParseContext,
  where: string,
  byKey: Map<string, Entry>,
  models: ModelIR[],
  inputs: FieldIR[],
  outputs: FieldIR[],
): { examples?: ActionExampleIR[] } {
  const entry = byKey.get("examples");
  if (!entry) return {};
  if (!isSeq(entry.value)) {
    ctx.error(
      entry.value ?? entry.keyNode,
      "expected-list",
      `The examples of ${where} are a list, one map each (given, input, after, output).`,
    );
    return {};
  }
  const examples: ActionExampleIR[] = [];
  (entry.value.items as ParsedNode[]).forEach((item, i) => {
    const label = `example ${i + 1} of ${where}`;
    const entries = mapEntries(ctx, item, label);
    if (!entries) return;
    const known = checkKeys(ctx, entries, label, { allowed: EXAMPLE_KEYS });
    const by = new Map(known.map((e) => [e.key, e]));
    const given = by.get("given");
    if (!given) {
      ctx.error(
        item,
        "missing-key",
        `${capitalize(label)} needs "given": the records before, by model ({} when there are none).`,
      );
      return;
    }
    const example: ActionExampleIR = {
      given: exampleRecords(ctx, given.value, `"given" of ${label}`, models, "given"),
    };
    const as = by.get("as");
    if (as) {
      const role = readString(ctx, as.value, `"as" of ${label}`);
      if (role !== undefined) example.as = role;
    }
    const now = by.get("now");
    if (now) {
      const clock = readString(ctx, now.value, `"now" of ${label}`);
      if (clock !== undefined) {
        if (!ISO_DATE.test(clock) || Number.isNaN(Date.parse(clock)))
          ctx.error(
            now.value,
            "invalid-example",
            `"now" of ${label} is a date (2026-01-15) or a date and time (2026-01-15T09:00), not "${clock}".`,
          );
        else example.now = clock;
      }
    }
    const input = by.get("input");
    if (input)
      example.input = exampleValues(ctx, input.value, `"input" of ${label}`, inputs, "input");
    const after = by.get("after");
    if (after)
      example.after = exampleRecords(ctx, after.value, `"after" of ${label}`, models, "after");
    const nothingElse = by.get("nothingElse");
    if (nothingElse) {
      const flag = readBoolean(ctx, nothingElse.value, `"nothingElse" of ${label}`);
      if (flag !== undefined) example.nothingElse = flag;
    }
    const output = by.get("output");
    if (output) {
      if (isScalar(output.value) && output.value.value === "refused") example.output = "refused";
      else if (isScalar(output.value))
        ctx.error(
          output.value,
          "invalid-example",
          `"output" of ${label} is the values returned, as a map, or the one word "refused".`,
        );
      else if (!outputs.length)
        ctx.error(
          output.value ?? output.keyNode,
          "invalid-example",
          `${capitalize(label)} expects an output, and ${where} returns nothing (no "output" on the action); "refused" is the one outcome to name there.`,
        );
      else
        example.output = exampleValues(
          ctx,
          output.value,
          `"output" of ${label}`,
          outputs,
          "output",
        ) as Record<string, FieldValue | null>;
    }
    examples.push(example);
  });
  return { examples };
}

/** An example's records by model: each model known, each a list of maps of its stored fields. */
function exampleRecords(
  ctx: ParseContext,
  node: ParsedNode | null,
  what: string,
  models: ModelIR[],
  kind: "given" | "after",
): Record<string, Record<string, FieldValue | null>[]> {
  const records: Record<string, Record<string, FieldValue | null>[]> = {};
  for (const { key, keyNode, value } of mapEntries(ctx, node, what) ?? []) {
    const model = models.find((m) => m.name === key);
    if (!model) {
      ctx.error(
        keyNode,
        "unknown-model",
        `${what}: there is no model named "${key}".`,
        didYouMean(
          key,
          models.map((m) => m.name),
        ),
      );
      continue;
    }
    if (!isSeq(value)) {
      ctx.error(
        value ?? keyNode,
        "expected-list",
        `${what}: ${key} is a list of records, e.g. [{ id: 1, name: Arctic }].`,
      );
      continue;
    }
    records[key] = (value.items as ParsedNode[]).map(
      (item) =>
        exampleValues(ctx, item, `a ${key} of ${what}`, model.fields, kind) as Record<
          string,
          FieldValue | null
        >,
    );
  }
  return records;
}

/**
 * The values of an example's record, input or output: fields that exist (a record's `id` too),
 * each a single value. A list is not given or checked (its records are); a computed field is
 * checked in `then`, never given.
 */
function exampleValues(
  ctx: ParseContext,
  node: ParsedNode | null,
  what: string,
  fields: FieldIR[],
  kind: "given" | "after" | "input" | "output",
): Record<string, FieldValue | null | FieldValue[]> {
  const values: Record<string, FieldValue | null | FieldValue[]> = {};
  const record = kind === "given" || kind === "after";
  for (const { key, keyNode, value } of mapEntries(ctx, node, what) ?? []) {
    const field = fields.find((f) => f.name === key);
    if (!field && !(record && key === "id")) {
      ctx.error(
        keyNode,
        "unknown-field",
        `${what}: there is no ${record ? "field" : kind} named "${key}".`,
        didYouMean(key, [...(record ? ["id"] : []), ...fields.map((f) => f.name)]),
      );
      continue;
    }
    if (field && field.type.kind === "relation" && field.type.many) {
      // The one list input of an action on rows: the ids of the records picked.
      if (kind === "input" && isSeq(value)) {
        values[key] = (value.items as ParsedNode[]).flatMap((item) => {
          const id = exampleScalar(ctx, item, what);
          return id === null ? [] : [id];
        });
        continue;
      }
      ctx.error(
        keyNode,
        "invalid-example",
        kind === "input"
          ? `${what}: ${key} is the records picked, a list of their ids, e.g. [1, 2].`
          : `${what}: ${key} is a list; its records are given and checked as records of ${field.type.model}.`,
      );
      continue;
    }
    if (field?.formula && kind === "given") {
      ctx.error(
        keyNode,
        "invalid-example",
        `${what}: ${key} is computed, so it is not given; it can be checked in "after".`,
      );
      continue;
    }
    values[key] = exampleScalar(ctx, value, what);
  }
  return values;
}

function exampleScalar(
  ctx: ParseContext,
  node: ParsedNode | null,
  what: string,
): FieldValue | null {
  if (node === null || (isScalar(node) && node.value === null)) return null;
  if (isScalar(node) && ["string", "number", "boolean"].includes(typeof node.value))
    return node.value as FieldValue;
  ctx.error(
    node,
    "invalid-example",
    `${what}: a value is a single value, like 150, "sent" or true; a reference is the id of a given record.`,
  );
  return null;
}
