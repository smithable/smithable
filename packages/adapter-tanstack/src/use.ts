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
  const args = listArguments(model, ir)
    .map((name) => (name === "limit" ? "limitOf(ask.limit)" : "sortOf(COLUMNS, ask.order)"))
    .join(", ");
  return `${HEADER}// The ${many} for your own code (src/custom/): what the caller may do, and no more. Each function
// checks access, writes the activity line and runs the hooks, as the app's own pages do.
${own ? `import { ${own.startsWith("eq(") ? "eq, " : ""}sql } from "drizzle-orm";\n` : ""}import * as schema from "#/db/schema";
import { accepted, type Caller } from "#/kit/caller.server";
import { conditionOf, type Is, limitOf, sortOf${ranged ? ", type Within" : ""} } from "#/kit/condition";
import type { ${n.settableValues} } from "../${kebab(model.name)}.schema";
import { ${n.data} } from "../${kebab(model.name)}.server";

/** One of the ${many}, as the functions below give it: amounts in cents, a date as "2026-10-05". */
export type ${model.name}Record = Awaited<ReturnType<typeof ${n.data}.list>>[number];

/** What one is made of. */
export type ${model.name}Values = ${n.settableValues};

/** Which ${many}: every line must fit, each by a value the record holds, several, or a range; null is an empty one. */
export interface ${model.name}Where {
${lines.join("\n")}${own ? `\n  /** The caller's own only. */\n  mine?: true;` : ""}
}

/** What they are sorted by, from low to high; with "-" before it, from high to low. */
export type ${model.name}Sort = \`\${"" | "-"}\${${["id", ...sorted.map((f) => f.name), "createdAt"].map((k) => JSON.stringify(k)).join(" | ")}}\`;

const COLUMNS = {
${["id: id", ...stored.map((f) => `${f.name}: ${dataKey(f)}`), "createdAt: createdAt"].map((line) => `  ${line.replace(": ", `: ${n.table}.`)},`).join("\n")}
};

export const ${n.tableKey} = {
  /** The ${many} the caller may read, newest first unless \`order\` says otherwise; all of them without \`limit\`. */
  async list(caller: Caller | null, ask: { where?: ${model.name}Where; order?: ${model.name}Sort; limit?: number } = {}) {
    const viewer = accepted(caller);
    const where = conditionOf(COLUMNS, ask.where${own ? `, viewer ? ${own} : sql\`false\`` : ""});
    return ${n.data}.list(viewer, where, ${args});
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
    return ${n.data}.create(accepted(caller), values);
  },

  /** Changes the values given; the others stay as they are. */
  async update(caller: Caller | null, id: number, values: Partial<${model.name}Values>) {
    return ${n.data}.update(accepted(caller), id, values);
  },

  /** Deletes it, to the trash where the ${many} have one. */
  async remove(caller: Caller | null, id: number) {
    return ${n.data}.remove(accepted(caller), id);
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
`;
}
