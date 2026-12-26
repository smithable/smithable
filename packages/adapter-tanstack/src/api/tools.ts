// The tools for assistants: src/generated/mcp.server.ts, src/generated/ask.server.ts and the
// /mcp endpoint.

import {
  type AssistantCaller,
  type AuthIR,
  asksWith,
  assistantOffer,
  type ContentIR,
  type CustomActionIR,
  type FieldIR,
  kebab,
  pageAccess,
  roleMay,
  type SpecIR,
  type StandardActionIR,
  USER_MODEL,
  type Voice,
} from "@smithable/core";
import { actionNames, askedFields } from "../actions.js";
import { payToCreate } from "../payments.js";
import {
  addressOwned,
  dataKey,
  HEADER,
  modelNamed,
  names,
  ownerKey,
  references,
  shownTitleKey,
  type Texts,
  templateText,
  titleField,
  userFields,
} from "../shared.js";
import { conversionsCode } from "./fields.js";
import { apiParts } from "./parts.js";

/**
 * src/generated/mcp.server.ts: the tools for assistants (docs/design/assistant.md §3): seven, the
 * same for every app, described by core per caller (each role, and a visitor without a key), and
 * one dispatcher that runs them through each model's data module.
 */
export function mcpModule(ir: SpecIR, auth: AuthIR, t: Texts, content?: ContentIR): string {
  return toolsModule(ir, auth, t, content, "api");
}

/**
 * src/generated/ask.server.ts: "Ask" in the app (docs/design/assistant.md §6): the same seven tools
 * over everything the person may read in the app, offered to the callers the auth file's
 * assistant block names, and `ask`, which answers a question as the signed-in person (visitors
 * by the wording rules only).
 */
export function askModule(
  ir: SpecIR,
  auth: AuthIR,
  t: Texts,
  content?: ContentIR,
  voice: Voice = "plain",
): string {
  return toolsModule(ir, auth, t, content, "app", voice);
}

