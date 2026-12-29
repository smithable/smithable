import { isNode, LineCounter, parseDocument } from "yaml";
import { actionAccess, roleMay } from "./access.js";
import { asksWith } from "./assistant.js";
import { type AuthIR, apiOffers } from "./auth.js";
import type { Diagnostic } from "./diagnostics.js";
import type { SpecIR } from "./ir.js";
import type { SpecFile } from "./spec.js";

/** A stage is a choice or flag held by the app or tested by the transition itself.
 * A grant permits an action and outgoing listens to it. Neither runs it. */
export function unplacedTransitions(ir: SpecIR, auth?: AuthIR) {
  const used = new Set(ir.pages.flatMap((page) => page.actions ?? []));
  for (const timer of ir.timers) if (timer.run) used.add(timer.run);
  if (auth) for (const name of apiOffers(auth, ir).actions) used.add(name);
  return ir.actions.flatMap((action) => {
    if (action.custom || used.has(action.name)) return [];
    const model = ir.models.find((m) => m.name === action.on);
    const stage = model?.fields.find(
      (f) =>
        (f.byApp || action.when?.[f.name] !== undefined) &&
        (f.type.kind === "choice" || (f.type.kind === "scalar" && f.type.name === "bool")) &&
        action.set.some((v) => v.field === f.name),
    );
    if (!stage) return [];
    if (auth?.assistant?.may === "change") {
      const run = actionAccess(action, auth, ir.models);
      if (
        auth.roles.some(
          ({ name }) => asksWith(auth, { role: name }) === "model" && roleMay(run, name),
        )
      )
        return [];
    }
    const pages = ir.pages.filter(
      (p) => p.pattern.kind === "crud" && p.pattern.model === action.on,
    );
    return [{ action, stage, pages }];
  });
}

export function transitionWarnings(
  ir: SpecIR,
  auth: AuthIR | undefined,
  file: SpecFile,
): Diagnostic[] {
  const missing = unplacedTransitions(ir, auth);
  if (!missing.length) return [];
  const lines = new LineCounter();
  const doc = parseDocument(file.text, { lineCounter: lines });
  return missing.map(({ action, stage, pages }) => {
    const path = ["actions", action.name];
    const node = doc.getIn(path, true);
    const { line, col } = lines.linePos(isNode(node) && node.range ? node.range[0] : 0);
    const [page] = pages;
    const place = !page
      ? `Add a crud page for ${action.on} and list "${action.name}" in its actions`
      : pages.length === 1
        ? `Add "${action.name}" to pages.${page.id}.actions`
        : `Choose a crud page for ${action.on} (${pages.map((p) => p.id).join(", ")}) and list "${action.name}" in its actions`;
    return {
      severity: "warning",
      code: "unplaced-transition",
      file: file.path,
      line,
      column: col,
      message: `The action "${action.name}" sets ${action.on}.${stage.name}, but no page offers it.`,
      // The spec does not say what custom code calls, so the reader is told where to look.
      hint: `${place}, unless a page of your own already runs it: look for "${action.name}" in src/custom/ first.`,
    };
  });
}
