// The API's routes: list and add, one record, its pictures and files, its actions, and the
// description.

import {
  type AuthIR,
  assistantOffer,
  FILES_MAX,
  isFiles,
  isPictures,
  isSound,
  isUpload,
  kebab,
  PICTURES_MAX,
  type SpecIR,
  storesFiles,
} from "@smithable/core";
import { actionNames, askedFields } from "../actions.js";
import { importNames } from "../import-module.js";
import {
  addressOwned,
  dataKey,
  HEADER,
  inert,
  ownerOf,
  quotedText,
  type Texts,
} from "../shared.js";
import { apiParts } from "./parts.js";

/** The routes: list and add, one record, its actions, and the description. */
export function apiRoutes(ir: SpecIR, auth: AuthIR, t: Texts): Record<string, string> {
  const { models, actions, rowsActions, visitors } = apiParts(ir, auth, t);
  const files: Record<string, string> = {
    "src/routes/api/v1/openapi[.]json.ts": `${HEADER}// The API's description in the OpenAPI format, with no key needed to read it: with a key, or
// signed in, what the caller's role may call (an administrator: all of it); otherwise what anyone
// may read or add, which in an app with nothing public is nothing (no model or field names to a
// stranger).
import { createFileRoute } from "@tanstack/react-router";
import { OPENAPI_BY_ROLE, VISITOR_OPENAPI } from "#/generated/api.server";
import { callerOf } from "#/kit/api.server";
import { currentViewer } from "#/lib/viewer.server";

export const Route = createFileRoute("/api/v1/openapi.json")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        // A key reads as its role; a person signed in, as theirs.
        const viewer = callerOf(request).viewer || (await currentViewer());
        const own = viewer && !viewer.system ? OPENAPI_BY_ROLE.get(viewer.role) : undefined;
        return Response.json(own ?? VISITOR_OPENAPI);
      },
    },
  },
});
`,
  };
  for (const { model, n, path } of models) {
    const camelName = model.name[0]?.toLowerCase() + model.name.slice(1);
    const own = actions.filter((a) => a.on === model.name && a.merge?.into !== "new");
    const combines = actions.filter((a) => a.on === model.name && a.merge?.into === "new");
    // What anyone may read or add takes a call without a key too, as the visitor.
    const reads = visitors.read.includes(model.name) ? "openApiCall" : "apiCall";
    const adds = visitors.create.includes(model.name) ? "openApiCall" : "apiCall";
    files[`src/routes/api/v1/${path}/index.ts`] =
      `${HEADER}// ${inert(n.pluralLabel)} for programs with a key (docs/design/integrations.md §2): what the key's role may read, a page at a time, and adding one.
import { createFileRoute } from "@tanstack/react-router";
import { ${camelName}FromApi, ${camelName}ToApi${model.trash && ir.app.timezone ? ", momentOut" : ""} } from "#/generated/api.server";
import { ${n.data} } from "#/generated/${kebab(model.name)}.server";
import { ${[...new Set([reads, adds, ...(adds === "openApiCall" ? ["BadInput"] : [])])].sort().join(", ")} } from "#/kit/api.server";
import { importItems } from "#/kit/import.server";
import { whereFromQuery } from "#/kit/where";

export const Route = createFileRoute("/api/v1/${path}/")({
  server: {
    handlers: {
      GET: ({ request }) =>
        ${reads}(request, async (viewer) => {
          const query = new URL(request.url).searchParams;${
            model.trash
              ? `
          // ?trashed=true: the trash, what this key may delete in it (docs/design/trash.md).
          if (query.get("trashed") === "true") {
            const rows = await ${n.data}.trash(viewer);
            const items = rows.map((row) => ({ ...${camelName}ToApi(row), deletedAt: ${ir.app.timezone ? "momentOut(row.deletedAt)" : "row.deletedAt instanceof Date ? row.deletedAt.toISOString() : row.deletedAt"} }));
            return { items, page: 1, pages: 1, total: items.length };
          }`
              : ""
          }
          // Whole numbers in their bounds: a limit of 1 to 100, a page from 1 (T821 #8).
          const whole = (name: string, fallback: number) => {
            const n = Number(query.get(name));
            return Number.isSafeInteger(n) && n >= 1 ? n : fallback;
          };
          const limit = Math.min(100, whole("limit", 100));
          const page = Math.min(whole("page", 1), 1_000_000);
          // Filters as fields (?status=sent, a list as a,b, a range as from..to, mine=true), search, sort.
          const where = whereFromQuery(query, ["limit", "page", "search", "sort", "sum"${model.trash ? ', "trashed"' : ""}]);
          const search = query.get("search") ?? undefined;
          const { items, total } = await ${n.data}.find(viewer, {
            where,
            search,
            sort: query.get("sort") ?? undefined,
            limit,
            offset: (page - 1) * limit,
          });
          // ?sum=total adds up a number field over every record that fits, not only this page.
          // Each field once, at most ten.
          const sums = [...new Set(query.get("sum")?.split(",").filter(Boolean))].slice(0, 10);
          return {
            items: items.map(${camelName}ToApi),
            page,
            pages: Math.max(1, Math.ceil(total / limit)),
            total,
            ...(sums?.length
              ? { sums: Object.fromEntries(await Promise.all(sums.map(async (field) => [field, await ${n.data}.measure(viewer, "sum", { field, where, search })]))) }
              : {}),
          };
        }),
      POST: ({ request }) =>
        ${adds}(request, async (viewer, body) => {
          // A list is an import (A 238): every item checked, each one's id or refusal, one line to undo it by.
          if (Array.isArray(body)) {
${
  adds === "openApiCall"
    ? `            // An import is a key's: a visitor adds one at a time (T821 #9).
            if (viewer === null) throw new BadInput("Add one at a time.");
`
    : ""
}            const { results, undo } = await importItems(viewer, ${JSON.stringify(model.name)}, body, (item) => ${n.data}.create(viewer, ${camelName}FromApi(item) as never));
            return { results, ...(undo !== undefined ? { undo: \`/api/v1/${path}/imports/\${undo}\` } : {}) };
          }
          const made = await ${n.data}.create(viewer, ${camelName}FromApi(body) as never);
          // Read again, with what is worked out; one the caller may not read, as it was saved.
          return ${camelName}ToApi((await ${n.data}.get(viewer, made.id)) ?? made);
        }, 201),
    },
  },
});
`;
    // An import taken back (A 238): by the key that made it, within a day.
    files[`src/routes/api/v1/${path}/imports.$id.ts`] =
      `${HEADER}// An import of ${inert(n.pluralLabel.toLowerCase())} taken back, by the key that made it, within a day (A 238).
import { createFileRoute } from "@tanstack/react-router";
import { ${importNames(model).undoRows} } from "${importNames(model).server}";
import { apiCall } from "#/kit/api.server";

export const Route = createFileRoute("/api/v1/${path}/imports/$id")({
  server: {
    handlers: {
      DELETE: ({ request, params }) =>
        apiCall(request, (viewer) => ${importNames(model).undoRows}(viewer, Number(params.id))),
    },
  },
});
`;
    // The same list as CSV, for a spreadsheet: every record that fits, at most 10,000.
    // A list cut there says so in the file's name and the headers.
    files[`src/routes/api/v1/${path}[.]csv.ts`] =
      `${HEADER}// ${inert(n.pluralLabel)} as CSV for programs with a key: the same filters, search and sort as the JSON list.
import { createFileRoute } from "@tanstack/react-router";
import { ${n.ui} } from "${n.module}";
import { ${n.data} } from "#/generated/${kebab(model.name)}.server";
import { ${reads} } from "#/kit/api.server";
import { app } from "#/generated/app";
import { csvName, csvOf } from "#/kit/csv";
import { whereFromQuery } from "#/kit/where";

export const Route = createFileRoute("/api/v1/${path}.csv")({
  server: {
    handlers: {
      GET: ({ request }) =>
        ${reads}(request, async (viewer) => {
          const query = new URL(request.url).searchParams;
          const { items, total } = await ${n.data}.find(viewer, {
            where: whereFromQuery(query, ["search", "sort"]),
            search: query.get("search") ?? undefined,
            sort: query.get("sort") ?? undefined,
            limit: 10_000,
          });
          // Cut at the cap: the file's name says so, as the app's export does, and X-Rows of
          // X-Total-Count tells a program. The paged JSON list gives every record.
          const cut = total > items.length ? { shown: items.length, total } : undefined;
          return new Response(csvOf(${n.ui}, items as never, app.timeZone), {
            headers: {
              "Content-Type": "text/csv; charset=utf-8",
              "Content-Disposition": \`attachment; filename="\${csvName(${JSON.stringify(path)}, app.timeZone, cut)}"\`,
              "X-Total-Count": String(total),
              "X-Rows": String(items.length),
            },
          });
        }),
    },
  },
});
`;
    files[`src/routes/api/v1/${path}/$id.ts`] =
      `${HEADER}// One ${inert(n.label.toLowerCase())} for programs with a key: read, change (the fields given) or delete it.
import { createFileRoute } from "@tanstack/react-router";
import { ${camelName}FromApi, ${camelName}ToApi } from "#/generated/api.server";
import { ${n.data} } from "#/generated/${kebab(model.name)}.server";
import { ${[...(reads === "openApiCall" ? ["apiCall", "openApiCall"] : ["apiCall"]), ...(model.trash ? ["Gone"] : []), "NotFound"].sort().join(", ")} } from "#/kit/api.server";

const found = async (viewer: Parameters<typeof ${n.data}.get>[0], id: string) => {
  const row = await ${n.data}.get(viewer, Number(id));${
    model.trash
      ? `
  // In the trash (docs/design/trash.md): gone, with when, by whom and how to restore it.
  const gone = row ? null : await ${n.data}.trashed(viewer, Number(id));
  if (gone)
    throw new Gone("This ${quotedText(n.label.toLowerCase())} is in the trash.", {
      deletedAt: gone.deletedAt.toISOString(),
      deletedBy: gone.by,
      removedOn: gone.until.toISOString(),
      restore: \`/api/v1/${path}/\${id}/restore\`,
    });`
      : ""
  }
  if (!row) throw new NotFound("No such ${quotedText(n.label.toLowerCase())}, or not one this key may read.");
  return row;
};

export const Route = createFileRoute("/api/v1/${path}/$id")({
  server: {
    handlers: {
      GET: ({ request, params }) => ${reads}(request, async (viewer) => ${camelName}ToApi(await found(viewer, params.id))),
      PATCH: ({ request, params }) =>
        apiCall(request, async (viewer, body) => {
          const row = await found(viewer, params.id);
          // Only what differs from the record is written; nothing that differs is no change.
          const changes = ${camelName}FromApi(body, row);
          if (!Object.keys(changes).length) return ${camelName}ToApi(row);
          const changed = await ${n.data}.update(viewer, row.id, changes as never);
          // Read again, with what is worked out; one the caller may no longer read, as it was saved.
          return ${camelName}ToApi((await ${n.data}.get(viewer, row.id)) ?? changed);
        }),
      DELETE: ({ request, params }) =>
        apiCall(request, async (viewer) => {${
          model.trash
            ? `
          // ?permanent=true removes a record in the trash for good; otherwise it goes to the trash.
          if (new URL(request.url).searchParams.get("permanent") === "true") {
            if (!${n.data}.removeForGood(viewer, [Number(params.id)]).deleted)
              throw new NotFound("No such ${quotedText(n.label.toLowerCase())} in the trash, or not one this key may delete.");
            return;
          }`
            : ""
        }
          const row = await found(viewer, params.id);
          // ?together=true takes the records that point to it along (docs/design/delete-together.md).
          await ${n.data}.remove(viewer, row.id, new URL(request.url).searchParams.get("together") === "true");
        }),
    },
  },
});
`;
    // Out of the trash (docs/design/trash.md): the record restored, as GET gives it.
    if (model.trash)
      files[`src/routes/api/v1/${path}/$id.restore.ts`] =
        `${HEADER}// A ${inert(n.label.toLowerCase())} taken out of the trash, by a key whose role may delete it.
import { createFileRoute } from "@tanstack/react-router";
import { ${camelName}ToApi } from "#/generated/api.server";
import { ${n.data} } from "#/generated/${kebab(model.name)}.server";
import { apiCall, NotFound } from "#/kit/api.server";

export const Route = createFileRoute("/api/v1/${path}/$id/restore")({
  server: {
    handlers: {
      POST: ({ request, params }) =>
        apiCall(request, async (viewer) => {
          const id = Number(params.id);
          if (!${n.data}.restore(viewer, [id]).restored)
            throw new NotFound("No such ${quotedText(n.label.toLowerCase())} in the trash, or not one this key may restore.");
          const row = await ${n.data}.get(viewer, id);
          if (!row) throw new NotFound("No such ${quotedText(n.label.toLowerCase())}, or not one this key may read.");
          return ${camelName}ToApi(row);
        }),
    },
  },
});
`;
    // Its pictures and documents: fetched, and sent as the body (docs/design/attachments.md §2).
    const uploads = model.fields.filter(isUpload);
    if (uploads.length)
      files[`src/routes/api/v1/${path}/$id.$field.ts`] =
        `${HEADER}// A ${inert(n.label.toLowerCase())}'s pictures and documents, for programs with a key: GET one (?n= for the n-th of
// several), PUT one as the body (a document's name in X-File-Name, a picture's description in
// X-Alt); a field of several gets it added.
import { createFileRoute } from "@tanstack/react-router";
import { ${n.access}, ${n.data} } from "#/generated/${kebab(model.name)}.server";
import { ${addressOwned(model) ? "addressOwner, " : ""}check } from "#/kit/access";
import { BadInput, bytesOf, fileCall, NotFound, TooLarge } from "#/kit/api.server";
import { bodySize, BodyLimit } from "#/kit/bounded-body";
import { storeUpload } from "#/kit/receipts.server";
import {
  BadFile,
  BadPicture,
  deleteFile,
  deletePicture,
  FILE_MAX_BYTES,
  PICTURE_MAX_BYTES,
  type Picture,
  release,
  reserveUpload,
  type StoredFile,
  saveFile,
  savePicture,
  scanned,
  uploadResponse,
} from "#/kit/uploads";

const FIELDS: Record<string, { kind: "picture" | "file"; key: string; many: boolean; max: number${uploads.some(isSound) ? "; sound?: true" : ""} }> = {
${uploads.map((f) => `  ${JSON.stringify(f.name)}: { kind: "${storesFiles(f) ? "file" : "picture"}", key: ${JSON.stringify(dataKey(f))}, many: ${isFiles(f) || isPictures(f)}, max: ${isFiles(f) ? FILES_MAX : (f.max ?? PICTURES_MAX)}${isSound(f) ? ", sound: true" : ""} },`).join("\n")}
};

async function target(viewer: Parameters<typeof ${n.data}.get>[0], id: string, name: string) {
  // Its own fields only: "constructor" or "__proto__" is no field (T821 #5).
  const field = Object.hasOwn(FIELDS, name) ? FIELDS[name] : undefined;
  if (!field) throw new NotFound("This ${quotedText(n.label.toLowerCase())} has no picture or document by that name.");
  const row = await ${n.data}.get(viewer, Number(id));
  if (!row) throw new NotFound("No such ${quotedText(n.label.toLowerCase())}, or not one this key may read.");
  return { field, row, value: (row as Record<string, unknown>)[field.key] };
}

export const Route = createFileRoute("/api/v1/${path}/$id/$field")({
  server: {
    handlers: {
      GET: ({ request, params }) =>
        fileCall(request, async (viewer) => {
          const { field, value } = await target(viewer, params.id, params.field);
          const n = Number(new URL(request.url).searchParams.get("n") ?? 0);
          return uploadResponse(request, field.kind, field.many ? (Array.isArray(value) ? value[n] : undefined) : value, false${model.window ? ", true" : ""});
        }${reads === "openApiCall" ? ", true" : ""}),
      PUT: ({ request, params }) =>
        fileCall(request, async (viewer) => {
          const { field, row, value } = await target(viewer, params.id, params.field);
          // The right to change it first: a file is neither read, scanned nor stored for a caller
          // who may not (T821 #5).
          check(${n.access}.write, viewer, ${ownerOf(model, n, "row")} as string | null);
          const list = Array.isArray(value) ? value : [];
          if (field.many && list.length >= field.max) throw new BadInput(\`At most \${field.max} here.\`);
          const max = field.kind === "file" ? FILE_MAX_BYTES : PICTURE_MAX_BYTES;
          // Over the limit by its declared length (413, as the browser's route answers), or the
          // app's storage is full (UPLOADS_MAX_BYTES): refused before the body is read.
          let size: number;
          try { size = bodySize(request, max); }
          catch (error) {
            if (error instanceof BodyLimit) throw new TooLarge(\`The file is larger than \${max / 1_000_000} MB, or its length is not a number.\`);
            throw error;
          }
          const held = await reserveUpload(size).catch((error) => {
            if (error instanceof BadFile) throw new BadInput(error.message);
            throw error;
          });
          if (!held) throw new BadInput("There is no room left for files in this app.");
          let stored: unknown;
          // The room held is given back when the file is refused or cannot be stored.
          try {
            const bytes = await bytesOf(request, max);
            try {
              await scanned(bytes);
            } catch (error) {
              if (error instanceof BadFile) throw new BadInput(error.message);
              throw error;
            }
            // A name as sent, decoded where it is encoded; a stray "%" is kept as written.
            const named = (header: string) => {
              const raw = request.headers.get(header) ?? "";
              try {
                return decodeURIComponent(raw);
              } catch {
                return raw;
              }
            };
            try {
              stored = storeUpload(viewer?.id ?? null, ${JSON.stringify(kebab(model.name))}, params.field, ${n.data}.uses,
                () => field.kind === "file" ? saveFile(${JSON.stringify(kebab(model.name))}, bytes, named("x-file-name"), held${uploads.some(isSound) ? ", field.sound" : ""}) : savePicture(${JSON.stringify(kebab(model.name))}, bytes, named("x-alt"), false, held));
            } catch (error) {
              if (error instanceof BadFile || error instanceof BadPicture) throw new BadInput(error.message);
              throw error;
            }
          } finally {
            release(held);
          }
          const sent = stored as { file: string; receipt: string };
          try {
            // A field of several as it is in the change's own transaction: two sent at once both
            // stay, and the limit holds (T2187).
            await ${n.data}.update(viewer, row.id, (field.many
              ? (before: Record<string, unknown>) => {
                  const current = Array.isArray(before[field.key]) ? (before[field.key] as unknown[]) : [];
                  if (current.length >= field.max) throw new BadInput(\`At most \${field.max} here.\`);
                  return { [field.key]: [...current, sent] };
                }
              : { [field.key]: sent }) as never);
          } catch (error) {
            // The record did not take it: the file it would have had goes again.
            const still = ${n.data}.uses((stored as { file: string }).file);
            if (field.kind === "file") deleteFile(stored as StoredFile, still);
            else deletePicture(stored as Picture, still);
            throw error;
          }
          return stored;
        }),
    },
  },
});
`;
    const onRows = rowsActions.filter((a) => a.rows.model === model.name);
    if (onRows.length || combines.length)
      files[`src/routes/api/v1/${path}/actions.$action.ts`] =
        `${HEADER}// The actions offered on ${inert(n.pluralLabel.toLowerCase())} picked by id, for programs with a key.
import { createFileRoute } from "@tanstack/react-router";
${combines.length ? `import { ${camelName}ToApi } from "#/generated/api.server";\nimport { ${n.data} } from "#/generated/${kebab(model.name)}.server";\n` : ""}${combines.map((a) => `import { ${actionNames(a).run} } from "#/generated/actions/${kebab(a.name)}.server";\n`).join("")}${onRows.map((a) => `import { ${actionNames(a).run} } from "#/generated/actions/${kebab(a.name)}.server";\nimport { ${actionNames(a).input} } from "#/generated/actions/${kebab(a.name)}.input";\n`).join("")}import { apiCall, NotFound } from "#/kit/api.server";${combines.length ? '\nimport { BadInput } from "#/kit/refusal";' : ""}

export const Route = createFileRoute("/api/v1/${path}/actions/$action")({
  server: {
    handlers: {
      POST: ({ request, params }) =>
        apiCall(request, async (viewer, body) => {
          // The rows as ids, beside what the action asks for.
          const { ids, ...rest } = (body ?? {}) as Record<string, unknown>;
          switch (params.action) {
${combines
  .map(
    (a) => `            case ${JSON.stringify(a.name)}: {
              // A combine: a new record from those given, in order; the answer is the new record.
              const { choices, remove } = rest;
              if (!Array.isArray(ids) || !ids.every(Number.isInteger)) throw new BadInput("Say which records: ids, a list of two or more.");
              if (choices !== undefined && (typeof choices !== "object" || choices === null || Array.isArray(choices) || !Object.values(choices).every((c) => c === "keep" || c === "sum" || c === "join" || Number.isInteger(c))))
                throw new BadInput("choices: for each field the records differ in, keep or the id of the record whose value is taken (sum or join where offered).");
              const made = await ${actionNames(a).run}(viewer, ids as number[], (choices ?? {}) as never, remove === true);
              return ((row) => (row ? ${camelName}ToApi(row) : { done: true, readable: false }))((await ${n.data}.get(viewer, made)) as Record<string, any> | undefined);
            }`,
  )
  .join("\n")}
${onRows
  .map(
    (a) => `            case ${JSON.stringify(a.name)}:
              return (await ${actionNames(a).run}(viewer, ${actionNames(a).input}.parse({ ...rest, ${a.rows.field}: ids }))) ?? {};`,
  )
  .join("\n")}
            default:
              throw new NotFound(\`There is no action "\${params.action}" here.\`);
          }
        }),
    },
  },
});
`;
    if (own.length)
      files[`src/routes/api/v1/${path}/$id.actions.$action.ts`] =
        `${HEADER}// The standard actions offered on a ${inert(n.label.toLowerCase())}, for programs with a key.
import { createFileRoute } from "@tanstack/react-router";
import { ${camelName}ToApi } from "#/generated/api.server";${`\nimport { ${n.data} } from "#/generated/${kebab(model.name)}.server";`}
${own.map((a) => `import { ${actionNames(a).run} } from "#/generated/actions/${kebab(a.name)}.server";${!a.merge && !a.split && askedFields(a).length ? `\nimport { ${actionNames(a).asks} } from "#/generated/actions/${kebab(a.name)}";` : ""}`).join("\n")}
import { apiCall, NotFound } from "#/kit/api.server";${own.some((a) => a.merge || a.split) ? '\nimport { BadInput } from "#/kit/refusal";' : ""}

export const Route = createFileRoute("/api/v1/${path}/$id/actions/$action")({
  server: {
    handlers: {
      POST: ({ request, params }) =>
        apiCall(request, async (viewer${own.some((a) => askedFields(a).length || a.merge || a.split) ? ", body" : ""}) => {
          const id = Number(params.id);
          switch (params.action) {
${own
  .map((a) => {
    // A merge (the record in the path stays) and a split (the new record): the answer is that record.
    if (a.merge)
      return `            case ${JSON.stringify(a.name)}: {
              const { others, choices } = (body ?? {}) as { others?: unknown; choices?: unknown };
              if (!Array.isArray(others) || !others.length || !others.every(Number.isInteger)) throw new BadInput("Say which records go into it: others, a list of ids.");
              if (choices !== undefined && (typeof choices !== "object" || choices === null || Array.isArray(choices) || !Object.values(choices).every((c) => c === "keep" || c === "sum" || c === "join" || Number.isInteger(c))))
                throw new BadInput("choices: for each field the records differ in, keep or the id of the record whose value is taken (sum or join where offered).");
              const merged = await ${actionNames(a).run}(viewer, [id, ...(others as number[])], (choices ?? {}) as never);
              return ((row) => (row ? ${camelName}ToApi(row) : { done: true, readable: false }))((await ${n.data}.get(viewer, merged.kept)) as Record<string, any> | undefined);
            }`;
    if (a.split)
      return `            case ${JSON.stringify(a.name)}: {
              const { move } = (body ?? {}) as { move?: unknown };
              if (!Array.isArray(move) || !move.every(Number.isInteger)) throw new BadInput("Say which records go: move, a list of ids.");
              return ((row) => (row ? ${camelName}ToApi(row) : { done: true, readable: false }))((await ${n.data}.get(viewer, await ${actionNames(a).run}(viewer, id, move as number[]))) as Record<string, any> | undefined);
            }`;
    const ran = `await ${actionNames(a).run}(viewer, id${askedFields(a).length ? `, ${actionNames(a).asks}.parse(body)` : ""})`;
    // A copy gives the new record's id: the answer is that record.
    if (a.copy)
      return `            case ${JSON.stringify(a.name)}:
              return ((row) => (row ? ${camelName}ToApi(row) : { done: true, readable: false }))((await ${n.data}.get(viewer, ${ran})) as Record<string, any> | undefined);`;
    // Any other gives the record as it is now, read again as a change's answer is.
    return `            case ${JSON.stringify(a.name)}: {
              const changed = ${ran};
              return ${camelName}ToApi((await ${n.data}.get(viewer, id)) ?? changed);
            }`;
  })
  .join("\n")}
            default:
              throw new NotFound(\`There is no action "\${params.action}" here.\`);
          }
        }),
    },
  },
});
`;
  }
  // People by name for the keys whose role may set a field that refers to a user (T729,
  // docs/design/api-only.md §3.6): the same people a form lists, by id and name only.
  const peopleRoles = auth.roles
    .map((r) => r.name)
    .filter((role) =>
      assistantOffer(ir, auth, { role }, { scope: "api" }).tools.some(
        (tool) => tool.name === "people",
      ),
    );
  if (peopleRoles.length)
    files["src/routes/api/v1/users.ts"] =
      `${HEADER}// People by name for a key whose role may set a field that refers to a user (docs/design/api-only.md
// §3.6): ?name= two letters or more, at most ten, each as id and name, never an address. Other keys
// are told there is nothing here.
import { createFileRoute } from "@tanstack/react-router";
import { apiCall } from "#/kit/api.server";
import { NotFound } from "#/kit/refusal";
import { peopleNamed } from "#/generated/user-choices.server";

const ROLES: readonly string[] = ${JSON.stringify(peopleRoles)};

export const Route = createFileRoute("/api/v1/users")({
  server: {
    handlers: {
      GET: ({ request }) =>
        apiCall(request, async (viewer) => {
          if (!ROLES.includes(viewer.role)) throw new NotFound("There is nothing here.");
          return { items: peopleNamed(new URL(request.url).searchParams.get("name") ?? "") };
        }),
    },
  },
});
`;
  return files;
}