function toolsModule(
  ir: SpecIR,
  auth: AuthIR,
  t: Texts,
  content: ContentIR | undefined,
  scope: "api" | "app",
  voice: Voice = "plain",
): string {
  const app = scope === "app";
  // Ask may change things (each confirmed by the person) only when the block says so.
  const confirms = app && auth.assistant?.may === "change";
  const { models, actions, rowsActions } = app
    ? {
        models: ir.models.map((model) => ({ model, n: names(model, t) })),
        actions: ir.actions.filter((a): a is StandardActionIR => !a.custom && !a.merge && !a.split),
        rowsActions: ir.actions.filter(
          (a): a is CustomActionIR & { rows: { field: string; model: string } } =>
            Boolean(a.custom && a.rows),
        ),
      }
    : apiParts(ir, auth, t);
  const callers: AssistantCaller[] = [
    ...auth.roles.map((r) => ({ role: r.name })),
    "visitor" as const,
  ].filter((c) => !app || asksWith(auth, c) !== "nothing");
  const offers = Object.fromEntries(
    callers.map((caller) => {
      const offer = assistantOffer(ir, auth, caller, { scope, content });
      return [
        caller === "visitor" ? "visitor" : caller.role,
        {
          summary: offer.summary,
          tools: offer.tools,
          describe: Object.fromEntries(offer.kinds.map((k) => [k.model, k.description])),
        },
      ];
    }),
  );
  // People by name, when a caller is offered the lookup (T729).
  const people = Object.values(offers).some((o) => o.tools.some((tool) => tool.name === "people"));
  // A person an action asks for, shown on Ask's card by name.
  const askedPerson =
    confirms &&
    actions.some((action) =>
      askedFields(action).some((x) =>
        userFields(modelNamed(ir, x.model)).some((f) => f.name === x.field),
      ),
    );
  // Whose a record is, for allows: its owner column, or what the kind's data function says for an
  // owner by address or one step away (docs/design/support-portal-path.md §2).
  const ownerOfKind = models.some(({ model }) => addressOwned(model))
    ? "kind.whose ? kind.whose(viewer, row) : row[kind.owner]"
    : "row[kind.owner]";
  const entries = models.map(({ model, n }) => {
    const c = model.name[0]?.toLowerCase() + model.name.slice(1);
    const refs = model.fields
      .filter((f) => f.type.kind === "relation" && !f.type.many)
      .map((f) => [f.name, shownTitleKey(ir, (f.type as { model: string }).model)]);
    const searched = model.fields
      .filter(
        (f) =>
          !f.formula &&
          f.type.kind === "scalar" &&
          ["string", "text", "markdown", "email", "phone", "url"].includes(f.type.name),
      )
      .map((f) => f.name);
    // Its lists, as `read` gives them: the related kind and its reference back.
    const lists = Object.fromEntries(
      model.fields.flatMap((f) => {
        if (f.type.kind !== "relation" || !f.type.many) return [];
        const target = models.find(
          (m) => m.model.name === (f.type as { model: string }).model,
        )?.model;
        const back = target && references(target).find((r) => r.type.model === model.name);
        return target && back ? [[f.name, { kind: target.name, ref: back.name }]] : [];
      }),
    );
    const named =
      titleField(model) === "id"
        ? ", named: undefined"
        : `, named: (viewer: Viewer | null, text: string) => ${n.data}.named(viewer, text)`;
    return `  ${model.name}: { data: ${n.data}, toApi: ${c}ToApi, fromApi: ${c}FromApi, title: ${JSON.stringify(shownTitleKey(ir, model.name))}, refs: ${JSON.stringify(Object.fromEntries(refs))}, searched: ${JSON.stringify(searched)}, lists: ${JSON.stringify(lists)}, label: ${JSON.stringify(n.label.toLowerCase())}${named}${confirms && payToCreate(ir, model) ? ", paid: true" : ""}${confirms ? `, access: ${n.access}, owner: ${JSON.stringify(ownerKey(model))}, ${addressOwned(model) ? `whose: (viewer: Viewer | null, row: Record<string, unknown>) => ${n.data}.whose(viewer, row as never), ` : ""}targets: ${JSON.stringify(Object.fromEntries(model.fields.filter((f) => f.type.kind === "relation" && !f.type.many && models.some((m) => m.model.name === (f.type as { model: string }).model)).map((f) => [f.name, (f.type as { model: string }).model])))}` : ""} },`;
  });
  // For a proposed action: the kind it runs on, who may run it and when, and its name in words.
  const proposals = actions.map((action) => {
    const a = actionNames(action);
    const words = action.name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
    const asks =
      !action.merge && !action.split && askedFields(action).length ? `, asks: ${a.asks}` : "";
    // Each asked value's key, with its model and field by name and, for a reference, what it
    // refers to ("person" for a user): the card names it by its label and shows it by its title.
    const shows =
      asks &&
      `, shows: ${JSON.stringify(
        Object.fromEntries(
          askedFields(action).map((x) => {
            const field = modelNamed(ir, x.model).fields.find((f) => f.name === x.field) as FieldIR;
            const key = x.key === x.field ? dataKey(field) : `${x.model}.${dataKey(field)}`;
            const target =
              field.type.kind === "relation" && !field.type.many
                ? field.type.model === USER_MODEL
                  ? "person"
                  : field.type.model
                : null;
            return [key, [x.model, x.field, target]];
          }),
        ),
      )}`;
    // A merge or a split fits any record its rule lets the viewer run it on.
    const fits =
      action.merge || action.split
        ? "() => true"
        : `${a.fits} as (row: never, viewer: { id: string } | null) => boolean`;
    return `  ${JSON.stringify(action.name)}: { kind: ${JSON.stringify(action.on)}, access: ${a.access}, fits: ${fits}, label: ${JSON.stringify(words[0]?.toUpperCase() + words.slice(1))}${asks}${shows} },`;
  });
  // Out of the trash, as a built-in action per kind with a trash (docs/design/trash.md).
  const restores = models
    .filter(({ model }) => model.trash)
    .map(({ model, n }) => {
      const c = model.name[0]?.toLowerCase() + model.name.slice(1);
      return `    case ${JSON.stringify(`restore${model.name}`)}: {
      const id = Number(args.id);
      if (!${n.data}.restore(viewer, [id]).restored)
        throw new NotFound(\`No ${templateText(n.label.toLowerCase())} \${id} in the trash that you may restore.\`);
      return ((row) => (row ? ${c}ToApi(row) : { done: true, readable: false }))((await ${n.data}.get(viewer, id)) as Record<string, any> | undefined);
    }`;
    });
  const runs = actions.map((action) => {
    const model = modelNamed(ir, action.on);
    const c = model.name[0]?.toLowerCase() + model.name.slice(1);
    const asked = askedFields(action).length > 0;
    // A combine answers with its new record, made from the records given by id or title.
    if (action.merge?.into === "new")
      return `    case ${JSON.stringify(action.name)}: {
      if (!Array.isArray(args.ids) || args.ids.length < 2) throw new BadInput("Say which records: ids, two or more.");
      const ids: number[] = [];
      for (const one of args.ids) ids.push((await found(KINDS.${model.name}, viewer, one)).id as number);
      const choices = numbered(args.choices);
      const made = await ${actionNames(action).run}(keyed(viewer), ids, choices as never, args.remove === true);
      return ((row) => (row ? ${c}ToApi(row) : { done: true, readable: false }))((await KINDS.${model.name}.data.get(keyed(viewer), made)) as Record<string, any> | undefined);
    }`;
    // A merge keeps the record named and takes the others; a split answers with its new record.
    if (action.merge || action.split)
      return `    case ${JSON.stringify(action.name)}: {
      const row = await found(KINDS.${model.name}, viewer, args.id, "change");
      ${
        action.merge
          ? `// The others by their ids or titles, as the record itself.
      if (!Array.isArray(args.others) || !args.others.length) throw new BadInput("Say which records go into it: others, a list of ids.");
      const others: number[] = [];
      for (const one of args.others) others.push((await found(KINDS.${model.name}, viewer, one, "merge")).id as number);
      const choices = numbered(args.choices);
      const merged = await ${actionNames(action).run}(keyed(viewer), [row.id, ...others], choices as never);
      return ((row) => (row ? ${c}ToApi(row) : { done: true, readable: false }))((await KINDS.${model.name}.data.get(keyed(viewer), merged.kept)) as Record<string, any> | undefined);`
          : `if (!Array.isArray(args.move) || !args.move.every(Number.isInteger)) throw new BadInput("Say which records go: move, a list of ids.");
      return ((row) => (row ? ${c}ToApi(row) : { done: true, readable: false }))((await KINDS.${model.name}.data.get(keyed(viewer), await ${actionNames(action).run}(keyed(viewer), row.id, args.move as number[]))) as Record<string, any> | undefined);`
      }
    }`;
    // The record by its id or its title, as the other tools take it.
    const ran = `await ${actionNames(action).run}(keyed(viewer), row.id${asked ? `, ${actionNames(action).asks}.parse(args.input ?? {})` : ""})`;
    // A copy gives the new record's id: the answer is that record.
    return `    case ${JSON.stringify(action.name)}: {
      const row = await found(KINDS.${model.name}, viewer, args.id, "change");
      return ${action.copy ? `((row) => (row ? ${c}ToApi(row) : { done: true, readable: false }))((await KINDS.${model.name}.data.get(keyed(viewer), ${ran})) as Record<string, any> | undefined)` : `answered(KINDS.${model.name}, viewer, ${ran}, ${asked ? "args.input" : "undefined"})`};
    }`;
  });
  // A custom action on rows: on the ids given, with what else it asks for.
  for (const action of rowsActions) {
    const a = actionNames(action);
    runs.push(`    case ${JSON.stringify(action.name)}:
      return (await ${a.run}(keyed(viewer), ${a.input}.parse({ ...((args.input ?? {}) as object), ${action.rows.field}: args.ids }))) ?? {};`);
  }
  // Each caller's kinds of record in the words people use, for the wording rules (only what they
  // read): the words themselves read from each kind's module, which has them once.
  const worded = new Set<string>();
  const words = (app ? callers : [])
    .map((caller) => {
      const kinds = assistantOffer(ir, auth, caller, { scope, content }).kinds.map((k) => {
        const n = models.find((m) => m.model.name === k.model)?.n;
        // The list page the kind is read on, where a row's record opens; a kind without one has no link.
        const listPage = ir.pages.find(
          (p) => p.pattern.kind === "crud" && p.pattern.model === k.model,
        );
        const page = listPage?.route;
        // Whether this caller may open that page: reading its records is not that (a role reads what
        // the default access shares and opens only the pages its grant names), and Ask's first
        // questions are about the pages the person can open (T4157).
        const opens =
          listPage &&
          (auth.signIn === "none" ||
            (caller === "visitor"
              ? pageAccess(listPage, auth).public
              : roleMay(pageAccess(listPage, auth), caller.role)));
        const filters = k.filters.map((f) => (f.by === "value" ? { ...f, labels: undefined } : f));
        if (!n) return JSON.stringify({ ...k, description: undefined });
        worded.add(`import { ${n.ui} } from "./${n.module.slice("#/generated/".length)}";`);
        return `kindWords(${n.ui}, ${JSON.stringify(k.fields.map((f) => f.name))}, ${JSON.stringify(filters)}, ${JSON.stringify(k.numbers)}, ${JSON.stringify(k.by)}${page ? `, ${JSON.stringify(page)}${opens ? ", true" : ""}` : ""})`;
      });
      return `  ${JSON.stringify(caller === "visitor" ? "visitor" : caller.role)}: () => [${kinds.map((k) => `\n    ${k},`).join("")}\n  ],`;
    })
    .join("\n");
  const asks = Object.fromEntries(
    callers.map((caller) => [
      caller === "visitor" ? "visitor" : caller.role,
      asksWith(auth, caller),
    ]),
  );
  return `${HEADER}${
    app
      ? `// "Ask" in the app (docs/design/assistant.md §6): the seven tools over everything the person
// may read, as core describes them for each role the assistant block names, and ask(), which
// answers a question as the signed-in person: the wording rules first, then the host's model
// (visitors: the rules only). Every call goes through the data functions, as a page's do.`
      : `// The app's records and actions as tools for AI assistants (docs/design/assistant.md §3): seven
// tools whatever the app's size, and the app's summary as the server's instructions, both as core
// describes them for each caller; every call goes through the data functions, as the API's do.`
  }
