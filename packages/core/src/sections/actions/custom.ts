// A custom action (../actions.ts): its contract, and the fields of its input and output.

import { isScalar } from "yaml";
import {
  checkKeys,
  type Entry,
  mapEntries,
  type ParseContext,
  readNameList,
  readString,
} from "../../context.js";
import { type CustomActionIR, type FieldIR, type ModelIR, USER_MODEL } from "../../ir.js";
import { missingIn } from "../../plain.js";
import { didYouMean } from "../../suggest.js";
import { parseFieldShorthand, typeMeant } from "../field-type.js";
import { FIELD_NAME_PATTERN } from "../names.js";

/**
 * A custom action's contract (docs/design/intents.md §6): `touches`, the models the code reads and
 * the models or fields (Model.field) it writes, and `triggers`, the outgoing entries it may fire.
 * A fence the generated data functions keep, and the words Studio shows. Users may be read and
 * written as a whole; a field named with its model is a stored one.
 */
export function readContract(
  ctx: ParseContext,
  where: string,
  actionName: string,
  byKey: Map<string, Entry>,
  models: ModelIR[],
): { touches?: CustomActionIR["touches"]; triggers?: string[] } {
  const out: { touches?: CustomActionIR["touches"]; triggers?: string[] } = {};
  const touches = byKey.get("touches");
  if (touches) {
    const label = `"touches" of ${where}`;
    const reads: string[] = [];
    // What is written, per model: every field (undefined) or the fields named.
    const writes = new Map<string, Set<string> | undefined>();
    for (const part of checkKeys(ctx, mapEntries(ctx, touches.value, label) ?? [], label, {
      allowed: ["reads", "writes"],
    })) {
      for (const { name, at } of readNameList(ctx, part.value, `"${part.key}" of ${label}`)) {
        const [modelName = "", field, more] = name.split(".");
        const model = models.find((m) => m.name === modelName);
        if (!model && modelName !== "User") {
          ctx.error(
            at,
            "unknown-model",
            `${label}: there is no model named "${modelName}".`,
            didYouMean(
              modelName,
              models.map((m) => m.name),
            ),
          );
          continue;
        }
        if (model) ctx.reference("model", modelName, at);
        if (more !== undefined) {
          ctx.error(at, "invalid-action", `${label}: "${name}" is a model or Model.field.`);
          continue;
        }
        if (part.key === "reads") {
          if (field !== undefined)
            ctx.error(
              at,
              "invalid-action",
              `${label}: "reads" names models; a field is written, not read.`,
            );
          else if (reads.includes(modelName))
            ctx.error(at, "invalid-action", `${label}: ${modelName} is named twice.`);
          else reads.push(modelName);
          continue;
        }
        if (field !== undefined) {
          const f = model?.fields.find((x) => x.name === field);
          if (!f) {
            ctx.error(
              at,
              "unknown-field",
              `${label}: ${modelName} has no field named "${field}".`,
              ...missingIn(
                modelName,
                "field",
                field,
                (model?.fields ?? []).map((x) => x.name),
              ),
            );
            continue;
          }
          if (f.formula) {
            ctx.error(at, "invalid-action", `${label}: ${name} is computed, so nothing writes it.`);
            continue;
          }
          if (f.type.kind === "relation" && f.type.many) {
            ctx.error(
              at,
              "invalid-action",
              `${label}: ${name} is a list, written through its records' reference.`,
            );
            continue;
          }
        }
        const had = writes.get(modelName);
        if (writes.has(modelName) && (field === undefined ? had === undefined : had?.has(field))) {
          ctx.error(at, "invalid-action", `${label}: ${name} is named twice.`);
          continue;
        }
        if (writes.has(modelName) && (field === undefined || had === undefined)) {
          ctx.error(
            at,
            "invalid-action",
            `${label}: ${modelName} is written whole, so ${field === undefined ? "its fields add" : `${name} adds`} nothing; name one or the other.`,
          );
          continue;
        }
        if (field === undefined) writes.set(modelName, undefined);
        else if (had) had.add(field);
        else writes.set(modelName, new Set([field]));
      }
    }
    out.touches = {
      reads,
      writes: [...writes].map(([model, fields]) =>
        fields ? { model, fields: [...fields] } : { model },
      ),
    };
  }
  const triggers = byKey.get("triggers");
  if (triggers) {
    const names: string[] = [];
    for (const { name, at } of readNameList(ctx, triggers.value, `"triggers" of ${where}`)) {
      if (names.includes(name)) {
        ctx.error(at, "invalid-action", `"triggers" of ${where} names ${name} twice.`);
        continue;
      }
      ctx.reference("outgoing", name, at);
      // Checked once outgoing is parsed: the entry is one this action can set off (spec.ts).
      ctx.mark(`trigger:${actionName}:${name}`, at);
      names.push(name);
    }
    out.triggers = names;
  }
  return out;
}

/** Input or output fields: shorthand only; no lists, no defaults. */
/**
 * The fields of an action's input or output. An input may hold one list of records
 * (`Customer[]`, always required, never of users): the rows the action runs on, picked in a
 * list (docs/design/actions.md); an output holds no list.
 */
export function readFields(
  ctx: ParseContext,
  entry: Entry,
  where: string,
  lists: "one" | "none",
): FieldIR[] {
  const fields: FieldIR[] = [];
  let list: string | undefined;
  for (const { key, keyNode, value } of mapEntries(ctx, entry.value, where) ?? []) {
    if (!FIELD_NAME_PATTERN.test(key)) {
      ctx.error(
        keyNode,
        "invalid-name",
        `"${key}" in ${where} must start with a lowercase letter and use only letters and digits.`,
      );
      continue;
    }
    const text =
      isScalar(value) && typeof value.value === "string"
        ? value.value
        : readString(ctx, value, `"${key}" in ${where}`);
    if (text === undefined) continue;
    const parsed = parseFieldShorthand(text);
    if (!parsed.ok) {
      ctx.error(value, parsed.code, `"${key}" in ${where}: ${parsed.message}`, parsed.hint);
      continue;
    }
    const { type, required, unique, defaultText } = parsed.value;
    if (type.kind === "relation" && type.many) {
      const problem =
        lists === "none"
          ? "a list of records cannot be an output."
          : type.model === USER_MODEL
            ? "a list of users is not an input; a list of records is (Customer[])."
            : list !== undefined
              ? `one list of records at most; "${list}" is already it.`
              : undefined;
      if (problem) {
        ctx.error(value, "invalid-field", `"${key}" in ${where}: ${problem}`);
        continue;
      }
      list = key;
    }
    if (unique || defaultText !== undefined) {
      ctx.error(
        value,
        "invalid-field",
        `"${key}" in ${where}: "unique" and defaults do not apply here.`,
      );
      continue;
    }
    if (type.kind === "relation") ctx.reference("model", type.model, value, typeMeant(type));
    // A list of records is always required: it is the rows the action runs on.
    const must = required || type.kind === "choice" || (type.kind === "relation" && type.many);
    fields.push({ name: key, type, required: must, unique: false });
  }
  return fields;
}
