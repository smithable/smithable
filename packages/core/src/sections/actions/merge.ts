// A merge (../actions.ts): records of one model become one.

import { type Entry, mapEntries, type ParseContext, readString } from "../../context.js";
import type { MergeInto, MergeRule, ModelIR, SemanticText, StandardActionIR } from "../../ir.js";
import { article } from "../../naming.js";
import { missingIn, missingName } from "../../plain.js";

const MERGE_INTO: MergeInto[] = ["chosen", "new"];
const MERGE_RULES: MergeRule[] = ["keep", "other", "ask", "add", "append"];

/**
 * A merge (docs/design/intents.md §3): `merge: <Model>`, with `into` (chosen, the default: the
 * person picks the record that stays; new: a new record from the picked ones) and `fields`, a rule
 * per field (keep, other, ask, add for numbers and amounts, append for texts); a field not named is
 * asked when the records differ. Users cannot be merged: they are sign-in identities.
 */
function readMergeFields(
  ctx: ParseContext,
  entry: Entry | undefined,
  model: ModelIR,
  where: string,
): Record<string, MergeRule> {
  const rules: Record<string, MergeRule> = {};
  if (!entry) return rules;
  const label = `"fields" of ${where}`;
  for (const { key, keyNode, value } of mapEntries(ctx, entry.value, label) ?? []) {
    const field = model.fields.find((f) => f.name === key);
    if (!field) {
      ctx.error(
        keyNode,
        "unknown-field",
        `${label}: ${model.name} has no field named "${key}".`,
        ...missingIn(
          model.name,
          "field",
          key,
          model.fields.map((f) => f.name),
        ),
      );
      continue;
    }
    const why = field.formula
      ? "it is computed"
      : field.type.kind === "relation" && field.type.many
        ? "its records move with the merge"
        : field.sequence || field.byApp
          ? "the app gives it"
          : field.name === model.ownedBy
            ? "the owner stays the kept record's"
            : field.type.kind === "relation" && field.type.model === model.name
              ? `a reference to ${article(model.name)} moves like the records that point at it`
              : undefined;
    if (why) {
      ctx.error(keyNode, "invalid-action", `${label}: ${key} takes no rule, ${why}.`);
      continue;
    }
    const rule = readString(ctx, value, `"${key}" of ${label}`);
    if (rule === undefined) continue;
    if (!(MERGE_RULES as string[]).includes(rule)) {
      ctx.error(
        value,
        "invalid-action",
        `${label}: ${key} is ${MERGE_RULES.slice(0, -1).join(", ")} or ${MERGE_RULES[MERGE_RULES.length - 1]}.`,
      );
      continue;
    }
    const scalar = field.type.kind === "scalar" ? field.type.name : undefined;
    if (rule === "add" && !(scalar && ["int", "decimal", "money"].includes(scalar))) {
      ctx.error(
        value,
        "invalid-action",
        `${label}: "add" is for a number or an amount, and ${key} is not one.`,
      );
      continue;
    }
    if (rule === "append" && !(scalar && ["text", "markdown", "string"].includes(scalar))) {
      ctx.error(
        value,
        "invalid-action",
        `${label}: "append" is for a text, and ${key} is not one.`,
      );
      continue;
    }
    rules[key] = rule as MergeRule;
  }
  return rules;
}
export function readMergeAction(
  ctx: ParseContext,
  where: string,
  byKey: Map<string, Entry>,
  models: ModelIR[],
  common: Pick<StandardActionIR, "name" | keyof SemanticText>,
): StandardActionIR | undefined {
  const entry = byKey.get("merge") as Entry;
  const name = readString(ctx, entry.value, `"merge" of ${where}`);
  if (name === undefined) return undefined;
  if (name === "User") {
    ctx.error(entry.value, "invalid-action", "Users cannot be merged: they are who signs in.");
    return undefined;
  }
  const model = models.find((m) => m.name === name);
  if (!model) {
    ctx.error(
      entry.value,
      "unknown-model",
      `There is no model named "${name}".`,
      ...missingName(
        "model",
        name,
        models.map((m) => m.name),
      ),
    );
    return undefined;
  }
  ctx.reference("model", name, entry.value);
  const choice = <T extends string>(key: string, options: readonly T[], fallback: T): T => {
    const one = byKey.get(key);
    if (!one) return fallback;
    const text = readString(ctx, one.value, `"${key}" of ${where}`);
    if (text === undefined) return fallback;
    if ((options as readonly string[]).includes(text)) return text as T;
    ctx.error(
      one.value,
      "invalid-action",
      `"${key}" of ${where} is ${options.slice(0, -1).join(", ")} or ${options[options.length - 1]}.`,
    );
    return fallback;
  };
  return {
    ...common,
    custom: false,
    input: [],
    on: name,
    set: [],
    merge: {
      into: choice("into", MERGE_INTO, "chosen"),
      fields: readMergeFields(ctx, byKey.get("fields"), model, where),
    },
  };
}