${actions.length || rowsActions.length || app ? `import { AccessDenied, ${confirms ? "allows, type Rule, " : ""}type Viewer } from "#/kit/access";` : 'import type { Viewer } from "#/kit/access";'}
${
  app
    ? `${worded.size ? 'import type { AskFilter, AskKind, Turn } from "#/kit/ask";\nimport type { ModelUi } from "#/kit/model";' : 'import type { AskKind, Turn } from "#/kit/ask";'}\nimport { STARTERS, starters } from "#/kit/ask";
import { type Answer, answer, ${confirms ? "type Card, " : ""}hostModel${confirms ? ", type Json" : ""} } from "#/kit/assistant.server";\nimport { app as appUi } from "#/generated/app";\n`
    : ""
}${app ? `import { count, LIMITS${confirms ? ", writeAllowed" : ""} } from "#/kit/limit";\nimport { w } from "#/kit/words";\n` : confirms ? 'import { writeAllowed } from "#/kit/limit";\n' : ""}import { BadInput, NotFound } from "#/kit/refusal";
import { NoSuchValue, nearest } from "#/kit/where";${people || askedPerson ? `\nimport { ${[people && "peopleNamed", askedPerson && "personName"].filter(Boolean).join(", ")} } from "./user-choices.server";` : ""}
${confirms ? 'import { type ChangeKind, type Offer, offered } from "#/kit/tools";\nimport { traceThrough } from "#/kit/trace.server";' : 'import type { Offer, ToolKind } from "#/kit/tools";'}
${
  app
    ? ""
    : `import { ${models
        .flatMap(({ model }) => {
          const c = model.name[0]?.toLowerCase() + model.name.slice(1);
          return [`${c}FromApi`, `${c}ToApi`];
        })
        .concat("savedAnswer")
        .sort()
        .join(", ")} } from "./api.server";`
}
${models.map(({ model, n }) => `import { ${confirms ? `${n.access}, ` : ""}${n.data} } from "./${kebab(model.name)}.server";`).join("\n")}${worded.size ? `\n${[...worded].sort().join("\n")}` : ""}
${actions
  .map((a) => {
    const plain = !a.merge && !a.split;
    const fromModule = [
      ...(confirms ? [actionNames(a).access] : []),
      ...(plain && askedFields(a).length ? [actionNames(a).asks] : []),
      ...(confirms && plain ? [actionNames(a).fits] : []),
    ];
    return `import { ${actionNames(a).run} } from "./actions/${kebab(a.name)}.server";${fromModule.length ? `\nimport { ${fromModule.join(", ")} } from "./actions/${kebab(a.name)}";` : ""}`;
  })
  .join("\n")}${rowsActions
  .map(
    (a) =>
      `\nimport { ${actionNames(a).run} } from "./actions/${kebab(a.name)}.server";\nimport { ${actionNames(a).input} } from "./actions/${kebab(a.name)}.input";${confirms ? `\nimport { ${actionNames(a).access} } from "./actions/${kebab(a.name)}";` : ""}`,
  )
  .join("")}
