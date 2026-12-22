// A custom action: its fence, what running it does, its server module and its server function.

import {
  type ActionIR,
  type AuthIR,
  actionAccess,
  type FieldIR,
  humanize,
  kebab,
  type SpecIR,
  USER_MODEL,
} from "@smithable/core";
import { asksGrant, closing } from "../occupies.js";
import { afterCustom } from "../outgoing.js";
import {
  dataKey,
  HEADER,
  literal,
  modelNamed,
  names,
  shownTitleKey,
  type Texts,
} from "../shared.js";
import { actionNames, outputType } from "./inputs.js";

/**
 * A custom action's fence (docs/design/intents.md §6): the data functions its contract's touches
 * name, by model (reads: get and list; writes: those and create, update, remove, the update
 * narrowed to the fields named); its triggers are words only. The type goes to the action's module,
 * where the code reads it; the value is built in its server module. Undefined without touches.
 */
export function touchesParts(action: ActionIR, ir: SpecIR, t: Texts, auth: AuthIR) {
  if (!action.custom || !action.touches) return undefined;
  const a = actionNames(action);
  const touches = action.touches ?? { reads: [], writes: [] };
  // A model written is reached through its write functions; users are only ever read here.
  const reads = touches.reads.filter(
    (m) => m === USER_MODEL || !touches.writes.some((w) => w.model === m),
  );
  if (touches.writes.some((w) => w.model === USER_MODEL) && !reads.includes(USER_MODEL))
    reads.push(USER_MODEL);
  const entries: { key: string; type: string; value: string; module?: string; data?: string }[] =
    [];
  for (const name of reads) {
    if (name === USER_MODEL) {
      entries.push({
        key: "user",
        type: "{ list: typeof listUsers }",
        value: "{ list: listUsers }",
        module: "#/generated/users.server",
        data: "listUsers",
      });
      continue;
    }
    const n = names(modelNamed(ir, name), t);
    entries.push({
      key: camelKey(name),
      type: `Pick<typeof ${n.data}, "get" | "list">`,
      value: `{ get: (...args: Parameters<typeof ${n.data}.get>) => ${n.data}.get(...args), list: (...args: Parameters<typeof ${n.data}.list>) => ${n.data}.list(...args) }`,
      module: `${n.module}.server`,
      data: n.data,
    });
  }
  // People are not written through a data function: who signs in is the users page's.
  for (const write of touches.writes.filter((w) => w.model !== USER_MODEL)) {
    const n = names(modelNamed(ir, write.model), t);
    const model = modelNamed(ir, write.model);
    // Who runs it was granted it by name: a time closed to its owner is the action's to change.
    const granted = closing(model, ir, auth);
    // So is a place its owner keeps (booking.md §7); a delete there keeps its own grant.
    const grants = asksGrant(model, ir, auth);
    const keys = write.fields?.map((f) =>
      dataKey(model.fields.find((x) => x.name === f) as FieldIR),
    );
    // Narrowed to the fields named: an update of others does not type-check.
    const update = keys
      ? `(viewer: Viewer | null, id: number, values: Pick<Parameters<typeof ${n.data}.update>[2], ${keys.map((k) => JSON.stringify(k)).join(" | ")}>) => ReturnType<typeof ${n.data}.update>`
      : `typeof ${n.data}.update`;
    entries.push({
      key: camelKey(write.model),
      type: `Pick<typeof ${n.data}, "get" | "list"${keys ? "" : ' | "create" | "remove"'}> & { update: ${update} }`,
      value: `{ get: (...args: Parameters<typeof ${n.data}.get>) => ${n.data}.get(...args), list: (...args: Parameters<typeof ${n.data}.list>) => ${n.data}.list(...args)${keys ? "" : `, create: (...args: Parameters<typeof ${n.data}.create>) => ${n.data}.create(...args), remove: ${granted ? `(...[viewer, id, together, seen]: Parameters<typeof ${n.data}.remove>) => ${n.data}.remove(viewer, id, together, seen, true)` : `(...args: Parameters<typeof ${n.data}.remove>) => ${n.data}.remove(...args)`}`}, update: (viewer: Viewer | null, id: number, values: Parameters<typeof ${n.data}.update>[2]) => ${n.data}.update(viewer, id, values${grants ? ", undefined, undefined, undefined, undefined, true" : ""}) }`,
      module: `${n.module}.server`,
      data: n.data,
    });
  }
  const typeImports = [...new Map(entries.map((e) => [e.data, e.module])).entries()]
    .map(([data, module]) => `import type { ${data} } from "${module}";\n`)
    .join("");
  const type = `/** What the "${action.name}" code may reach (its contract's touches): a fence, not a wall. */
export interface ${a.touches} {
${entries.map((e) => `  ${e.key}: ${e.type};`).join("\n")}
}
`;
  const valueImports = [...new Map(entries.map((e) => [e.data, e.module])).entries()].map(
    ([data, module]) => ({ data: data as string, module: module as string }),
  );
  const value = `{
${entries.map((e) => `      ${e.key}: ${e.value},`).join("\n")}
    }`;
  return { type, typeImports, value, valueImports };
}

