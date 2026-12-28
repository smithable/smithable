import { buildJsonSchema, type JsonSchema } from "@smithable/core";
import { alternativeFor, controlOf } from "./spec-form";
import type { Path } from "./spec-keys";

/** The schema of the part at `path`, walking groups, entries, lists and the value's alternative. */
export function schemaAt(root: JsonSchema, value: unknown, path: Path): JsonSchema | undefined {
  let schema: JsonSchema | undefined = root;
  let here = value;
  for (const step of path) {
    if (!schema) return undefined;
    let control = controlOf(schema);
    if (control?.kind === "alternatives") {
      schema = alternativeFor(control.options, here);
      control = schema && controlOf(schema);
    }
    schema =
      control?.kind === "group"
        ? (control.keys.find(([key]) => key === step)?.[1] ?? control.entry)
        : control?.kind === "entries"
          ? control.entry
          : control?.kind === "list"
            ? control.items
            : undefined;
    here = (here as Record<string | number, unknown> | undefined)?.[step];
  }
  return schema;
}

/** The spec's JSON Schema: the same for every part, so made once. */
let builtSchema: JsonSchema | undefined;
export const specSchema = () => {
  builtSchema ??= buildJsonSchema() as JsonSchema;
  return builtSchema;
};