${app ? conversionsCode(models, ir.app.timezone) : ""}

/**
 * What each caller is offered (by the key's role, and for a visitor without a key): the tools,
 * the summary, and what describe answers per kind, as that caller may use it.
 */
const OFFERS: Record<string, Offer & { describe: Record<string, string> }> = ${JSON.stringify(offers, null, 2)};

/** The offer for a caller; a role the app does not know gets nothing. */
export function offerFor(viewer: Viewer | null): Offer & { describe: Record<string, string> } {
  const caller = viewer?.role ?? "visitor";
  return Object.hasOwn(OFFERS, caller) ? OFFERS[caller] : { summary: "", tools: [], describe: {} };
}

type Kind = ${confirms ? "ChangeKind" : "ToolKind"};

/** Each kind's data functions and conversions, its title field, and its references' titles. */
const KINDS: Record<string, Kind> = {
${entries.join("\n")}
};

const kindOf = (args: Record<string, unknown>): Kind => {
  const kind = Object.hasOwn(KINDS, String(args.kind)) ? KINDS[String(args.kind)] : undefined;
  if (!kind) throw new BadInput(\`There is no kind "\${String(args.kind)}". Kinds: \${Object.keys(KINDS).join(", ")}.\`);
  return kind;
};

${
  actions.some((a) => a.merge)
    ? `/** A merge's choices as a model gives them: keep, sum, join, or a record's id (a number in words too). */
function numbered(choices: unknown): Record<string, string | number> {
  if (choices === undefined) return {};
  if (typeof choices !== "object" || choices === null || Array.isArray(choices)) throw new BadInput("choices: for each field the records differ in, keep or the id of the record whose value is taken.");
  return Object.fromEntries(Object.entries(choices).map(([key, c]) => [key, typeof c === "string" && /^\\d+$/.test(c) ? Number(c) : c]));
}

`
    : ""
}/**
 * A record the caller may use, by its id or by its title (an invoice's number): one that fits,
 * never a guess; "not there" and "not yours" are the same answer.
 */
async function found(kind: Kind, viewer: Viewer | null, id: unknown, verb = "read") {
  let key = Number.isInteger(id) ? (id as number) : /^\\d+$/.test(String(id)) ? Number(id) : undefined;
  if (key === undefined && typeof id === "string" && kind.named) {
    const fits = kind.named(viewer, id);
    const exact = fits.filter((r) => r.title.toLowerCase() === id.toLowerCase());
    const pick = exact.length === 1 ? exact : fits;
    if (pick.length > 1)
      throw new BadInput(\`"\${id}" fits several: \${pick.slice(0, 5).map((r) => \`\${r.title} (\${r.id})\`).join(", ")}. Give its whole \${titleWord(kind)} or its id.\`);
    key = pick[0]?.id;
  }
  const row = key === undefined ? null : await kind.data.get(viewer, key);
  if (!row) throw new NotFound(\`No \${kind.label} \${String(id)} that you may \${verb}; find it first.\`);
  return row;
}

/** The title's word in a sentence: a name of parts is the record's name. */
const titleWord = (kind: Kind) => (kind.title === "$name" ? "name" : kind.title);

/** A field's value in a row: a reference as its id and title, nothing else changed. */
function shown(kind: Kind, row: Record<string, unknown>, api: Record<string, unknown>, field: string): unknown {
  const title = kind.refs[field];
  const related = row[field] as Record<string, unknown> | null | undefined;
  // A name of parts, as the data functions set it on the rows they give (record-names.md).
  if (field === "$name") return row.$name ?? null;
  if (title && related && typeof related === "object")
    return related.deletedAt ? { id: related.id, inTrash: true } : { id: related.id, title: related[title] };
  if (!(field in api)) throw new BadInput(\`There is no field "\${field}". Fields: \${Object.keys(api).join(", ")}.\${field === "title" ? \` The title field is \${titleWord(kind)}.\` : ""}\`);
  return api[field];
}

/** "count", "sum total", "average total", "min …", "max …" as measure's own words. */
function measureOf(of: unknown): { how: "count" | "sum" | "average" | "smallest" | "largest"; field?: string } {
  const [word = "count", field] = String(of ?? "count").trim().split(/\\s+/);
  const how = ({ count: "count", sum: "sum", average: "average", min: "smallest", max: "largest" } as const)[word as "count"];
  if (!how) throw new BadInput('"of" is count, or sum, average, min or max with a number field, e.g. "sum total".');
  return { how, field };
}
${
  actions.length || rowsActions.length
    ? `
/** An action is a key's: a visitor is never offered one, and is refused here too. */
const keyed = (viewer: Viewer | null): Viewer => {
  if (!viewer) throw new AccessDenied(false);
  return viewer;
};
`
    : ""
}
/** A call's result, or its note when \`where\` names a value no record has. */
async function none<T>(call: () => Promise<T>): Promise<T | { none: string }> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof NoSuchValue) return { none: error.message };
    throw error;
  }
}
const noted = (result: unknown): result is { none: string } =>
  typeof result === "object" && result !== null && "none" in result;

/** Why a call found none: a text no record has, or a search nothing fits, with the nearest. */
async function whyNone(kind: Kind, viewer: Viewer | null, args: Record<string, unknown>): Promise<string | undefined> {
  const text = kind.data.whyNone(viewer, args.where);
  if (text) return text;
  // None of the viewer's own: say how many there are without "mine" (ask-checks.md §6).
  const where = args.where as Record<string, unknown> | undefined;
  if (where && (where.mine === true || where.mine === "true")) {
    const { mine: _mine, ...rest } = where;
    const all = await kind.data.measure(viewer, "count", { where: rest, search: typeof args.search === "string" ? args.search : undefined });
    if (all) return \`None of your own; \${all} in all.\`;
  }
  if (typeof args.search !== "string") return undefined;
  // Nothing found by a search: say where it looked, the nearest titles, and how a reference is matched instead.
  const refs = Object.keys(kind.refs);
  const near = nearest(args.search, kind.data.titles?.(viewer) ?? []);
  return \`Nothing has every word of "\${args.search}" in \${kind.searched.join(", ") || "the texts"}.\${near.length ? \` The nearest \${titleWord(kind)}s: \${near.join(", ")}.\` : ""}\${refs.length ? \` A \${refs[0]} is matched with where, e.g. {"\${refs[0]}": "…"}.\` : ""}\`;
}

/** The answer to a save, as the API gives it. */
async function answered(kind: Kind, viewer: Viewer | null, saved: object, given: unknown): Promise<Record<string, unknown>> {
  return savedAnswer((row) => kind.toApi(row), await kind.data.get(viewer, (saved as { id: number }).id), saved, given);
}

/** Calls one tool as the key's role, or as a visitor without a key. */
export async function callTool(viewer: Viewer | null, name: string, args: Record<string, unknown>): Promise<unknown> {
  switch (name) {
    case "find": {
      const kind = kindOf(args);${
        models.some(({ model }) => model.trash)
          ? `
      // The trash: what the caller may delete in it, with when it was deleted.
      if (args.trashed === true) {
        if (!kind.data.trash) throw new BadInput("This kind of record has no trash.");
        const trashed = await kind.data.trash(viewer);
        return {
          columns: ["id", kind.title, "deletedAt"],
          rows: trashed.map((row) => [row.id, (row as Record<string, unknown>)[kind.title] ?? null, row.deletedAt]),
          total: trashed.length,
        };
      }`
          : ""
      }
      const limit = Math.min(50, Math.max(1, Number(args.limit) || 10));
      const page = Math.max(1, Number(args.page) || 1);
      const asked = Array.isArray(args.fields) ? args.fields.map(String) : [];
      const columns = [...new Set(["id", kind.title, ...asked])];
      // A value no record has is none, with what there is (docs/design/ask-checks.md §2).
      const result = await none<{ items: unknown[]; total: number }>(() =>
        kind.data.find(viewer, {
          where: args.where,
          search: typeof args.search === "string" ? args.search : undefined,
          sort: typeof args.sort === "string" ? args.sort : undefined,
          limit,
          offset: (page - 1) * limit,
        }),
      );
      if (noted(result)) return { columns, rows: [], total: 0, note: result.none };
      const { items, total } = result;
      const rows = items.map((row) => {
        const api = kind.toApi(row as Record<string, any>) as Record<string, unknown>;
        return columns.map((field) => shown(kind, row as Record<string, unknown>, api, field));
      });
      if (total) return { columns, rows, total };
      const why = await whyNone(kind, viewer, args);
      return why ? { columns, rows, total, note: why } : { columns, rows, total };
    }
    case "measure": {
      const kind = kindOf(args);
      const { how, field } = measureOf(args.of);
      const options = { field, where: args.where, search: typeof args.search === "string" ? args.search : undefined };
      const key = how === "count" ? "total" : how;
      if (typeof args.by === "string") {
        const by = args.by;
        const rows = await none(() => kind.data.measureBy(viewer, how, by, options));
        if (noted(rows)) return { by, rows: [], note: rows.none };
        // A top shared by several is said, so one is not given as the winner.
        const top = rows[0]?.number;
        const tied = rows.filter((r) => r.number === top);
        return tied.length > 1 && top !== null && top !== undefined
          ? { by, rows, note: \`\${tied.map((r) => r.title ?? String(r.value)).join(", ")} share the top, with \${top} each.\` }
          : { by, rows };
      }
      const value = await none(() => kind.data.measure(viewer, how, options));
      if (noted(value)) return { [key]: how === "count" ? 0 : null, note: value.none };
      // The smallest or largest: which record holds it.
      if ((how === "smallest" || how === "largest") && value !== null)
        return { [how]: value, of: await kind.data.holder(viewer, how, options) };
      const why = !value ? await whyNone(kind, viewer, args) : undefined;
      return why ? { [key]: value, note: why } : { [key]: value };
    }
    case "read": {
      const kind = kindOf(args);
      const row = await found(kind, viewer, args.id);
      // With its lists, as its page shows them: an invoice with its lines (twenty of each at most).
      const lists: Record<string, unknown> = {};
      for (const [field, list] of Object.entries(kind.lists)) {
        const related = KINDS[list.kind];
        const shown = await related.data.find(viewer, { where: { [list.ref]: row.id }, limit: 20 }).catch(() => undefined);
        if (shown) lists[field] = { rows: shown.items.map((r) => related.toApi(r as Record<string, any>)), total: shown.total };
      }
      return { ...kind.toApi(row as Record<string, any>), ...lists };
    }
    case "add": {
      const kind = kindOf(args);${
        ir.models.some((m) => m.heldByPayment)
          ? `\n      // Paid to be made (payments.md §4.7): only on its own page, where it is paid.\n      if (${JSON.stringify(ir.models.filter((m) => m.heldByPayment).map((m) => m.name))}.includes(String(args.kind))) throw new BadInput(\`A \${kind.label} is paid for when it is made, so it is made on its own page.\`);`
          : ""
      }
      return answered(kind, viewer, await kind.data.create(viewer, kind.fromApi(args.values ?? {}) as never), args.values);
    }
    case "change": {
      const kind = kindOf(args);
      const row = await found(kind, viewer, args.id, "change");
      // Nothing that differs from the record is no change: the record as it is.
      const changes = kind.fromApi(args.values ?? {}, row as Record<string, unknown>) as Record<string, unknown>;
      if (!Object.keys(changes).length) return kind.toApi(row);
      return answered(kind, viewer, await kind.data.update(viewer, row.id, changes as never), args.values);
    }
    case "delete": {
      const kind = kindOf(args);
      const row = await found(kind, viewer, args.id, "delete");
      await kind.data.remove(viewer, row.id, args.together === true);
      return { deleted: row.id };
    }
