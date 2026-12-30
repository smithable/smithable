// Part of the TanStack adapter's generator (generate.ts): what an app's own code uses
// (docs/design/custom-code-surface.md §2): who is asking, and each model's records by thin
// functions that take a caller the app handed out and name no database type.
import {
  type AuthIR,
  type FieldIR,
  isUpload,
  kebab,
  type ModelIR,
  type SpecIR,
  USER_MODEL,
} from "@smithable/core";
import { hasSignIn } from "./auth.js";
import { listArguments } from "./data.js";
import {
  dataKey,
  HEADER,
  hasFavorites,
  inert,
  isDated,
  names,
  ownCondition,
  storedFields,
  type Texts,
} from "./shared.js";

/** Files of the folder that are no model's: a model of that name gets "-records" after its own. */
const TAKEN = ["caller", "together"];

/** A model's module of its own code's functions, as an import names it. */
export const useModule = (model: ModelIR) =>
  `#/generated/use/${kebab(model.name)}${TAKEN.includes(kebab(model.name)) ? "-records" : ""}.server`;

/** Where that module is. */
export const useFile = (model: ModelIR) => `${useModule(model).replace("#/", "src/")}.ts`;

/** src/generated/use/caller.server.ts: who is asking, for a page or section of your own. */
export function callerModule(): string {
  return `${HEADER}// Who is asking, for your own code (src/custom/).
import { type Caller, handOut } from "#/kit/caller.server";
import { currentViewer } from "#/lib/viewer.server";

export type { Caller };

/**
 * The person asking, or null for a visitor. Ask in each request and pass it on as it is: a copy,
 * a changed one or one kept from another request is refused by the functions beside this file.
 */
export async function currentCaller(): Promise<Caller | null> {
  return handOut(await currentViewer());
}
`;
}

/** The values a condition takes for a field: those its record holds. */
function valueType(f: FieldIR): string {
  const empty = f.required ? "" : " | null";
  if (f.type.kind === "choice")
    return `Is<${f.type.values.map((v) => JSON.stringify(v)).join(" | ")}>${empty}`;
  if (f.type.kind === "relation")
    return `Is<${f.type.model === USER_MODEL ? "string" : "number"}>${empty}`;
  switch (f.type.name) {
    case "int":
    case "decimal":
    case "money":
      return `Within<number>${empty}`;
    case "date":
      return `Within<string>${empty}`;
    case "datetime":
      return `Within<Date>${empty}`;
    case "bool":
      return `Is<boolean>${empty}`;
    default:
      return `Is<string>${empty}`;
  }
}

