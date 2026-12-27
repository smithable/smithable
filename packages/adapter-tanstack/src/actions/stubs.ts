// The one-time stubs of queries and actions, and a query's result type.

import { type ActionIR, kebab, pascal, type QueryIR, type SpecIR } from "@smithable/core";
import { commentText, HEADER, inert, modelNamed, names, type Texts } from "../shared.js";
import { useModule } from "../use.js";
import { actionNames } from "./inputs.js";

/** The type of a query's result: records as the returned model's data functions give them. */
export function queryContract(query: QueryIR, ir: SpecIR, t: Texts): string {
  const n = names(modelNamed(ir, query.returns), t);
  return `${HEADER}import type { ${n.data} } from "#/generated/${kebab(query.returns)}.server";

/** What the "${query.name}" query returns: ${inert(n.pluralLabel.toLowerCase())}, in its order. */
export type ${pascal(query.name)}Rows = Awaited<ReturnType<typeof ${n.data}.list>>;
`;
}

/**
 * The one-time stub of a query: it returns every record the viewer may read, so pages using
 * it work at once, with the query's intent and rules as the guide for the real code.
 */
export function queryStub(query: QueryIR, ir: SpecIR, t: Texts): string {
  const n = names(modelNamed(ir, query.returns), t);
  // A query named as its records' table keeps its name; the table's functions take another here.
  const records = n.tableKey === query.name ? `${n.tableKey}Data` : n.tableKey;
  const doc = [
    ...(query.intent ? [query.intent] : query.description ? [query.description] : []),
    ...(query.rules?.length
      ? ["", "Rules (from smithable.yml):", ...query.rules.map((rule) => `- ${rule.text}`)]
      : []),
  ];
  return `// Your implementation of the "${query.name}" query in smithable.yml. Smithable created this file
// once and never changes it. Start from the records the viewer may read (the functions in
// src/generated/use/ check access), then choose and order them.
import type { ${pascal(query.name)}Rows } from "#/generated/queries/${kebab(query.name)}";
import type { Caller } from "#/generated/use/caller.server";
import { ${n.tableKey}${records === n.tableKey ? "" : ` as ${records}`} } from "${useModule(modelNamed(ir, query.returns))}";

${doc.length ? `/**\n${doc.map((l) => ` *${l ? ` ${commentText(l)}` : ""}`).join("\n")}\n */\n` : ""}export async function ${query.name}(viewer: Caller | null): Promise<${pascal(query.name)}Rows> {
  // Not written yet: every ${inert(n.label.toLowerCase())} the viewer may read, newest first.
  return ${records}.list(viewer);
}
`;
}

/** The one-time stub of an action's implementation, with its intent and rules as a guide. */
export function actionStub(action: ActionIR): string {
  const a = actionNames(action);
  const doc = [
    ...(action.intent ? [action.intent] : action.description ? [action.description] : []),
    ...(action.rules?.length
      ? ["", "Rules (from smithable.yml):", ...action.rules.map((rule) => `- ${rule.text}`)]
      : []),
  ];
  return `// Your implementation of the "${action.name}" action in smithable.yml. Smithable created this file
// once and never changes it. The input and output types are generated from the spec, so a change
// to the action's input or output shows up here as a type error.
// \`viewer\` is the signed-in user (null for a visitor). The records the input refers to are ones
// they may read; the functions in src/generated/use/ check access for them.
import type { ${a.inputType}, ${a.outputType}${action.custom && action.touches ? `, ${a.touches}` : ""} } from "${a.module}";
import type { Caller } from "#/generated/use/caller.server";

${doc.length ? `/**\n${doc.map((l) => ` *${l ? ` ${commentText(l)}` : ""}`).join("\n")}\n */\n` : ""}export async function ${action.name}(input: ${a.inputType}, _viewer: Caller | null${action.custom && action.touches ? `, _touched: ${a.touches}` : ""}): Promise<${a.outputType}> {
  throw new Error(\`${action.name} is not implemented yet (input: \${JSON.stringify(input)}).\`);
}
`;
}
