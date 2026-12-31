// A searchable list: its server function and route options, with the search text in the URL.

import {
  type AuthIR,
  type FieldIR,
  humanize,
  kebab,
  type ModelIR,
  type PageIR,
  pascal,
  plural,
  type SpecIR,
  USER_MODEL,
} from "@smithable/core";
import {
  dataKey,
  inert,
  isDated,
  literal,
  modelNamed,
  names,
  relatedTitle,
  said,
  type Texts,
  tableRef,
  type Within,
} from "../../shared.js";
import { type Favorites, filterCode } from "./filters.js";
import {
  listed,
  PAGE,
  pagedArgs,
  pageFor,
  pageOrder,
  queryOf,
  READ_KEY,
  readingOf,
} from "./rows.js";

/** A searchable list's server function and route options: the search text is in the URL. */
export function searchCode(
  page: PageIR,
  model: ModelIR,
  t: Texts,
  ir: SpecIR,
  within?: Within,
  favorites?: Favorites,
  ownOnly?: boolean,
  /** The list's order until someone sorts it, as an SQL expression (the ux file's sort). */
  order?: string,
  unread?: boolean,
  /** The filters shown first (the ux file); the rest fold. */
  shown?: string[],
  /** How a filter on a reference is picked (the ux file). */
  pick?: Record<string, "list" | "search">,
  /** How the filters show (the ux file). */
  look?: "chips",
  /** The field the ux file sorts by, whose order another field's period does not replace. */
  sortedBy?: string,
  auth?: AuthIR,
  /** The list has a reading view (docs/design/reading-view.md §3.2). */
  reads?: boolean,
) {
  const n = names(model, t);
  // Filters and sorting live beside the search, in the address too (not inside a data page).
  const filtering =
    !within &&
    (page.filters?.length ||
      page.sortable?.length ||
      favorites ||
      ownOnly ||
      unread ||
      model.window)
      ? filterCode(page, model, t, ir, favorites, ownOnly, unread, shown, pick, look, auth)
      : undefined;
  const fields = (page.search ?? []).map(
    (name) => model.fields.find((f) => f.name === name) as FieldIR,
  );
  const fn = `search${pascal(plural(model.name))}`;
  const labels = fields.map((f) => said(t, t.field(model, f).label ?? humanize(f.name)));
  // A reference is searched by the related record's name, e.g. an order by its customer.
  const own = fields.filter((f) => f.type.kind !== "relation");
  const terms = [
    ...(own.length
      ? [`contains([${own.map((f) => `${n.table}.${f.name}`).join(", ")}], data.q)`]
      : []),
    ...fields.flatMap((f) => {
      if (f.type.kind !== "relation") return [];
      const title = relatedTitle(ir, f.type.model);
      // Among the related records the viewer may read (a user's name is shown anyway).
      if (f.type.model !== USER_MODEL && title !== "id")
        return [
          `inArray(${n.table}.${dataKey(f)}, ${names(modelNamed(ir, f.type.model), t).data}.titled(viewer, data.q))`,
        ];
      const target = f.type.model === USER_MODEL ? "user" : tableRef(modelNamed(ir, f.type.model));
      return [`relatedContains(${n.table}.${dataKey(f)}, ${target}, [${target}.${title}], data.q)`];
    }),
  ];
  const byTitle = (f: FieldIR) =>
    f.type.kind === "relation" &&
    f.type.model !== USER_MODEL &&
    relatedTitle(ir, f.type.model) !== "id";
  // Related records found through their data module (titled), and the rest by their table.
  const titled = fields.filter(byTitle).map((f) => {
    const target = modelNamed(ir, (f.type as { model: string }).model);
    return { module: `#/generated/${kebab(target.name)}.server`, data: names(target, t).data };
  });
  const related = fields
    .filter((f) => f.type.kind === "relation" && !byTitle(f))
    .map((f) =>
      f.type.kind === "relation" && f.type.model === USER_MODEL ? "user" : "* as schema",
    );
  /** An expression: the app's words around the fields' labels. */
  const placeholder = `w.searchBy([${labels.join(", ")}])`;
  if (filtering) {
    const periods = filtering.dates.filter((name) => !sortedBy || name === sortedBy);
    const dates = (page.sortable ?? []).filter((name) => {
      const field = model.fields.find((f) => f.name === name);
      return field ? isDated(field) : name === "createdAt" || name === "updatedAt";
    });
    const ordered = filtering.columns.length > 0 || periods.length > 0;
    const orders = [
      ...(filtering.columns.length
        ? [
            `orderOf({ ${filtering.columns.join(", ")} }, data.sort, ${JSON.stringify(t.language ?? "en")}${dates.length ? `, ${literal(dates)}` : ""})`,
          ]
        : []),
      ...(periods.length
        ? [
            `orderOf({ ${periods.map((name) => `${name}: ${n.table}.${name}`).join(", ")} }, periodSort(${literal(periods)}, data.f), undefined, ${literal(periods)})`,
          ]
        : []),
    ];
    const searched = terms.length
      ? `data.q ? ${terms.length > 1 ? `or(${terms.join(", ")})` : terms[0]} : undefined`
      : "undefined";
    const view = favorites === "all";
    const by = ordered ? (order ? `order ?? ${order}` : "order") : (order ?? "undefined");
    const paged = pageFor(
      n,
      model,
      `await ${n.data}.page(viewer, where, ${pageOrder(by, reads)}, ${pagedArgs(reads)})`,
    );
    const keys = ["q", "sort", ...filtering.names];
    return {
      fn: `
/** The ${inert(n.pluralLabel.toLowerCase())} matching the search and the filters, among those the viewer may read. */
const ${fn} = createServerFn()
  .validator(${queryOf(reads)})
  .handler(async ({ data${filtering.defaults ? ": given" : ""} }) => {${
    filtering.defaults
      ? `
    // The page's default filters, where the address says nothing ("all" clears one).
    const data = { ...given, f: withDefaults(given.f ?? {}, ${literal(filtering.defaults)}) };`
      : ""
  }
    const viewer = await currentViewer();${
      favorites
        ? `
    const saved = ${n.data}.saved(viewer);`
        : ""
    }${filtering.prelude.map((line) => `\n    ${line}`).join("")}
    const where = and(
      ${[searched, ...filtering.conditions].join(",\n      ")},
    );${
      ordered
        ? `
    // ${filtering.columns.length ? `The order the viewer chose, among the fields the page offers; else ${periods.length ? "upcoming from the soonest and past from the latest; else " : ""}` : "Upcoming from the soonest, past from the latest; else "}${order ? "the page's own" : "the newest first"}.
    const order = ${orders.join(" ?? ")};`
        : ""
    }${unread ? `\n    const found = ${paged};` : ""}
    return {
      ...${unread ? "found" : `(${paged})`},
      canCreate: allows(${n.access}.create, viewer),
      options: { ${filtering.options.join(", ")} },${favorites ? "\n      saved," : ""}${unread ? `\n      threads: ${n.data}.threadCounts(viewer, found.rows.map((row) => row.id)),` : ""}${reads ? `\n      ${readingOf(n, "where", by)},` : ""}
    };
  });
${filtering.picks.join("")}`,
      options: `  validateSearch: (s: Search) => optional({ ${keys.map((k) => (k === "unread" ? 'unread: String(s.unread) === "1" ? "1" : undefined' : k.includes(".") ? `${JSON.stringify(k)}: text(s[${JSON.stringify(k)}])` : `${k}: text(s.${k})`)).join(", ")}${view ? ', view: oneOf(s.view, ["saved"] as const)' : ""}, page: ${PAGE}${reads ? READ_KEY : ""} }),
  loaderDeps: ({ search${reads ? ": { _read, ...search }" : ""} }) => search,
  loader: ({ deps: { q, sort, ${view ? "view, " : ""}page, ...f } }) => ${fn}({ data: { q, sort, ${view ? "view, " : ""}f, page } }),
  // While a search or filter loads, the page stays (and its controls keep their focus).
  pendingMs: Number.POSITIVE_INFINITY,
  gcTime: 0,
`,
      placeholder,
      filtering,
      periods,
      ordered,
      imports: {
        related: [...new Set(related)],
        titled: [...titled, ...filtering.modules],
        own: own.length > 0,
        relation: related.length > 0,
        or: terms.length > 1,
      },
    };
  }
  return {
    fn: `
/** The ${inert(n.pluralLabel.toLowerCase())} matching the search, among those the viewer may read. */
const ${fn} = createServerFn()
  .validator(${queryOf(reads)})
  .handler(async ({ data }) => {
    const viewer = await currentViewer();
    const where = data.q ? ${terms.length > 1 ? `or(${terms.join(", ")})` : terms[0]} : undefined;
    ${listed(model, n, "where", within, order, reads)}
  });
`,
    options: within
      ? `  validateSearch: (s: Search) => optional({ q: text(s.q) }),
  loaderDeps: ({ search }) => ({ q: search.q }),
  loader: ({ deps }) => ${fn}({ data: { q: deps.q } }),`
      : `  validateSearch: (s: Search) => optional({ q: text(s.q), page: ${PAGE}${reads ? READ_KEY : ""} }),
  loaderDeps: ({ search }) => ({ q: search.q, page: search.page }),
  loader: ({ deps }) => ${fn}({ data: { q: deps.q, page: deps.page } }),
  // While a search loads, the page stays (and the box keeps its focus and text), never the
  // placeholder; coming back loads afresh instead of showing rows from before a change.
  pendingMs: Number.POSITIVE_INFINITY,
  gcTime: 0,
`,
    placeholder,
    imports: {
      related: [...new Set(related)],
      titled,
      own: own.length > 0,
      relation: related.length > 0,
      or: terms.length > 1,
    },
  };
}
