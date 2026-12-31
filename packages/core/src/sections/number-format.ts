import type { FieldType, NumberFormat } from "../ir.js";

export const DECIMAL_PLACES = { type: "integer", minimum: 0, maximum: 20 };

export const NUMBER_FORMAT_SCHEMA = {
  description:
    'Display for an int or decimal field: "plain" (no grouping), "percent" (25 reads as 25 %), or a decimal place count from 0 to 20.',
  anyOf: [{ enum: ["plain", "percent"] }, DECIMAL_PLACES],
};

export function supportsNumberFormat(type: FieldType): boolean {
  return type.kind === "scalar" && (type.name === "int" || type.name === "decimal");
}

export function isNumberFormat(value: unknown): value is NumberFormat {
  return (
    value === "plain" ||
    value === "percent" ||
    (typeof value === "number" &&
      Number.isInteger(value) &&
      value >= DECIMAL_PLACES.minimum &&
      value <= DECIMAL_PLACES.maximum)
  );
}