/** src/generated/use/<model>.server.ts: the model's records, for the app's own code. */
export function recordsModule(model: ModelIR, ir: SpecIR, t: Texts, auth: AuthIR): string {
  const n = names(model, t);
  const one = inert(n.label.toLowerCase());
  const many = inert(n.pluralLabel.toLowerCase());
  const stored = storedFields(model).filter((f) => !isUpload(f));
  const sorted = stored.filter((f) => f.type.kind !== "relation");
  const own =
    hasSignIn(auth) && !stored.some((f) => f.name === "mine") ? ownCondition(model, n) : undefined;
  const single = ir.pages.some(
    (p) =>
      (p.pattern.kind === "settings" || p.pattern.kind === "onboarding") &&
      p.pattern.model === model.name,
  );
  const lines = [
    "id: Is<number>",
    ...stored.map((f) => `${f.name}: ${valueType(f)}`),
    "createdAt: Within<Date>",
  ].map((line) => `  ${line.replace(": ", "?: ")};`);
  const ranged = lines.some((line) => line.includes("Within<"));
  const dates = sorted.filter(isDated).map((f) => f.name);
  const args = listArguments(model, ir)
    .map((name) =>
      name === "limit"
        ? "limitOf(ask.limit)"
        : `sortOf(COLUMNS, ask.order${dates.length ? `, ${JSON.stringify(dates)}` : ""})`,
    )
    .join(", ");
  // Only an app with a contract to hold code to has the calls that do.
  const held = ir.actions.some((a) => a.custom && a.touches);
  const values = (how: "create" | "update") =>
    held ? `contracted("${model.name}", "${how}", values)` : "values";
  return `${HEADER}// The ${many} for your own code (src/custom/): what the caller may do, and no more. Each function
// checks access, writes the activity line and runs the hooks, as the app's own pages do.
${own ? `import { ${own.startsWith("eq(") ? "eq, " : ""}sql } from "drizzle-orm";\n` : ""}import * as schema from "#/db/schema";
import { accepted, type Caller${held ? ", contracted" : ""} } from "#/kit/caller.server";
import { conditionOf, type Given, type Is, limitOf, sortOf${ranged ? ", type Within" : ""} } from "#/kit/condition";
import { reads, type Run, writes } from "#/kit/together.server";
import type { ${n.settableValues} } from "../${kebab(model.name)}.schema";
import { ${n.data} } from "../${kebab(model.name)}.server";

/** One of the ${many}, as the functions below give it: amounts in cents, a date as "2026-10-05". */
export type ${model.name}Record = Awaited<ReturnType<typeof ${n.data}.list>>[number];

/** What one is made of; what may be empty may be left out. */
export type ${model.name}Values = Given<${n.settableValues}>;

/** Which ${many}: every line must fit, each by a value the record holds, several, or a range; null is an empty one. */
export interface ${model.name}Where {
${lines.join("\n")}${own ? `\n  /** The caller's own only. */\n  mine?: true;` : ""}
}

/** What they are sorted by, from low to high; with "-" before it, from high to low. */
export type ${model.name}Sort = \`\${"" | "-"}\${${["id", ...sorted.map((f) => f.name), "createdAt"].map((k) => JSON.stringify(k)).join(" | ")}}\`;

const COLUMNS = {
${["id: id", ...stored.map((f) => `${f.name}: ${dataKey(f)}`), "createdAt: createdAt"].map((line) => `  ${line.replace(": ", `: ${n.table}.`)},`).join("\n")}
};

/** What is asked for, as the data functions take it. */
interface Ask {
  where?: ${model.name}Where;
  order?: ${model.name}Sort;
  limit?: number;
}
const asked = (${own ? "viewer" : "_viewer"}: ReturnType<typeof accepted>, ask: Ask) =>
  [conditionOf(COLUMNS, ask.where${own ? `, viewer ? ${own} : sql\`false\`` : ""}), ${args}] as const;

export const ${n.tableKey} = {
  /** The ${many} the caller may read, newest first unless \`order\` says otherwise; all of them without \`limit\`. */
  async list(caller: Caller | null, ask: Ask = {}) {
    const viewer = accepted(caller);
    return ${n.data}.list(viewer, ...asked(viewer, ask));
  },
${
  single
    ? `
  /** The caller's one ${one}, or null when there is none. */
  async first(caller: Caller | null) {
    return ${n.data}.first(accepted(caller));
  },
`
    : ""
}
  /** The ${one}, or null when there is none the caller may read. */
  async get(caller: Caller | null, id: number) {
    return ${n.data}.get(accepted(caller), id);
  },

  /** Adds one, as the caller. */
  async create(caller: Caller | null, values: ${model.name}Values) {
    return ${n.data}.create(accepted(caller), ${values("create")} as ${n.settableValues});
  },

  /** Changes the values given; the others stay as they are. */
  async update(caller: Caller | null, id: number, values: Partial<${model.name}Values>) {
    return ${n.data}.update(accepted(caller), id, ${values("update")});
  },

  /** Deletes it, to the trash where the ${many} have one. */
  async remove(caller: Caller | null, id: number) {
    ${held ? `const viewer = accepted(caller);\n    contracted("${model.name}", "remove", {});\n    return ${n.data}.remove(viewer, id);` : `return ${n.data}.remove(accepted(caller), id);`}
  },
${
  hasFavorites(model, ir, auth)
    ? `
  /** The ids of the ${many} the caller saved. */
  async saved(caller: Caller | null) {
    return ${n.data}.saved(accepted(caller));
  },

  /** Saves it for the caller, or no longer; whether it is saved now. */
  async toggleSaved(caller: Caller | null, id: number) {
    return ${n.data}.toggleSaved(accepted(caller), id);
  },
`
    : ""
}};