/** A model's name as a key of the fence: Invoice → invoice, OrderLine → orderLine. */
const camelKey = (name: string) => name.charAt(0).toLowerCase() + name.slice(1);

/**
 * What running a custom action does once the viewer is known, in its own server module: its server
 * function, the API, the assistants' tools and the development door all run it.
 */
function customRun(action: ActionIR, ir: SpecIR, t: Texts, auth: AuthIR) {
  const a = actionNames(action);
  // Records the input refers to: the viewer must be able to read each (not users).
  const records = action.input.filter(
    (f) => f.type.kind === "relation" && f.type.model !== USER_MODEL,
  );
  const readers = records.map((f) => names(modelNamed(ir, (f.type as { model: string }).model), t));
  // On the rows picked in a list (A 171): what it asks besides them, and one Activity line a run.
  const rows = action.custom ? action.rows : undefined;
  const told = afterCustom(ir, action.name).length > 0;
  const fence = touchesParts(action, ir, t, auth);
  // The data functions it reads the input's records with, and its fence's, each imported once.
  const dataImports = new Map<string, string>([
    ...readers.map((n): [string, string] => [n.data, `${n.module.replace(/\.ts$/, "")}.server`]),
    ...(fence?.valueImports ?? []).map((i): [string, string] => [i.data, i.module]),
  ]);
  const runImports = `${rows || told ? 'import { db } from "#/db";\n' : ""}${rows ? 'import { audit } from "#/kit/audit.server";\n' : ""}${told ? 'import { outgoingAfter } from "#/generated/outgoing.server";\nimport { log } from "#/kit/log.server";\n' : ""}import { ${action.name} as implementation } from "${a.custom}";
${[...dataImports].map(([data, module]) => `import { ${data} } from "${module}";\n`).join("")}`;
  const body = `${records
    .map((f, i) =>
      f.type.kind === "relation" && f.type.many
        ? `    if (!${readers[i]?.data}.canReadAll(viewer, data.${f.name})) throw new AccessDenied(true);\n`
        : `    if (data.${f.name} != null && !${readers[i]?.data}.canRead(viewer, data.${f.name})) throw new AccessDenied(true);\n`,
    )
    .join(
      "",
    )}    // The implementation may take the viewer too, e.g. to use the data functions as them.
    const run: (input: ${a.inputType}, viewer: Caller | null${fence ? `, touched: ${a.touches}` : ""}) => Promise<${a.outputType}> = implementation;${
      fence
        ? `
    // What its contract lets the code reach, and nothing more (intents.md §6).
    const touched: ${a.touches} = ${fence.value};`
        : ""
    }${
      rows || told
        ? `
    const output = await asCaller(viewer, (caller) => run(data, caller${fence ? ", touched" : ""}));${
      rows
        ? `
    // One line in Activity for the run, with the rows it ran on.
    audit(db, viewer, { action: ${JSON.stringify(action.name)}, model: ${JSON.stringify(rows.model)}, details: { records: data.${rows.field} } });`
        : ""
    }${
      told
        ? `
    // Who is told once it has returned without an error (smithable.yml's outgoing, integrations.md §4.3).
    // The action has run: a mail or call that cannot be queued is logged, never its failure.
    try {
      db.transaction((tx) => outgoingAfter(tx, viewer, ${JSON.stringify(action.name)}, data, output));
    } catch (error) {
      log.error("What ${action.name} tells could not be queued", { error });
    }`
        : ""
    }
    return output;`
        : `
    return asCaller(viewer, (caller) => run(data, caller${fence ? ", touched" : ""}));`
    }`;
  return { records, rows, runImports, body };
}

