// Import from a file in the app and the API (A 238): for each model with a list page, the kit's
// import (src/kit/import.server.ts) with this model's parts, the server functions the list page's
// Import calls, and the batch the API's POST takes. Nothing new in the spec.
import {
  type AuthIR,
  type FieldIR,
  kebab,
  type ModelIR,
  pageModel,
  plural,
  type SpecIR,
  USER_MODEL,
} from "@smithable/core";
import { hasSignIn } from "./auth.js";
import { closedBy } from "./data.js";
import { importUniqueKeys } from "./import.js";
import { creatorOwned, ownerKey } from "./owners.js";
import {
  composedName,
  dataKey,
  HEADER,
  inert,
  modelNamed,
  names,
  SCHEMA_IMPORT,
  type Texts,
  titleField,
} from "./shared.js";

/**
 * The models records can be imported into: those with a list page (its Import), and those the API
 * offers (a JSON list; `api` names them), each undone through this module.
 */
export function importModels(ir: SpecIR, api: string[] = []): ModelIR[] {
  return ir.models.filter(
    (m) =>
      m.name !== USER_MODEL &&
      (api.includes(m.name) ||
        ir.pages.some((p) => p.pattern.kind === "crud" && pageModel(p) === m.name)),
  );
}

/** The names a list page and the API call it by. */
export function importNames(model: ModelIR) {
  const p = plural(model.name);
  return {
    module: `#/generated/${kebab(model.name)}.import`,
    server: `#/generated/${kebab(model.name)}.import.server`,
    run: `import${p}`,
    undo: `undoImport${p}`,
    rows: `import${p}Rows`,
    undoRows: `undo${p}Import`,
    canUndo: `canUndo${p}Import`,
  };
}

/** A reference a file can fill by the title of the record it names (not people who sign in). */
const referenced = (f: FieldIR) =>
  f.type.kind === "relation" && !f.type.many && f.type.model !== USER_MODEL;

/** Preview only the keys whose values the file or its schema already supplies. */
function previewKeys(model: ModelIR, ir: SpecIR, auth: AuthIR) {
  return importUniqueKeys(model, auth).filter(({ fields }) =>
    fields.every(
      (f) =>
        !f.formula &&
        !f.byApp &&
        !f.sequence &&
        !(f.type.kind === "relation" && (f.type.many || f.type.model === USER_MODEL)) &&
        !(
          f.type.kind === "choice" &&
          ir.actions.some(
            (a) => !a.custom && a.on === model.name && a.set.some((v) => v.field === f.name),
          )
        ),
    ),
  );
}