${
  people
    ? `    case "people":
      // Only for a caller offered it (MCP refuses the rest before this too).
      if (!offerFor(viewer).tools.some((tool) => tool.name === "people")) throw new NotFound(\`There is no tool "people".\`);
      return { people: peopleNamed(String(args.name ?? "")) };
`
    : ""
}    case "describe":
      kindOf(args);
      return { description: offerFor(viewer).describe[args.kind as string] };
    case "run":
      switch (args.action) {
${[...runs, ...restores].join("\n")}
        default:
          throw new NotFound(\`There is no action "\${String(args.action)}".\`);
      }
    default:
      throw new NotFound(\`There is no tool "\${name}".\`);
  }
}
${
  app
    ? `
/** How each caller is answered: the rules, then the host's model; a visitor by the rules only. */
const ASKS: Record<string, string> = ${JSON.stringify(asks)};

${
  worded.size
    ? `/** A kind's words for the wording rules, read from its module: the fields the caller reads. */
function kindWords(ui: ModelUi, fields: string[], filters: AskFilter[], numbers: string[], by: string[], path?: string, opens?: boolean): AskKind {
  const field = (name: string) => ui.fields.find((f) => f.name === name || f.relation?.key === name);
  return {
    model: ui.model ?? "",
    label: ui.label,
    pluralLabel: ui.pluralLabel,
    fields: fields.map((name) => ({ name, label: field(name)?.label ?? name })),
    filters: filters.map((f) =>
      f.by === "value"
        ? { ...f, labels: Object.fromEntries((field(f.field)?.choices ?? []).map((c) => [c.value, c.label])) }
        : f,
    ),
    numbers,
    by,
    path,
    opens,
  };
}

`
    : ""
}/** Each caller's kinds of record in the words people use, for the wording rules (read when asked, in the language then). */
const WORDS: Record<string, () => AskKind[]> = {
${words}
};

/** Whether the viewer gets "Ask": a role the assistant block names, or a visitor when it says anyone. */
export function asks(viewer: Viewer | null): boolean {
  return Object.hasOwn(ASKS, viewer?.role ?? "visitor");
}

/** A question answered as the person asking (or a visitor), with what they may read and do. */
export async function ask(viewer: Viewer | null, question: string, turns: Turn[] = [], dictated = false): Promise<Answer> {
  const caller = viewer?.role ?? "visitor";
  if (!Object.hasOwn(ASKS, caller)) throw new AccessDenied(viewer !== null);
  const kinds = Object.hasOwn(WORDS, caller) ? (WORDS[caller]?.() ?? []) : [];
  // The questions to start with (a panel opened empty): the rules' own, from what this person may
  // read, so no model is called and no question counted.
  if (question === STARTERS) return { source: "none", steps: [], suggestions: starters(kinds), ms: 0 };
  // A person answered by the host's model spends its calls: they have a limit of their own.
  if (viewer && ASKS[caller] === "model") count(\`ask:\${viewer.id}\`, LIMITS.questions, w.questions, Date.now(), true);
  return answer(question, {
    offer: offerFor(viewer),
    kinds,
    call: (tool, args) => callTool(viewer, tool, args),
    turns,
    dictated,${ir.app.timezone ? `\n    timeZone: ${JSON.stringify(ir.app.timezone)},` : ""}
    model: viewer && ASKS[caller] === "model" ? hostModel(viewer.id) : undefined,
    // A visitor is never answered by a model; a person signed in is told in the kit's words.
    unread: viewer
      ? undefined
      : 'The app answers questions it can read by itself, like "how many … are there?" or "show the … that …".',
    voice: ${JSON.stringify(voice)},
    // The app's own name from its one place (words-once), and what it is for.
    app: { name: appUi.name${ir.app.description ? `, description: ${JSON.stringify(ir.app.description)}` : ""} },${content?.assistant?.about ? `\n    about: ${JSON.stringify(content.assistant.about)},` : ""}${confirms ? "\n    propose: viewer ? (tool, args) => propose(viewer, tool, args) : undefined," : ""}
  });
}
${
  confirms
    ? `
/** Each action Ask may propose: the kind it runs on, its rule, when it fits, its name in words. */
const RUNS: Record<string, { kind: string; access: Rule; fits: (row: never, viewer: { id: string } | null) => boolean; label: string; asks?: { parse: (input: unknown) => unknown }; shows?: Record<string, [string, string, string | null]> }> = {
${proposals.join("\n")}
};

/** Each custom action on rows Ask may propose: its rule, its input with the rows, its name in words. */
const ROWS_RUNS: Record<string, { access: Rule; input: { parse: (input: unknown) => unknown }; field: string; label: string; plural: string }> = {
${rowsActions
  .map((action) => {
    const a = actionNames(action);
    const words = action.name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
    const n = names(modelNamed(ir, action.rows.model), t);
    return `  ${JSON.stringify(action.name)}: { access: ${a.access}, input: ${a.input}, field: ${JSON.stringify(action.rows.field)}, label: ${JSON.stringify(words[0]?.toUpperCase() + words.slice(1))}, plural: ${JSON.stringify(n.pluralLabel.toLowerCase())} },`;
  })
  .join("\n")}
};

/**
 * Proposed changes kept for the person to confirm: the call as it was checked, for ten minutes
 * and once; a person keeps a handful at a time (the oldest go).
 */
const PENDING = new Map<string, { person: string; tool: string; args: Record<string, unknown>; at: number }>();
const KEPT_MS = 10 * 60_000;
const KEPT_EACH = 5;

/** A field's label in the person's words, for a card. */
function labelOf(viewer: Viewer, kind: string, field: string): string {
  return WORDS[viewer.role]?.().find((k) => k.model === kind)?.fields.find((f) => f.name === field)?.label ?? field;
}

/** A value as a card shows it: a referenced record by its title. */
function cardValue(value: unknown): Json {
  if (value && typeof value === "object" && "title" in value) return String((value as { title: unknown }).title);
  return (value ?? null) as Json;
}

/**
 * Checks a change the model proposed as the person would make it and keeps it for them to
 * confirm: the record resolved by id or title, their right to make it, the values the schema
 * takes; a refusal in the app's words otherwise. The card says what it would do.
 */
async function propose(viewer: Viewer, tool: string, args: Record<string, unknown>): Promise<{ id: string; card: Card }> {
  let kept = args;
  let card: Card;
  const onRows = tool === "run" && Object.hasOwn(ROWS_RUNS, String(args.action)) ? ROWS_RUNS[String(args.action)] : undefined;
  if (onRows) {
    // The rows by id and what else it asks for, checked now; the run checks each row's reading.
    if (!allows(onRows.access, viewer)) throw new AccessDenied(true);
    let parsed: Record<string, unknown>;
    try {
      parsed = onRows.input.parse({ ...((args.input ?? {}) as object), [onRows.field]: args.ids }) as Record<string, unknown>;
    } catch (error) {
      const issues = (error as { issues?: { path: unknown[]; message: string }[] }).issues ?? [];
      throw new BadInput(\`\${onRows.label} needs: \${issues.map((i) => \`\${i.path.join(".")} (\${i.message})\`).join(", ") || "other values"}.\`);
    }
    // The card says what the run will be given, as checked: which rows, and the rest.
    const { [onRows.field]: rows, ...rest } = parsed;
    const ids = rows as number[];
    card = {
      title: \`\${onRows.label}: \${ids.length} \${onRows.plural}\`,
      changes: [{ label: onRows.plural, to: ids.join(", ") }, ...Object.entries(rest).map(([k, v]) => ({ label: k, to: cardValue(v) }))],
    };
  } else if (tool === "run") {
    const run = Object.hasOwn(RUNS, String(args.action)) ? RUNS[String(args.action)] : undefined;
    if (!run) throw new NotFound(\`There is no action "\${String(args.action)}".\`);
    const kind = Object.hasOwn(KINDS, run.kind) ? KINDS[run.kind] : undefined;
    if (!kind) throw new NotFound(\`There is no kind "\${run.kind}".\`);
    // A combine names its records as ids: the first stands for them here, each is found at the run.
    const row = (args.id === undefined && Array.isArray(args.ids) ? await found(kind, viewer, args.ids[0]) : await found(kind, viewer, args.id, "change")) as Record<string, any>;
    if (!allows(run.access, viewer, ${ownerOfKind})) throw new AccessDenied(true);
    if (!run.fits(row as never, viewer)) throw new BadInput("This cannot be done now.");
    // What the action asks for, checked now (a missing or wrong value is said here, not at
    // Confirm) and kept as checked: the card shows every value, and Confirm runs exactly these.
    let input: Record<string, unknown> | undefined;
    if (run.asks) {
      try {
        input = run.asks.parse(args.input ?? {}) as Record<string, unknown>;
      } catch (error) {
        const issues = (error as { issues?: { path: unknown[]; message: string }[] }).issues ?? [];
        throw new BadInput(\`\${run.label} needs: \${issues.map((i) => \`\${i.path.join(".")} (\${i.message})\`).join(", ") || "other values"}.\`);
      }
    }
    // Only the checked values go on: an action that asks for nothing gets none.
    const { input: _given, ...rest } = args;
    kept = { ...rest, id: row.id, ...(input ? { input } : {}) };
    // Each asked value by its field's label; a record it refers to by its title, a person by name.
    const shownAsked = async (key: string, value: unknown) => {
      const [model, field, target] = run.shows?.[key] ?? [run.kind, key, null];
      let to = cardValue(value);
      if (value !== null && value !== undefined && value !== "")
        try {
          if (target === "person") {${askedPerson ? "\n            to = personName(String(value)) ?? to;\n          " : ""}} else if (target && Object.hasOwn(KINDS, target)) {
            const other = KINDS[target];
            const ref = (await found(other, viewer, value)) as Record<string, any>;
            to = String(ref[other.title] ?? ref.id);
          }
        } catch {
          // One the person may not read stays as given; running the action refuses it.
        }
      return { label: labelOf(viewer, model, field), to };
    };
    card = {
      title: \`\${run.label} \${kind.label} \${String(row[kind.title] ?? row.id)}\`,
      changes: await Promise.all(
        Object.entries(input ?? {})
          .filter(([, v]) => v !== undefined)
          .map(([k, v]) => shownAsked(k, v)),
      ),
    };
  } else {
    const kind = kindOf(args);
    const values = { ...((args.values ?? {}) as Record<string, unknown>) };
    const label = (field: string) => labelOf(viewer, String(args.kind), field);
    // A record referred to by id or title: found now among those the person may read, kept by
    // its id, and shown by its title.
    const titles: Record<string, string> = {};
    for (const [field, target] of Object.entries(kind.targets)) {
      const given = values[field];
      if (given === undefined || given === null || given === "") continue;
      const other = KINDS[target];
      const row = (await found(other, viewer, given)) as Record<string, any>;
      values[field] = row.id;
      titles[field] = String(row[other.title] ?? row.id);
    }
    const shownTo = (field: string, value: unknown) => (field in titles ? titles[field] : cardValue(value));
    args = { ...args, values };
    if (tool === "add") {
      if (!allows(kind.access.create, viewer)) throw new AccessDenied(true);
      // One made by paying for it is made on its own page, where it is paid: the add itself refuses
      // it (callTool), so Ask does not propose it (T821 #1).
      if (kind.paid)
        throw new BadInput(\`A \${kind.label} is paid for when it is made, so it is made on its own page.\`);
      kind.fromApi(values);
      kept = args;
      card = { title: \`Add a \${kind.label}\`, changes: Object.entries(values).map(([k, v]) => ({ label: label(k), to: shownTo(k, v) })) };
    } else if (tool === "change") {
      const row = (await found(kind, viewer, args.id, "change")) as Record<string, any>;
      if (!allows(kind.access.write, viewer, ${ownerOfKind})) throw new AccessDenied(true);
      kind.fromApi(values, row);
      const now = kind.toApi(row) as Record<string, unknown>;
      kept = { ...args, id: row.id };
      card = {
        title: \`Change \${kind.label} \${String(row[kind.title] ?? row.id)}\`,
        changes: Object.entries(values).map(([k, v]) => ({ label: label(k), from: cardValue(shown(kind, row, now, k)), to: shownTo(k, v) })),
      };
    } else throw new BadInput("Ask never deletes.");
  }
  const at = Date.now();
  for (const [id, p] of PENDING) if (at - p.at > KEPT_MS) PENDING.delete(id);
  const mine = [...PENDING].filter(([, p]) => p.person === viewer.id);
  for (const [id] of mine.slice(0, Math.max(0, mine.length - KEPT_EACH + 1))) PENDING.delete(id);
  const id = crypto.randomUUID();
  PENDING.set(id, { person: viewer.id, tool, args: kept, at });
  return { id, card };
}

/**
 * A proposed change, made once the person confirms it: theirs alone, once, within ten minutes,
 * as them through the same tool and its checks, counted like any change and logged as through Ask.
 */
export async function confirm(viewer: Viewer | null, id: string, headers: Headers): Promise<unknown> {
  if (!viewer || !Object.hasOwn(ASKS, viewer.role)) throw new AccessDenied(viewer !== null);
  const kept = PENDING.get(id);
  if (!kept || kept.person !== viewer.id || Date.now() - kept.at > KEPT_MS)
    throw new NotFound("That suggestion is no longer there; ask again.");
  PENDING.delete(id);
  writeAllowed(viewer, headers);
  offered(offerFor(viewer), kept.tool, kept.args);
  traceThrough("Ask");
  return callTool(viewer, kept.tool, kept.args);
}
`
    : ""
}`
    : ""
}`;
}

/** src/routes/mcp.ts: the endpoint assistants connect to. */
export function mcpRoute(ir: SpecIR): string {
  return `${HEADER}// The app's tools for AI assistants (docs/design/integrations.md §5b), at /mcp: connect an
// assistant here with a key made on the users page, as Authorization: Bearer <key>.
import { createFileRoute } from "@tanstack/react-router";
import { callTool, offerFor } from "#/generated/mcp.server";
import { handleMcp } from "#/kit/mcp.server";
import { problem } from "#/kit/api.server";

export const Route = createFileRoute("/mcp")({
  server: {
    handlers: {
      POST: ({ request }) => handleMcp(request, { name: ${JSON.stringify(ir.app.name)}, offerFor, call: callTool }),
      GET: () => problem(405, "This server answers POST requests only (no event stream)."),
    },
  },
});
`;
}
