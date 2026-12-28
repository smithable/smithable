// Custom pages: a component of the app's own, and its name's reader (../patterns.ts).

import type { ParsedNode } from "yaml";
import { type ParseContext, readString } from "../context.js";
import type { PagePattern } from "../patterns.js";
import { COMPONENT_PATTERN } from "../sections/names.js";
import { customOperations } from "../sections/page-operations.js";

export function readComponent(ctx: ParseContext, value: ParsedNode | null, where: string) {
  const name = readString(ctx, value, `"custom" in ${where}`);
  if (name !== undefined && !COMPONENT_PATTERN.test(name)) {
    ctx.error(
      value,
      "invalid-value",
      `"custom" in ${where} names a component, like Planner: a capital letter, then letters and digits.`,
    );
    return undefined;
  }
  return name;
}

export const custom: PagePattern<"custom"> = {
  kind: "custom",
  schema: {
    type: "string",
    description:
      "A page of your own: the component in src/custom/pages/<Name>.tsx, created once as a stub; the route, access and menu entry stay Smithable's.",
  },
  example: "custom: <Component>",
  parse(ctx, value, where) {
    const component = readComponent(ctx, value, where);
    return component ? { kind: "custom", component } : undefined;
  },
  models: () => [],
  icon: "layers",
  inMenu: true,
  operations: customOperations,
};