export function actionModule(action: ActionIR, ir: SpecIR, auth: AuthIR, t: Texts): string {
  const a = actionNames(action);
  const output = action.output?.length
    ? `{ ${action.output.map((f) => `${f.name}: ${outputType(f)}`).join("; ")} }`
    : "void";
  const ui = {
    label: t.action(action),
    pluralLabel: t.action(action),
    titleField: "id",
    columns: [],
    fields: action.input.map((field) => ({
      name: field.name,
      label: humanize(field.name),
      kind:
        field.type.kind === "scalar"
          ? field.type.name
          : field.type.kind === "relation" && field.type.model === USER_MODEL
            ? "user"
            : field.type.kind,
      required: field.required,
      ...(field.type.kind === "choice"
        ? { choices: field.type.values.map((value) => ({ value, label: humanize(value) })) }
        : {}),
      ...(field.type.kind === "relation"
        ? { relation: { key: field.name, titleField: shownTitleKey(ir, field.type.model) } }
        : {}),
    })),
  };
  const rows = action.custom ? action.rows : undefined;
  const asksMore = Boolean(rows && action.input.length > 1);
  const fence = touchesParts(action, ir, t, auth);
  const people = action.input.some(
    (f) => f.type.kind === "relation" && f.type.model === USER_MODEL,
  );
  return `${HEADER}${fence ? `${fence.typeImports}${fence.type.includes("viewer: Viewer") ? 'import type { Viewer } from "#/kit/access";\n' : ""}` : ""}import { createServerFn } from "@tanstack/react-start";
import { w } from "#/kit/words";
import { ${people ? "allows, " : ""}check, type Rule } from "#/kit/access";
import { writeAllowed } from "#/kit/limit";
import type { ModelUi } from "#/kit/model";
import { currentViewer } from "#/lib/viewer.server";${people ? '\nimport { userChoices } from "#/generated/user-choices.server";' : ""}
import { getRequestHeaders } from "@tanstack/react-start/server";
import { ${a.input} } from "./${kebab(action.name)}.input";
import { ${a.run} } from "./${kebab(action.name)}.server";

export type { ${a.inputType} } from "./${kebab(action.name)}.input";

/** Who may run the "${action.name}" action. */
export const ${a.access}: Rule = ${literal(actionAccess(action, auth))};

${
  people
    ? `/** The people the "${action.name}" action may be given: only for who may run it (T3261). */
export const ${a.userOptions} = createServerFn().handler(async () => {
  const viewer = await currentViewer();
  return allows(${a.access}, viewer) && !!(viewer?.system || viewer?.proven) ? userChoices() : [];
});

`
    : ""
}/** What the "${action.name}" action returns. */
export type ${a.outputType} = ${output};
${fence ? `\n${fence.type}` : ""}

export const ${a.ui}: ModelUi = ${literal(ui)};
${
  rows && asksMore
    ? `
/** What a run on the rows picked asks for besides them, once for all of them (the selection bar). */
export const ${a.askUi}: ModelUi = { ...${a.ui}, fields: ${a.ui}.fields.filter((f) => f.name !== "${rows.field}") };
export const ${a.asks} = ${a.input}.omit({ ${rows.field}: true });
`
    : ""
}
export const ${action.name} = createServerFn({ method: "POST" })
  .validator(${a.input})
  .handler(async ({ data }) => {
    const viewer = await currentViewer();
    check(${a.access}, viewer);
    // A custom action changes things like any form: limited per person and address.
    writeAllowed(viewer, getRequestHeaders());
    return ${a.run}(viewer, data);
  });
`;
}

/**
 * A custom action, run as a viewer: its server function, the API's route for one on rows (A 171),
 * the assistants' tools and the development door all run it, so each checks and records it alike.
 */
export function customActionServer(action: ActionIR, ir: SpecIR, t: Texts, auth: AuthIR): string {
  const a = actionNames(action);
  const { runImports, body } = customRun(action, ir, t, auth);
  return `${HEADER}${runImports}import { AccessDenied, check, type Viewer } from "#/kit/access";
import { asCaller, type Caller } from "#/kit/caller.server";
import { ${a.access}, type ${a.outputType}${touchesParts(action, ir, t, auth) ? `, type ${a.touches}` : ""} } from "./${kebab(action.name)}";
import type { ${a.inputType} } from "./${kebab(action.name)}.input";

/** Runs "${action.name}" as \`viewer\`: its rule, the records it names, the run, what it records and tells. */
export async function ${a.run}(viewer: Viewer | null, data: ${a.inputType}): Promise<${a.outputType}> {
  check(${a.access}, viewer);
${body.replace(/^ {2}/gm, "")}
}
`;
}
