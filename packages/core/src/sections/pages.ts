import { isMap, isScalar, isSeq, type ParsedNode } from "yaml";
import {
  type At,
  checkKeys,
  type Entry,
  mapEntries,
  type ParseContext,
  readBoolean,
  readNameList,
  readString,
} from "../context.js";
import {
  type FieldIR,
  type ModelIR,
  type PageIR,
  type PageSection,
  type PatternKind,
  type SpecIR,
  USER_MODEL,
} from "../ir.js";
import { article, capitalize, kebab, listed } from "../naming.js";
import { checkButtonSections, checkForms } from "../patterns/sections.js";
import { PAGE_PATTERNS, PATTERN_KINDS, patternInfo, readSections } from "../patterns.js";
import { called, missingIn, plainly, plainMissingIn } from "../plain.js";
import type { SpecSection } from "../section.js";
import { ASKED_SCHEMA, checkAsked, readAsked } from "./asked.js";
import { checkDocuments, documentSchema, type PendingFrom, readDocument } from "./document.js";
import {
  checkDefaultFilter,
  checkFilterFields,
  checkSortableFields,
  readDashboardPeriod,
} from "./list-keys.js";
import { NAME_PATTERN, nameRule } from "./names.js";
import { pageOperations } from "./page-operations.js";
import { readSemanticText, TEXT_KEYS } from "./text.js";
import { textSchema } from "./text-schema.js";