/** The same as a part of \`together\` (together.server.ts), which gives them: at once, as its caller. */
export const ${stepsOf(n)} = (run: Run) => ({
  /** The ${many} the caller may read, as they are by now. */
  list: (ask: Ask = {}) => reads(run, (viewer, tx) => ${n.data}.listIn(tx, viewer, ...asked(viewer, ask))),
  /** The ${one} as it is by now, or null when there is none the caller may read. */
  get: (id: number) => reads(run, (viewer, tx) => ${n.data}.getIn(tx, viewer, id)),
  /** Adds one. */
  create: (values: ${model.name}Values) => writes(run, (viewer) => ${n.data}.createNow(viewer, ${values("create")} as ${n.settableValues})),
  /** Changes the values given; the others stay as they are. */
  update: (id: number, values: Partial<${model.name}Values>) => writes(run, (viewer) => ${n.data}.updateNow(viewer, id, ${values("update")})),
  /** Deletes it, to the trash where the ${many} have one. */
  remove: (id: number): void => writes(run, (viewer) => ${held ? `(contracted("${model.name}", "remove", {}), ${n.data}.removeNow(viewer, id))` : `${n.data}.removeNow(viewer, id)`}),
});
`;
}

/** What a model's use module calls its part of \`together\`. */
const stepsOf = (n: ReturnType<typeof names>) => `${n.tableKey}Together`;

/** src/generated/use/together.server.ts: several changes, all or nothing, for the app's own code. */
export function togetherModule(ir: SpecIR, t: Texts): string {
  const models = ir.models.map((model) => ({ model, n: names(model, t) }));
  const [first] = models;
  const example = first
    ? ` *
 *   await together(caller, (use) => {
 *     const one = use.${first.n.tableKey}.create({ … });
 *     use.${first.n.tableKey}.update(one.id, { … });
 *   });
`
    : "";
  return `${HEADER}// Several changes for your own code (src/custom/), all or nothing.
import type { Caller } from "#/kit/caller.server";
import { allOrNothing, type Claim, type Run } from "#/kit/together.server";
${models.map(({ model, n }) => `import { ${stepsOf(n)} } from "${useModule(model)}";`).join("\n")}

export type { Claim };

const uses = (${first ? "run" : "_run"}: Run) => ({
${models.map(({ n }) => `  ${n.tableKey}: ${stepsOf(n)}(run),`).join("\n")}
});

/** What the function given to \`together\` changes and reads records with, as the caller. */
export type Use = ReturnType<typeof uses>;

/**
 * Makes several changes, all or none: when one is refused or your function throws, nothing is
 * changed, nobody is told and no hook runs. It resolves to what your function returns.
${example} *
 * Each step checks access as the functions beside this file do, on the records as they are by
 * then, and gives its record at once: your function is not async. The hooks run after all of it
 * is saved, in the steps' order; when one throws the others still run, and then this throws. A
 * mail or a call cannot be taken back: send it after this, not inside. An incoming call passes on
 * its \`claim\`, and is then done with these changes.
 */
export async function together<T>(
  caller: Caller | null,
  steps: (use: Use) => T extends PromiseLike<unknown> ? never : T,
  { claim }: { claim?: Claim } = {},
): Promise<T> {
  return allOrNothing<Use, T>(caller, uses, steps, claim);
}
`;
}
