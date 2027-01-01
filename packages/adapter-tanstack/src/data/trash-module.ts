// The app's trash.server.ts: emptying every model's trash after thirty days.

import { kebab, type SpecIR } from "@smithable/core";
import { HEADER, modelNamed, names, references, type Texts, tableNames } from "../shared.js";

/**
 * The trash's daily emptying, once for the app (docs/design/trash.md): what has been in a trash
 * for thirty days goes for good, the models that point to others first, so a record that goes
 * is pointed to by nothing (docs/design/delete-together.md).
 */
export function trashModule(ir: SpecIR, t: Texts): string {
  // How far a model's required references reach, those required by a condition too: Customer 0, Order 1, OrderLine 2.
  const reach = (name: string, path: string[]): number =>
    Math.max(
      0,
      ...references(modelNamed(ir, name))
        .filter((f) => (f.required || f.requiredWhen) && !path.includes(f.type.model))
        .map((f) => 1 + reach(f.type.model, [...path, f.type.model])),
    );
  const models = ir.models
    .filter((m) => m.trash)
    .map((m, i) => ({ m, i, reach: reach(m.name, [m.name]) }))
    .sort((a, b) => b.reach - a.reach || a.i - b.i)
    .map(({ m }) => m);
  return `${HEADER}// The trash's daily emptying (docs/design/trash.md): what has been in a trash for thirty days goes
// for good, the models that point to others first (docs/design/delete-together.md).
import { log } from "#/kit/log.server";
import { databaseHolds, type Holding, holders as named } from "#/kit/trash.server";
${ir.models.map((m) => `import { ${names(m, t).ui} } from "./${kebab(m.name)}";`).join("\n")}
${models.map((m) => `import { ${names(m, t).data} } from "./${kebab(m.name)}.server";`).join("\n")}

/** The app's kinds of record, as the trash names what holds a record there. */
const kinds = () => ({
${ir.models.map((m) => `  ${m.name}: { table: ${JSON.stringify(tableNames(m).sqlTable)}, ...${names(m, t).ui} },`).join("\n")}
});

/** What the database keeps records of these kinds in the trash for. */
export const heldRecords = (models: string[]): Holding[] => databaseHolds(kinds(), models);

/** "2 invoices and 1 bill": the records that hold one. */
export const holders = (its: Pick<Holding, "by" | "record">[]): string => named(kinds(), its);

/** Empties every trash of what is thirty days old; how many records went. */
export function purgeTrash(now = Date.now()): number {
  let gone = 0;
  for (const [model, data] of [${models.map((m) => `["${m.name}", ${names(m, t).data}]`).join(", ")}] as const) {
    try {
      gone += data.purge(now);
    } catch (error) {
      log.error("The trash could not be emptied", { model, error }, "trash.empty");
    }
  }
  return gone;
}

// Once a day, a minute after the server starts and then every day, in production.
if (import.meta.env.SSR && import.meta.env.PROD) {
  setTimeout(purgeTrash, 60_000).unref();
  setInterval(purgeTrash, 24 * 60 * 60 * 1000).unref();
}
`;
}
