import type { JsonSchema } from "./section.js";

export const strings = (description: string): JsonSchema => ({
  type: "array",
  items: { type: "string" },
  description,
});
export const text = (description: string): JsonSchema => ({ type: "string", description });
