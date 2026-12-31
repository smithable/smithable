// The rows a list returns: a page of them, an export's first records, or inside a data page the
// newest.

import type { ModelIR } from "@smithable/core";
import { userFields } from "../../ir-queries.js";
import { DATA_LIMIT, type names, type Within } from "../../shared.js";

/** A list's page in the address (?page=3): a positive whole number, else the first. */
export const PAGE = "count(s.page)";

/**
 * The statement that returns a list's rows: all of them, or inside a data page the newest
 * DATA_LIMIT, one more fetched to know whether there are others.
 */

/** The most records "Export CSV" takes from a list; a visitor of a public list, fewer. */
const EXPORT_ROWS = 10_000;
const VISITOR_EXPORT_ROWS = 500;

/** A list's page, or with \`all\` (an export) its first records. */
export const PAGED_ARGS = `data.all ? 1 : data.page, data.all ? (viewer ? ${EXPORT_ROWS} : ${VISITOR_EXPORT_ROWS}) : undefined`;

/** The same for a list with a reading view, whose own call needs no more of the page than one row. */
export const pagedArgs = (reads?: boolean) =>
  reads ? PAGED_ARGS.replace(/undefined$/, "data.around ? 1 : undefined") : PAGED_ARGS;

/** The page's order: the reading view's own call uses no row of the page, so nothing is sorted for it. */
export const pageOrder = (order = "undefined", reads?: boolean) =>
  reads && order !== "undefined" ? `data.around ? undefined : ${order}` : order;

/** What the reading view asks for: the records around one of this very list (reading-view.md §5). */
export const readingOf = (n: ReturnType<typeof names>, where: string, order: string) =>
  `reading: data.around ? await ${n.data}.around(viewer, data.at, ${where}, ${order}) : undefined`;

/** The record the view shows, kept in the address beside the list's own keys. */
export const READ_KEY = ", _read: count(s._read)";

/** The list's query, and in a list with a reading view what that view adds to it. */
export const queryOf = (reads?: boolean) =>
  reads
    ? "(data: unknown) => Object.assign(listQuery(data), { around: (data as Search | null)?.around === true, at: count((data as Search | null)?.at) })"
    : "listQuery";

/**
 * A list's page as people see it: someone without a name by their address, to an administrator. An
 * export (\`data.all\`) leaves the app, so it says only that they have no name yet.
 */
export const pageFor = (n: ReturnType<typeof names>, model: ModelIR, page: string): string =>
  userFields(model).length
    ? `${page}.then((found) => (data.all ? found : { ...found, rows: ${n.data}.addressed(viewer, found.rows) }))`
    : page;

export function listed(
  model: ModelIR,
  n: ReturnType<typeof names>,
  where: string,
  within?: Within,
  order?: string,
  reads?: boolean,
): string {
  if (!within)
    return `return { ...(${pageFor(n, model, `await ${n.data}.page(viewer, ${where}, ${pageOrder(order, reads)}, ${pagedArgs(reads)})`)}), canCreate: allows(${n.access}.create, viewer)${reads ? `, ${readingOf(n, where, order ?? "undefined")}` : ""} };`;
  return `const rows = await ${n.data}.list(viewer, ${where}, ${DATA_LIMIT + 1});
    return {
      rows: ${userFields(model).length ? `${n.data}.addressed(viewer, rows.slice(0, ${DATA_LIMIT}))` : `rows.slice(0, ${DATA_LIMIT})`},
      more: rows.length > ${DATA_LIMIT},
      canCreate: allows(${n.access}.create, viewer),
    };`;
}
