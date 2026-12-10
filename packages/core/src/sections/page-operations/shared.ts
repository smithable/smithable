// What several of the page operations (../page-operations.ts) share.
import type { YamlEditor } from "../../edit.js";
import type { PageIR } from "../../ir.js";
import { OperationError } from "../../operation.js";
import { COMPONENT_PATTERN } from "../names.js";

/** Where a page's sections are written: a landing page's under "landing", any other's under "sections". */
export function sectionsPath(page: PageIR): string[] {
  return ["pages", page.id, page.pattern.kind === "landing" ? "landing" : "sections"];
}

/** Puts a new page at the end of the main menu. */
export function addToMainMenu(spec: YamlEditor, page: string): void {
  // Without a "navigation" key every page is in the main menu already.
  const navigation = spec.get(["navigation"]);
  if (Array.isArray(navigation)) spec.set(["navigation"], [...navigation, page]);
  else if (spec.has(["navigation", "main"])) {
    spec.set(["navigation", "main"], [...(spec.get(["navigation", "main"]) as string[]), page]);
  }
}

export const componentName = (component: string) => {
  if (!COMPONENT_PATTERN.test(component))
    throw new OperationError(
      `A component is named like Planner: a capital letter, then letters and digits; not "${component}".`,
    );
};
