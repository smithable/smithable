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
import { hasInvitations } from "../auth.js";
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
import { useModule } from "../use.js";
import { actionNames, outputType } from "./inputs.js";

/** What an action's contract lets it write, as the kit's `asCaller` holds its run to it (fields as stored). */
function contractOf(action: ActionIR, ir: SpecIR): string {
  if (!action.custom || !action.touches) return "";
  const writes = action.touches.writes.map(({ model, fields }) => {
    const stored = fields?.map((name) =>
      dataKey(modelNamed(ir, model).fields.find((f) => f.name === name) as FieldIR),
    );
    return `${model}: ${stored ? JSON.stringify(stored) : "true"}`;
  });
  return `, { action: ${JSON.stringify(action.name)}, writes: { ${writes.join(", ")} } }`;
}

/**
 * A custom action's fence (docs/design/intents.md §6): functions for the models its contract's
 * touches name (reads: get and list; writes: those and create, update, remove, the update narrowed
 * to the fields named); its triggers are words only. They are those of the use modules (use.ts), so
 * each checks that the viewer is the one the app handed out, and takes nothing else than its caller
 * may give. The type goes to the action's module, where the code reads it; the value is built in its
 * server module. Undefined without touches.
 */
export function touchesParts(action: ActionIR, ir: SpecIR, t: Texts, auth: AuthIR) {
  if (!action.custom || !action.touches) return undefined;
  const a = actionNames(action);
  const { reads, writes } = action.touches;
  const entries: { key: string; type: string[]; value: string[] }[] = [];
  /** What the type reads, by module; the value reads the same. */
  const used = new Map<string, string>();
  /** What only the value reads: the data functions behind a grant. */
  const granting = new Map<string, string>();
  const written = writes.filter((w) => w.model !== USER_MODEL);
  // A model written is reached through its write functions; users are only ever read here: who
  // signs in is the users page's.
  const models = [
    ...reads
      .filter((m) => m !== USER_MODEL && !written.some((w) => w.model === m))
      .map((name) => ({ name, write: undefined })),
    ...written.map((write) => ({ name: write.model, write })),
  ];
  let checks = false;
  // Listed by the users page's own function: an app without that page has none.
  if (hasInvitations(ir, auth) && (reads.includes(USER_MODEL) || written.length < writes.length)) {
    used.set("listUsers", "#/generated/users.server");
    checks = true;
    entries.push({
      key: "user",
      type: ["list(viewer: Viewer | null, origin: string): ReturnType<typeof listUsers>"],
      value: [
        "list: async (viewer, origin) => listUsers(accepted(viewer as Caller | null), origin)",
      ],
    });
  }
  for (const { name, write } of models) {
    const model = modelNamed(ir, name);
    const n = names(model, t);
    // By a name of its own: an action may be called what the records are.
    const use = `${n.tableKey}Use`;
    used.set(`${n.tableKey} as ${use}`, useModule(model));
    const type = [
      `get(viewer: Viewer | null, id: number): ReturnType<typeof ${use}.get>`,
      `list(viewer: Viewer | null, ask?: Parameters<typeof ${use}.list>[1]): ReturnType<typeof ${use}.list>`,
    ];
    const value = [`get: ${use}.get`, `list: ${use}.list`];
    if (write) {
      // Who runs it was granted it by name: a time closed to its owner is the action's to change,
      const granted = closing(model, ir, auth);
      // and so is a place its owner keeps (booking.md §7); a delete there keeps its own grant.
      const grants = asksGrant(model, ir, auth);
      if (grants) {
        granting.set(n.data, `${n.module}.server`);
        checks = true;
      }
      const keys = write.fields?.map((f) =>
        JSON.stringify(dataKey(model.fields.find((x) => x.name === f) as FieldIR)),
      );
      const values = `Parameters<typeof ${use}.update>[2]`;
      if (!keys) {
        type.push(
          `create(viewer: Viewer | null, values: Parameters<typeof ${use}.create>[1]): ReturnType<typeof ${use}.create>`,
          `remove(viewer: Viewer | null, id: number): ReturnType<typeof ${use}.remove>`,
        );
        value.push(
          `create: ${use}.create`,
          granted
            ? `remove: async (viewer, id) => ${n.data}.remove(accepted(viewer as Caller | null), id, undefined, undefined, true)`
            : `remove: ${use}.remove`,
        );
      }
      // Narrowed to the fields named: an update of others does not type-check.
      type.push(
        `update(viewer: Viewer | null, id: number, values: ${keys ? `Pick<${values}, ${keys.join(" | ")}>` : values}): ReturnType<typeof ${use}.update>`,
      );
      value.push(
        grants
          ? `update: async (viewer, id, values) => ${n.data}.update(accepted(viewer as Caller | null), id, ${keys ? `contracted("${name}", "update", values)` : "values"}, undefined, undefined, undefined, undefined, true)`
          : `update: ${use}.update`,
      );
    }
    entries.push({ key: camelKey(name), type, value });
  }
  return {
    type: `/**
 * What the "${action.name}" code may reach (its contract's touches). What it does not
 * name under writes is refused when the action runs, whatever way the code writes it. Give each
 * function the viewer the action was given: one made up, copied or changed is refused.
 */
export interface ${a.touches} {
${entries.map((e) => `  ${e.key}: {\n${e.type.map((line) => `    ${line};\n`).join("")}  };`).join("\n")}
}
`,
    typeImports: [...used]
      .map(([name, module]) => `import type { ${name} } from "${module}";\n`)
      .join(""),
    value: `{
${entries.map((e) => `      ${e.key}: {\n${e.value.map((line) => `        ${line},\n`).join("")}      },`).join("\n")}
    }`,
    valueImports: [...used, ...granting],
    checks,
  };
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
    ...(fence?.valueImports ?? []),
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
    const output = await asCaller(viewer, (caller) => run(data, caller${fence ? ", touched" : ""})${contractOf(action, ir)});${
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
      log.error("What ${action.name} tells could not be queued", { error }, "action.tell");
    }`
        : ""
    }
    return output;`
        : `
    return asCaller(viewer, (caller) => run(data, caller${fence ? ", touched" : ""})${contractOf(action, ir)});`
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
  return `${HEADER}${fence ? `${fence.typeImports}${fence.typeImports ? 'import type { Viewer } from "#/kit/access";\n' : ""}` : ""}import { createServerFn } from "@tanstack/react-start";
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
  return allows(${a.access}, viewer) && !!(viewer?.system || viewer?.proven) ? userChoices(viewer) : [];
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
export const ${a.call} = createServerFn({ method: "POST" })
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
  const fence = touchesParts(action, ir, t, auth);
  return `${HEADER}${runImports}import { AccessDenied, check, type Viewer } from "#/kit/access";
import { ${fence?.checks ? "accepted, " : ""}asCaller, type Caller${fence?.value.includes("contracted(") ? ", contracted" : ""} } from "#/kit/caller.server";
import { ${a.access}, type ${a.outputType}${fence ? `, type ${a.touches}` : ""} } from "./${kebab(action.name)}";
import type { ${a.inputType} } from "./${kebab(action.name)}.input";

/** Runs "${action.name}" as \`viewer\`: its rule, the records it names, the run, what it records and tells. */
export async function ${a.run}(viewer: Viewer | null, data: ${a.inputType}): Promise<${a.outputType}> {
  check(${a.access}, viewer);
${body.replace(/^ {2}/gm, "")}
}
`;
}