export function importModule(ir: SpecIR, model: ModelIR, t: Texts, auth: AuthIR): string {
  const n = names(model, t);
  const i = importNames(model);
  const refs = model.fields.filter(referenced);
  const closes = closedBy(ir, model).length > 0;
  const keys = previewKeys(model, ir, auth);
  const owner = ownerKey(model);
  const explicitOwner = hasSignIn(auth) && !creatorOwned(model);
  const owns = keys.some(
    (k) => k.byOwner || k.fields.some((f) => explicitOwner && f.name === model.ownedBy),
  );
  const ownerValue = explicitOwner
    ? `${n.data}.ownerFor(viewer, values.${owner})`
    : "personOf(viewer)";
  const targets = [...new Set(refs.map((f) => (f.type as { model: string }).model))]
    .filter((m) => m !== model.name)
    .map((m) => modelNamed(ir, m));
  return `${HEADER}// Importing ${inert(n.pluralLabel.toLowerCase())} from a file or a JSON list (the kit's import with this model's parts).
import { and, count, inArray${keys.length ? ", eq" : ""}${model.trash ? ", isNull" : ""} } from "drizzle-orm";
import { db } from "#/db";
${SCHEMA_IMPORT}
import { app } from "#/generated/app";
${owns && !explicitOwner ? 'import { personOf, type Viewer } from "#/kit/access";' : 'import type { Viewer } from "#/kit/access";'}
${refs.length ? 'import { finder } from "#/kit/csv-read";\n' : ""}import { importRows, mayUndoImport, undoImport } from "#/kit/import.server";
import { ${n.ui} } from "./${kebab(model.name)}";
import { ${n.access}, ${n.data} } from "./${kebab(model.name)}.server";
import { ${n.schema} } from "./${kebab(model.name)}.schema";
${closes ? 'import { inClosedList } from "./closed.server";\n' : ""}${targets.map((m) => `import { ${names(m, t).data} } from "./${kebab(m.name)}.server";\n`).join("")}
${
  refs.length
    ? `/** A referenced record's id by its name, or its title alone, among those the viewer may read. */
async function lookup(viewer: Viewer | null) {
  const named: Record<string, (name: string) => number[]> = {};
  const add = (
    field: string,
    options: { value: number; label: string }[],
    titles: { id: number; title: string | null }[] = [],
  ) => {
    const title = new Map(titles.map((t) => [t.id, t.title]));
    named[field] = finder(options.map((o) => ({ id: o.value, name: o.label, title: title.get(o.value) })));
  };
${refs
  .map((f) => {
    const target = modelNamed(ir, (f.type as { model: string }).model);
    const to = names(target, t);
    const title = titleField(target);
    // A name of parts leaves the title alone to be read beside it.
    const titles =
      title !== "id" && composedName(target)
        ? `, db.select({ id: ${to.table}.id, title: ${to.table}.${title} }).from(${to.table}).where(${to.data}.readable(viewer)).all()`
        : "";
    return `  add(${JSON.stringify(dataKey(f))}, await ${to.data}.options(viewer)${titles});`;
  })
  .join("\n")}
  return (field: string, name: string) => {
    const [id, ...others] = named[field]?.(name) ?? [];
    return others.length ? "several" : id;
  };
}`
    : `/** No references: nothing to look up. */
const lookup = async () => () => undefined;`
}
${
  keys.length
    ? `
/** Compare with records the viewer may see. The insert checks every constraint again. */
function unique(viewer: Viewer, values: ReturnType<typeof ${n.schema}.parse>) {
  const checks: { fields: string[]; key: string; taken: boolean }[] = [];
${owns ? `  const owner = ${ownerValue};\n` : ""}${keys
  .map(({ fields, byOwner }) => {
    const names = fields.map(dataKey);
    const conditions = names.map((name, i) => `eq(${n.table}.${name}, v${i})`);
    if (byOwner) conditions.push(`eq(${n.table}.${owner}, owner)`);
    if (model.trash) conditions.push(`isNull(${n.table}.deletedAt)`);
    const keyValues = names.map((_, i) => `v${i}`);
    if (byOwner) keyValues.push("owner");
    return `  {
${names.map((name, i) => `    const v${i} = ${explicitOwner && name === owner ? "owner" : `values.${name}`};`).join("\n")}
    if (${keyValues.map((name) => `${name} != null`).join(" && ")}) {
      const taken = db.select({ id: ${n.table}.id }).from(${n.table})
        .where(and(${n.data}.readable(viewer), ${conditions.join(", ")})).limit(1).get();
      checks.push({ fields: ${JSON.stringify(names)}, key: JSON.stringify([${keyValues.join(", ")}]), taken: !!taken });
    }
  }`;
  })
  .join("\n")}
  return checks;
}
`
    : ""
}

/**
 * A file's rows as ${inert(n.pluralLabel.toLowerCase())}, or with \`dryRun\` what would go in; with \`mapping\` the
 * field each column fills, by place, and then the preview's \`digest\`.
 */
export function ${i.rows}(
  viewer: Viewer | null,
  file: string,
  rows: string[][],
  dryRun: boolean,
  chosen: { mapping?: (string | null)[]; digest?: string } = {},
) {
  return importRows({
    viewer,
    ui: ${n.ui},
    access: ${n.access}.create,
    remove: ${n.access}.delete,
    schema: ${n.schema},
    create: (who, values) => ${n.data}.createNow(who, values),
    ${keys.length ? "unique,\n    " : ""}lookup,
    file,
    rows,
    dryRun,
    ...chosen,
    timeZone: app.timeZone,
  });
}

/** Whether the Activity page may offer Undo for this import. */
export function ${i.canUndo}(viewer: Viewer | null, importer: string | null) {
  return mayUndoImport(${n.access}.delete, viewer, importer);
}

/** Takes an import of ${inert(n.pluralLabel.toLowerCase())} back, within a day. */
export function ${i.undoRows}(viewer: Viewer | null, id: number) {
  return undoImport({
    viewer,
    ui: ${n.ui},
    remove: ${n.access}.delete,
    id,
    trash: ${Boolean(model.trash)},
    rows: (ids) => {
      const live = ${model.trash ? `and(inArray(${n.table}.id, ids), isNull(${n.table}.deletedAt))` : `inArray(${n.table}.id, ids)`};
      const rows = db
        .select()
        .from(${n.table})
        .where(and(live, ${n.data}.readable(viewer)))
        .all();
      // Check completeness without selecting the titles or other values of hidden records.
      if (rows.length !== db.select({ n: count() }).from(${n.table}).where(live).get()?.n)
        return undefined;
      return rows.map((r) => ({
          id: r.id,
          createdAt: r.createdAt,
          updatedAt: r.updatedAt,
          title: String((r as Record<string, unknown>)[${n.ui}.titleField] ?? \`#\${r.id}\`),
      }));
    },
${closes ? `    closed: (ids) => inClosedList(db, ${JSON.stringify(model.name)}, ids),\n` : ""}    removeMany: (who, ids) => ${n.data}.removeMany(who, ids),
  });
}

`;
}

/** The server functions the list page's Import calls (the work is in the .import.server module). */
export function importFunctions(model: ModelIR): string {
  const i = importNames(model);
  return `${HEADER}// Importing from a file: the server functions a list page's Import calls (A 238).
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import { IMPORT_MAX } from "#/kit/import";
import { writeAllowed } from "#/kit/limit";
import { currentViewer } from "#/lib/viewer.server";
import { ${i.rows}, ${i.undoRows} } from "./${kebab(model.name)}.import.server";

export const ${i.run} = createServerFn({ method: "POST" })
  .validator(
    z.object({
      file: z.string().max(500),
      // A cell, a row and the file bounded: the rows, their columns and each cell's length.
      rows: z.array(z.array(z.string().max(10_000)).max(200)).max(IMPORT_MAX + 1),
      dryRun: z.boolean(),
      // The field each column fills, by place (null: left out); left out, the headers decide.
      mapping: z.array(z.string().max(200).nullable()).max(200).optional(),
      digest: z.string().max(200).optional(),
    }),
  )
  .handler(async ({ data }) => {
    const viewer = await currentViewer();
    if (!data.dryRun) writeAllowed(viewer, getRequestHeaders());
    return ${i.rows}(viewer, data.file, data.rows, data.dryRun, {
      ...(data.mapping ? { mapping: data.mapping } : {}),
      ...(data.digest !== undefined ? { digest: data.digest } : {}),
    });
  });

export const ${i.undo} = createServerFn({ method: "POST" })
  .validator(z.number().int())
  .handler(async ({ data }) => {
    const viewer = await currentViewer();
    writeAllowed(viewer, getRequestHeaders());
    return ${i.undoRows}(viewer, data);
  });
`;
}