const ROUTE_PATTERN = /^\/(?:[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*)?$/;

/** Routes the generated app uses itself (see the deployment contract). */
// The app's own routes; /app-card is the app card for its administrators (app-card.md §4).
const RESERVED_ROUTES = [
  /^\/health$/,
  /^\/api(?:\/|$)/,
  /^\/sign-in$/,
  /^\/files(?:\/|$)/,
  /^\/app-card$/,
];

/**
 * The addresses an app has only with a part of the spec in use, each with what stands there. Others
 * hold them (a link in a mail, a payer on the way back, a service that calls), so ours stay and the
 * page moves. The one for assistants, /mcp, is the auth file's and checked there.
 */
function routesInUse(pages: PageIR[], parsed: Partial<SpecIR>): Map<string, string> {
  const pays = Boolean(parsed.payments?.length);
  return new Map([
    ...(pays
      ? ([
          ["/payments", "the list of payments"],
          ["/payments/fake", "trying out a payment"],
          ["/p", "the payment links in mails"],
        ] as const)
      : []),
    ...(pages.some((p) => p.document) ? ([["/d", "the documents sent by mail"]] as const) : []),
    ...(parsed.incoming ?? []).map(
      ({ name }) => [`/incoming/${name}`, `the incoming call "${name}"`] as const,
    ),
  ]);
}

/** The page kinds proper: `sections` is every page's, and a page of sections alone. */
const KINDS = PATTERN_KINDS.filter((k) => k !== "sections");

/** The section a page's kind brings, placed first unless its `sections` name it. */
function ownSections(pattern: PageIR["pattern"], model: string | undefined): PageSection[] {
  if (pattern.kind === "landing") return pattern.sections;
  if (pattern.kind === "sections") return [];
  if (pattern.kind === "dashboard") return [{ name: "dashboard", kind: "tiles", own: true }];
  const shown = model ?? ("model" in pattern ? pattern.model : undefined);
  return [
    { name: pattern.kind, kind: pattern.kind, own: true, ...(shown ? { model: shown } : {}) },
  ];
}

/** What a page kind's own section is called in a message. */
const OWN_LABELS: Partial<Record<PatternKind, string>> = {
  crud: "list",
  dashboard: "tiles",
  calendar: "calendar",
  calculator: "calculator",
  articles: "articles",
  order: "order form",
  users: "user list",
  data: "data view",
  review: "review list",
  settings: "form",
  onboarding: "steps",
  legal: "privacy text",
  custom: "component",
};

export const pagesSection: SpecSection<"pages"> = {
  key: "pages",
  required: false,
  operations: [
    ...pageOperations,
    ...PATTERN_KINDS.flatMap((k) => PAGE_PATTERNS[k].operations ?? []),
  ],
  follow(spec, effect, ir, written) {
    // Each page follows through its pattern: a search, a tile, an onboarding step.
    const notes: string[] = [];
    for (const page of written.pages) {
      // The page that has just been removed has nothing left to follow with.
      if (effect.kind === "remove-page" && page.id === effect.page) continue;
      const followed = patternInfo(page).follow(spec, effect, ir);
      if (followed && "refusal" in followed) return followed;
      if (followed) notes.push(followed.note);
    }
    return notes.length ? { note: notes.join("; ") } : undefined;
  },
  schema: {
    type: "object",
    description: `The application's pages. Each page has one kind (${listed(KINDS, "or")}), sections beside it, or sections alone.`,
    propertyNames: { pattern: NAME_PATTERN.source },
    additionalProperties: {
      type: "object",
      oneOf: [
        ...KINDS.map((k) => ({ required: [k] })),
        { required: ["sections"], not: { anyOf: KINDS.map((k) => ({ required: [k] })) } },
      ],
      additionalProperties: false,
      properties: {
        route: {
          type: "string",
          pattern: ROUTE_PATTERN.source,
          description: "Defaults to / plus the page name in kebab-case.",
        },
        ...Object.fromEntries(PATTERN_KINDS.map((k) => [k, PAGE_PATTERNS[k].schema])),
        input: ASKED_SCHEMA,
        actions: {
          type: "array",
          items: { type: "string" },
          description: "Actions offered on the page, as buttons.",
        },
        search: {
          type: "array",
          items: { type: "string" },
          description: "Fields the list can be searched by, e.g. [name, email].",
        },
        filters: {
          type: "array",
          items: { type: "string" },
          description:
            "Fields the list can be filtered by, on a crud page also one reference away (session.startsAt): choices and references as chips, numbers and dates as a range, yes/no as a toggle.",
        },
        defaultFilter: {
          type: "object",
          propertyNames: { pattern: "^[a-z][A-Za-z0-9]*(\\.[a-z][A-Za-z0-9]*)?$" },
          additionalProperties: { type: ["string", "boolean", "array"], items: { type: "string" } },
          description:
            'Filter values applied when the address says nothing, by filter, e.g. { startsAt: upcoming }: a date takes upcoming, past, today, thisWeek, thisMonth or a range; "all" in the address clears one.',
        },
        sortable: {
          type: "array",
          items: { type: "string" },
          description: "Fields the list can be sorted by, either way, from a Sort by control.",
        },
        mine: {
          type: "boolean",
          description:
            "The page lists only the viewer's own records (my items, my orders); it needs sign-in.",
        },
        period: {
          oneOf: [{ type: "string" }, { type: "object", additionalProperties: { type: "string" } }],
          description:
            "A dashboard's clock: a date field every tile's model has, or a field per model. The page then has period chips, and its counts, sums, lists and charts are scoped to the chosen period.",
        },
        favorites: {
          oneOf: [{ type: "boolean" }, { const: "only" }],
          description:
            "true: a heart on each record and a Saved view of the list; only: a list of the viewer's saved records.",
        },
        export: {
          const: false,
          description:
            "false: the list has no Export CSV button, for anyone; who may read the records does not change. Unsaid, a list shown as a table has one; one shown as cards never has.",
        },
        import: {
          type: "boolean",
          description:
            "true: the list offers Import from a file to everyone who may add one record; false: to nobody. Unsaid, to the roles that may add one and see everyone's records in the list.",
        },
        contact: {
          oneOf: [
            { type: "string" },
            {
              type: "object",
              minProperties: 1,
              additionalProperties: false,
              properties: {
                to: {
                  type: "string",
                  description:
                    "owner, or a user field of the model. Unsaid, with keep: the message is only kept, and an outgoing entry tells whom it says.",
                },
                keep: {
                  type: "string",
                  description: "A model a copy of each message is stored in.",
                },
              },
            },
          ],
          description:
            "A contact block on the record page that mails the record's owner (or the user a field names) or keeps the message: owner, a field, { to, keep } or { keep }.",
        },
        document: documentSchema,
        ...textSchema,
      },
    },
  },
  parse(ctx, node, parsed) {
    if (node === undefined) return [];
    const pages: PageIR[] = [];
    const routes = new Map<string, string>();
    const pendingFrom: PendingFrom[] = [];
    const keyNodes = new Map<string, ParsedNode>();
    for (const { key: id, keyNode, value } of mapEntries(ctx, node, `"pages"`) ?? []) {
      if (!NAME_PATTERN.test(id)) {
        ctx.error(keyNode, "invalid-name", nameRule("page", id));
        continue;
      }
      ctx.define("page", id);
      ctx.mark(`page:${id}`, keyNode);
      keyNodes.set(id, keyNode);
      const page = readPage(ctx, id, keyNode, value, parsed, pendingFrom);
      if (!page) continue;
      // The page's own route and any its pattern takes besides (a data page's model lists).
      for (const route of [page.route, ...patternInfo(page).routes(page.route)]) {
        const other = routes.get(route);
        if (other !== undefined && other !== id)
          ctx.error(
            keyNode,
            "duplicate-route",
            `Pages "${other}" and "${id}" both use the route ${route}.`,
          );
        routes.set(route, id);
      }
      pages.push(page);
    }
    const inUse = routesInUse(pages, parsed);
    for (const page of pages)
      for (const route of [page.route, ...patternInfo(page).routes(page.route)]) {
        const what = inUse.get(route);
        if (what)
          ctx.error(
            keyNodes.get(page.id) ?? node,
            "reserved-route",
            `Page "${page.id}" would use the route ${route}, which this app uses itself for ${what}.`,
            `Give it another "route".`,
          );
      }
    checkForms(ctx, pages, parsed.models ?? []);
    checkButtonSections(ctx, pages);
    for (const page of pages) checkAsked(ctx, page);
    checkDocuments(ctx, pages, pendingFrom, parsed, (page) => keyNodes.get(page) ?? node);
    // Files that wait for review with no page to approve them would wait for ever.
    const listed = new Set(
      pages.flatMap((p) => (p.pattern.kind === "review" ? p.pattern.models : [])),
    );
    for (const model of parsed.models ?? [])
      if (model.review && !listed.has(model.name))
        ctx.warning(
          node,
          "review-no-page",
          `${model.name}'s ${model.review.join(", ")} wait for review, but no review page lists ${model.name}, so nothing is ever approved.`,
          `Add one: smithable op addReviewPage (a page with "review: all").`,
        );
    // The latest changes are the Activity page's, which a team page gives (look-gap §4).
    if (!pages.some((p) => p.pattern.kind === "users"))
      for (const p of pages)
        for (const item of p.pattern.kind === "dashboard" ? p.pattern.items : [])
          if (item.kind === "activity")
            ctx.warning(
              node,
              "activity-no-page",
              `The "${item.name}" tile of the ${p.id} page shows nothing: the app has no Activity page (a team page gives it one).`,
              "Add one: smithable op addUsersPage.",
            );
    return pages;
  },
};

function readPage(
  ctx: ParseContext,
  id: string,
  keyNode: ParsedNode,
  node: ParsedNode | null,
  parsed: Partial<SpecIR>,
  pendingFrom: PendingFrom[],
): PageIR | undefined {
  const where = `page "${id}"`;
  const entries = mapEntries(ctx, node, where);
  if (!entries) return undefined;
  const known = checkKeys(ctx, entries, where, {
    allowed: [
      "route",
      ...PATTERN_KINDS,
      "input",
      "actions",
      "search",
      "filters",
      "defaultFilter",
      "sortable",
      "favorites",
      "export",
      "import",
      "period",
      "contact",
      "document",
      "mine",
      ...TEXT_KEYS,
    ],
    later: ["list", "calendar"],
    content: ["title", "label", "heading"],
    moved: {
      access: `who may open ${where} is said by the roles in smithable.auth.yml (roles.<role>.pages: [${id}], or all).`,
    },
  });
  let route = `/${kebab(id)}`;
  let pattern: PageIR["pattern"] | undefined;
  let sectionsNode: { value: ParsedNode | null; keyNode: ParsedNode } | undefined;
  let input: Entry | undefined;
  let actions: string[] | undefined;
  const actionNodes = new Map<string, At>();
  let search: { name: string; at: At }[] | undefined;
  let filters: { name: string; at: At }[] | undefined;
  let defaultFilter: { name: string; value: string; at: At }[] | undefined;
  let sortable: { name: string; at: At }[] | undefined;
  let favorites: PageIR["favorites"] | undefined;
  let noExport = false;
  let offersImport: boolean | undefined;
  let periodNode: ParsedNode | undefined;
  let mine = false;
  let contact: ContactRead | undefined;
  for (const entry of known) {
    const { key, value } = entry;
    if (key === "input") {
      // Read once the page's kind is known: only a page of your own has one.
      input = entry;
    } else if (key === "route") {
      const r = readString(ctx, value, `The route of ${where}`);
      if (r === undefined) continue;
      if (!ROUTE_PATTERN.test(r)) {
        ctx.error(
          value,
          "invalid-route",
          `Route "${r}" must start with "/" and use lowercase letters, digits, dashes and slashes.`,
        );
      } else if (RESERVED_ROUTES.some((reserved) => reserved.test(r))) {
        ctx.error(value, "reserved-route", `Route "${r}" is reserved for the application itself.`);
      } else {
        route = r;
      }
    } else if (key === "actions") {
      const listed = readNameList(ctx, value, `the actions of ${where}`);
      for (const { name, at } of listed) {
        if (actionNodes.has(name)) {
          ctx.error(
            at,
            "duplicate-action",
            `"${name}" is listed twice in the actions of ${where}.`,
          );
          continue;
        }
        ctx.reference("action", name, at);
        actionNodes.set(name, at);
      }
      actions = [...actionNodes.keys()];
    } else if (key === "search") {
      search = readNameList(ctx, value, `the search of ${where}`);
    } else if (key === "filters") {
      filters = readNameList(ctx, value, `the filters of ${where}`);
    } else if (key === "defaultFilter") {
      // Each value as the address carries it: a list of values becomes "a,b", a yes/no "true".
      defaultFilter = [];
      for (const entry of mapEntries(ctx, value, `the default filter of ${where}`) ?? []) {
        const v = entry.value;
        const text = isScalar(v)
          ? String(v.value ?? "")
              .split(",")
              .map((part) => part.trim())
              .join(",")
          : isSeq(v)
            ? v.items.map((i) => (isScalar(i) ? String(i.value ?? "") : "")).join(",")
            : undefined;
        if (text === undefined || text === "")
          ctx.error(
            v,
            "invalid-default-filter",
            `The default filter of ${where} gives "${entry.key}" a value: a word, a range or a list of values.`,
          );
        else defaultFilter.push({ name: entry.key, value: text, at: v });
      }
    } else if (key === "sortable") {
      sortable = readNameList(ctx, value, `the sortable fields of ${where}`);
    } else if (key === "import") {
      offersImport = readBoolean(ctx, value, `"import" in ${where}`);
      if (value) ctx.mark(`import:${id}`, value);
    } else if (key === "mine") {
      const v = readBoolean(ctx, value, `"mine" in ${where}`);
      if (v) mine = true;
    } else if (key === "favorites") {
      const v = isScalar(value) ? value.value : undefined;
      if (v === true) favorites = "all";
      else if (v === "only") favorites = "only";
      else if (v !== false)
        ctx.error(
          value,
          "invalid-value",
          `"favorites" in ${where} must be true (a heart and a Saved view) or only (the viewer's saved records).`,
        );
    } else if (key === "period") {
      periodNode = value ?? undefined;
    } else if (key === "export") {
      if (isScalar(value) && value.value === false) noExport = true;
      else
        ctx.error(
          value,
          "invalid-value",
          `"export" in ${where} can only be false: a list shown as a table offers Export CSV unless it says so.`,
        );
    } else if (key === "contact") {
      if (isScalar(value) && typeof value.value === "string") {
        contact = { to: value.value, toAt: value };
      } else if (isMap(value)) {
        const cw = `"contact" in ${where}`;
        const options = checkKeys(ctx, mapEntries(ctx, value, cw) ?? [], cw, {
          allowed: ["to", "keep"],
        });
        const to = options.find((o) => o.key === "to");
        const keep = options.find((o) => o.key === "keep");
        const toValue = to ? readString(ctx, to.value, `"to" in ${where}`) : undefined;
        const keepValue = keep ? readString(ctx, keep.value, `"keep" in ${where}`) : undefined;
        if (!to && !keep)
          ctx.error(
            value,
            "missing-key",
            `${cw} needs "to" (owner, or a user field of the model) or "keep" (a model the message is kept in).`,
          );
        else if (to ? toValue !== undefined : keepValue !== undefined)
          contact = {
            ...(toValue !== undefined ? { to: toValue } : {}),
            toAt: (to ?? keep)?.value ?? value,
            ...(keepValue !== undefined ? { keep: keepValue, keepAt: keep?.value } : {}),
          };
      } else {
        ctx.error(
          value,
          "invalid-value",
          `"contact" in ${where} is owner, a user field of the model, { to, keep } or { keep }.`,
        );
      }
    } else if (key === "sections") {
      // Read once the page's kind is known: its own kind's name places its own section.
      sectionsNode = { value, keyNode: known.find((e) => e.key === key)?.keyNode ?? keyNode };
    } else if (key in PAGE_PATTERNS) {
      pattern = PAGE_PATTERNS[key as PatternKind].parse(ctx, value, where, parsed);
    }
  }
  const patterns = known.filter((e) => (KINDS as readonly string[]).includes(e.key));
  if (patterns.length > 1) {
    ctx.error(
      patterns[1]?.keyNode ?? keyNode,
      "invalid-key",
      `${capitalize(where)} can use only one pattern: ${KINDS.join(", ")}.`,
    );
    return undefined;
  }
  // A page of parts and no kind: its sections alone (docs/design/page-sections.md §2).
  if (!pattern && sectionsNode && patterns.length === 0) pattern = { kind: "sections" };
  if (!pattern) {
    if (patterns.length === 0) {
      const examples = KINDS.map((k) => `"${PAGE_PATTERNS[k].example}"`);
      ctx.error(
        keyNode,
        "missing-pattern",
        `${capitalize(where)} needs a kind: ${listed(examples, "or")}; or "sections" alone.`,
      );
    }
    return undefined;
  }
  const model = patternInfo({ id, route, pattern, sections: [] }).manages();
  // The page's sections: its kind's own first, unless the sections name the kind to place it.
  let sections = ownSections(pattern, model);
  if (sectionsNode && pattern.kind === "landing") {
    ctx.error(
      sectionsNode.keyNode,
      "invalid-key",
      `A landing page's sections are under "landing"; add them there (${where}).`,
    );
  } else if (sectionsNode) {
    const own =
      pattern.kind === "sections"
        ? {}
        : { kind: pattern.kind, label: OWN_LABELS[pattern.kind] ?? pattern.kind };
    const added = readSections(ctx, sectionsNode.value, where, parsed, own);
    const placed = own ? added.findIndex((s) => s.own) : -1;
    sections =
      placed >= 0
        ? [...added.slice(0, placed), ...sections, ...added.slice(placed + 1)]
        : [...sections, ...added];
    // A tile's or a step's name is a text key under the page too, so a section cannot share it.
    const taken = Object.keys(patternInfo({ id, route, pattern, sections: [] }).parts());
    for (const section of added.filter((s) => !s.own && taken.includes(s.name)))
      ctx.error(
        sectionsNode.keyNode,
        "duplicate-name",
        `${capitalize(where)} already has a part named "${section.name}" (a ${pattern.kind === "dashboard" ? "tile" : "step"}); give the section another name.`,
      );
    // Beside a kind's own page a part loads nothing of its own (page-sections.md §2).
    if (pattern.kind !== "sections")
      for (const section of added.filter((s) => s.kind === "chart"))
        ctx.error(
          sectionsNode.keyNode,
          "invalid-value",
          `"${section.name}" of ${where} is a chart: charts go on a page of sections or a landing page; beside a ${pattern.kind} page, add the chart to a dashboard.`,
        );
    if (pattern.kind === "sections" && sections.length === 0)
      ctx.error(
        sectionsNode.keyNode,
        "missing-key",
        `${capitalize(where)} has no sections; a page of sections needs at least one, like "story: { text: }" or "team: { records: Instructor }".`,
      );
  }
  // A calendar page takes filters too, of its own model (A 215): the rest is a crud page's.
  const calendarModel = pattern.kind === "calendar" ? pattern.model : undefined;
  if (!model)
    for (const e of known.filter((e) =>
      [
        "actions",
        "search",
        ...(calendarModel ? [] : ["filters"]),
        "defaultFilter",
        "sortable",
        "favorites",
        "export",
        "import",
        "contact",
        "document",
        "mine",
      ].includes(e.key),
    ))
      ctx.error(e.keyNode, "invalid-key", `"${e.key}" belongs to a crud page.`);
  // A standard action changes a record of its model, so it is offered on that model's page.
  for (const action of parsed.actions ?? []) {
    const at = actionNodes.get(action.name);
    if (model && actionNodes.has(action.name) && !action.custom && action.on !== model)
      ctx.error(
        at,
        "invalid-action",
        `The action "${action.name}" changes ${article(action.on)}, so it belongs on a crud page of ${action.on}, not on ${where}.`,
      );
  }
  if (!known.some((e) => e.key === "route") && RESERVED_ROUTES.some((r) => r.test(route))) {
    ctx.error(
      keyNode,
      "reserved-route",
      `Page "${id}" would use the route ${route}, which is reserved for the application itself.`,
      `Give it another name, or a "route".`,
    );
  }
  const filterModel = model ?? calendarModel;
  let checkedFilters =
    filterModel && filters?.length
      ? checkFilterFields(ctx, filters, filterModel, parsed, where, Boolean(model))
      : undefined;
  // On a calendar the range of days is its date filter: no number or date ranges, no owner.
  if (calendarModel && checkedFilters) {
    const target = parsed.models?.find((m) => m.name === calendarModel);
    checkedFilters = checkedFilters.filter((name) => {
      const field = target?.fields.find((f) => f.name === name);
      // The automatic fields: who owns it is a person (a "Mine" toggle); when it was made or
      // changed is a date.
      const ranged = field
        ? field.type.kind === "scalar" && field.type.name !== "bool"
        : name !== "owner";
      if (!ranged) return true;
      ctx.error(
        filters?.find((f) => f.name === name)?.at,
        "invalid-filter",
        `"${name}" cannot be a filter on a calendar: its days are the range; a calendar filters by choices, references, people and yes/no fields.`,
      );
      return false;
    });
  }
  if (input && pattern.kind !== "custom")
    ctx.error(
      input.keyNode,
      "invalid-key",
      `"input" belongs to a page of your own ("custom"); ${where} is a ${pattern.kind} page.`,
    );
  const asked = input && pattern.kind === "custom" ? readAsked(ctx, input.value, where) : [];
  return {
    id,
    route,
    ...(asked.length ? { input: asked } : {}),
    pattern,
    sections,
    ...(model && actions?.length ? { actions } : {}),
    ...(model && search?.length ? { search: checkSearch(ctx, search, model, parsed, where) } : {}),
    ...(() => {
      if (!periodNode) return {};
      if (pattern?.kind !== "dashboard") {
        ctx.error(periodNode, "invalid-key", `"period" belongs to a dashboard.`);
        return {};
      }
      const period = readDashboardPeriod(ctx, periodNode, pattern.items, parsed, where);
      return period ? { period } : {};
    })(),
    ...(checkedFilters ? { filters: checkedFilters } : {}),
    ...(model && defaultFilter?.length
      ? (() => {
          const checked = checkDefaultFilter(
            ctx,
            defaultFilter,
            checkedFilters ?? [],
            model,
            parsed,
            where,
          );
          return Object.keys(checked).length ? { defaultFilter: checked } : {};
        })()
      : {}),
    ...(model && sortable?.length
      ? { sortable: checkSortableFields(ctx, sortable, model, parsed, where) }
      : {}),
    ...(model && favorites ? { favorites } : {}),
    ...(model && noExport ? { export: false as const } : {}),
    ...(model && offersImport !== undefined ? { import: offersImport } : {}),
    ...(model && mine ? { mine: true as const } : {}),
    ...(model && contact ? checkContact(ctx, contact, model, parsed, where) : {}),
    ...(() => {
      const entry = known.find((e) => e.key === "document");
      if (!entry || !model) return {};
      if (pattern?.kind !== "crud") {
        ctx.error(entry.keyNode, "invalid-key", `"document" belongs to a crud page.`);
        return {};
      }
      const document = readDocument(
        ctx,
        entry.value,
        entry.keyNode,
        id,
        model,
        parsed,
        pendingFrom,
      );
      return document ? { document } : {};
    })(),
    ...readSemanticText(ctx, known),
  };
}

/** Text you can type into a search box: strings, text, emails, phone numbers, web addresses, choices; and references, by the related record's name. */
const SEARCHABLE = ["string", "text", "markdown", "email", "phone", "url"];

/** Whether a field's own value can be searched (references are searched by their record's name). */
const searchable = (field: FieldIR) =>
  !field.formula &&
  (field.type.kind === "choice" ||
    (field.type.kind === "scalar" && SEARCHABLE.includes(field.type.name)));

/** A model's fields a list can be searched by without naming them: its own text and choices. */
export function searchableFields(model: ModelIR): string[] {
  return model.fields.filter(searchable).map((f) => f.name);
}

function checkSearch(
  ctx: ParseContext,
  fields: { name: string; at: At }[],
  model: string,
  parsed: Partial<SpecIR>,
  where: string,
): string[] {
  const target = parsed.models?.find((m) => m.name === model);
  if (!target) return fields.map((f) => f.name); // reported as an unknown model
  for (const { name, at } of fields) {
    const field = target.fields.find((f) => f.name === name);
    if (!field) {
      ctx.error(
        at,
        "unknown-field",
        `${model} has no field named "${name}" to search ${where} by.`,
        ...missingIn(
          model,
          "field",
          name,
          target.fields.map((f) => f.name),
        ),
      );
    } else if (field.type.kind === "relation") {
      // A reference is searched by the related record's name: it needs a text field.
      const related = parsed.models?.find(
        (m) => field.type.kind === "relation" && m.name === field.type.model,
      );
      const named =
        field.type.model === "User" ||
        related?.fields.some((f) => f.type.kind === "scalar" && f.type.name === "string");
      if (field.type.many || !named)
        ctx.error(
          at,
          "invalid-search",
          field.type.many
            ? `"${name}" is a list of records; search the other page instead.`
            : `"${name}" cannot be searched: ${field.type.model} has no text field to search by.`,
        );
    } else if (!searchable(field)) {
      ctx.error(
        at,
        "invalid-search",
        `"${name}" cannot be searched: only stored text, email, phone, web address and choice fields, and references to records with a name, can.`,
      );
    }
  }
  return fields.map((f) => f.name);
}

/** What a contact block's mail is made of: the sender's name and address, and the text. */
const SENT = ["name", "email", "message"];

interface ContactRead {
  to?: string;
  keep?: string;
  toAt: At;
  keepAt?: At;
}

/** A page's contact block: who it mails (the owner, or a user field of the model) and where a copy may be kept. */
function checkContact(
  ctx: ParseContext,
  contact: ContactRead,
  model: string,
  parsed: Partial<SpecIR>,
  where: string,
): { contact?: PageIR["contact"] } {
  const target = parsed.models?.find((m) => m.name === model);
  if (!target) return {}; // reported as an unknown model
  if (contact.to !== undefined && contact.to !== "owner") {
    const field = target.fields.find((f) => f.name === contact.to);
    const toUser =
      field?.type.kind === "relation" && !field.type.many && field.type.model === USER_MODEL;
    if (!toUser) {
      ctx.error(
        contact.toAt,
        "invalid-contact",
        field
          ? `"${contact.to}" is not a user field of ${model}: a contact block mails the owner, or the user a field like "seller: User" names.`
          : `${model} has no field "${contact.to}": a contact block mails the owner, or the user a field like "seller: User" names.`,
        undefined,
        plainly(
          field
            ? `${called(field.name)} names no person to write to. Choose the owner, or a field that links to a user.`
            : plainMissingIn(
                model,
                "field",
                contact.to,
                target.fields.map((f) => f.name),
              ),
        ),
      );
      return {};
    }
  }
  if (contact.keep !== undefined) {
    // Recorded whether or not it is there: a rename of the model follows it.
    ctx.reference("model", contact.keep, contact.keepAt ?? contact.toAt);
    const kept = parsed.models?.find((m) => m.name === contact.keep);
    if (!kept) return {};
    const all = kept.fields.filter((f) => f.type.kind === "relation" && !f.type.many && !f.formula);
    // One reference to the page's own model is filled by the server from the record the block is
    // on (docs/design/marketplace.md §2.4); any other the sender would have to choose.
    const link = all.filter((f) => f.type.kind === "relation" && f.type.model === model);
    const links = link.length === 1 ? all.filter((f) => f !== link[0]) : all;
    if (links.length) {
      ctx.error(
        contact.keepAt ?? contact.toAt,
        "invalid-value",
        `A kept message's model cannot link to other records (${contact.keep} has ${links.map((f) => f.name).join(", ")}): the sender fills it in alone.`,
        `Use a model of its own for messages, e.g. Message with name, email and message; it may have one reference to ${model}, which is filled from the record.`,
      );
      return {};
    }
    // Fields of its own make the block ask the kept model's form; the mail still needs these. With
    // nobody mailed the kept record is all there is: what it has no field for would be lost.
    const own = kept.fields.some(
      (f) =>
        !f.formula &&
        !f.byApp &&
        f !== link[0] &&
        f.name !== kept.ownedBy &&
        !(f.type.kind === "relation" && f.type.many) &&
        !SENT.includes(f.name),
    );
    const missing = SENT.filter((name) => !kept.fields.some((f) => f.name === name));
    if ((own || contact.to === undefined) && missing.length) {
      ctx.error(
        contact.keepAt ?? contact.toAt,
        "invalid-value",
        contact.to === undefined
          ? `The block mails nobody, so ${contact.keep} is all that keeps the message, and it has no ${missing.join(", ")}: what the sender writes there would be lost.`
          : `${contact.keep} asks more than a message, so the block asks its own form, which also needs ${missing.join(", ")} (the mail's sender and text).`,
        `Add ${missing.map((m) => `"${m}"`).join(", ")} to ${contact.keep}.`,
      );
      return {};
    }
    // The server writes the sender's name, email and message into these as text: plain text
    // fields the sender may fill, never computed or the app's own.
    const unfit = kept.fields.filter(
      (f) =>
        SENT.includes(f.name) &&
        (f.formula ||
          f.byApp ||
          f.type.kind !== "scalar" ||
          !["string", "text", "email"].includes(f.type.name)),
    );
    if (unfit.length) {
      ctx.error(
        contact.keepAt ?? contact.toAt,
        "invalid-value",
        `${contact.keep}'s ${unfit.map((f) => f.name).join(", ")} cannot hold what the sender writes: the kept copy stores the sender's name, email and message as text.`,
        `Make them plain fields of type string, text or email.`,
      );
      return {};
    }
    return {
      contact: {
        ...(contact.to !== undefined ? { to: contact.to } : {}),
        keep: contact.keep,
        ...(link.length === 1 && link[0] ? { link: link[0].name } : {}),
      },
    };
  }
  return { contact: { to: contact.to } };
}
