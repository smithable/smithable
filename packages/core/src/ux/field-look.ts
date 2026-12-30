import { isMap, type ParsedNode } from "yaml";
import { checkKeys, mapEntries, type ParseContext, readNumber, readString } from "../context.js";
import { FIELD_LOOKS } from "../look-plugins.js";
import type { JsonSchema } from "../section.js";

export const DEFAULT_FIELD_STRENGTH = 0.6;
export const DEFAULT_FIELD_VARIANT = 0;

export type FieldLookSetting = {
  look: string;
  strength?: number;
  variant?: number;
};

export const fieldLookObject: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["look"],
  properties: {
    look: {
      enum: [...FIELD_LOOKS],
      description: "The field look's name, or none to stop inheritance.",
    },
    strength: {
      type: "number",
      minimum: 0,
      maximum: 1,
      default: DEFAULT_FIELD_STRENGTH,
      description:
        "The strength when the look supports it, from plain ground (0) to full strength (1).",
    },
    variant: {
      type: "integer",
      minimum: 0,
      maximum: 999,
      default: DEFAULT_FIELD_VARIANT,
      description:
        "The look's numbered variation when supported, written explicitly if other than 0.",
    },
  },
};

export function fieldLookSchema(description: string): JsonSchema {
  return { description, anyOf: [{ enum: [...FIELD_LOOKS] }, fieldLookObject] };
}

/** Fixed looks resolve to their existing name, whether written alone or in a field map. */
export function readFieldLook(ctx: ParseContext, node: ParsedNode | null, what: string) {
  const entries = isMap(node)
    ? checkKeys(ctx, mapEntries(ctx, node, what) ?? [], what, {
        allowed: ["look", "strength", "variant"],
      })
    : undefined;
  const nameNode = entries ? (entries.find((entry) => entry.key === "look")?.value ?? null) : node;
  const name = readString(ctx, nameNode, entries ? `"look" of ${what}` : what);
  if (name === undefined) return undefined;
  if (!FIELD_LOOKS.includes(name)) {
    ctx.error(nameNode, "invalid-value", `${what} is one of ${FIELD_LOOKS.join(", ")}.`);
    return undefined;
  }
  for (const { key, value } of entries ?? []) {
    if (key === "look") continue;
    const option = `"${key}" of ${what}`;
    const number = readNumber(ctx, value, option);
    if (number === undefined) continue;
    const inRange =
      key === "strength"
        ? number >= 0 && number <= 1
        : Number.isInteger(number) && number >= 0 && number <= 999;
    if (!inRange)
      ctx.error(
        value,
        "invalid-value",
        `${option} must be ${key === "strength" ? "between 0 and 1" : "a whole number between 0 and 999"}.`,
      );
    else ctx.error(value, "invalid-key", `The field look "${name}" does not use "${key}".`);
  }
  return name;
}
