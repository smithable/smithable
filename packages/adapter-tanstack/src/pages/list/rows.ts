// The rows a list returns: a page of them, an export's first records, or inside a data page the
// newest.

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

export function listed(
  n: ReturnType<typeof names>,
  where: string,
  within?: Within,
  order?: string,
): string {
  if (!within)
    return `return { ...(await ${n.data}.page(viewer, ${where}, ${order ?? "undefined"}, ${PAGED_ARGS})), canCreate: allows(${n.access}.create, viewer) };`;
  return `const rows = await ${n.data}.list(viewer, ${where}, ${DATA_LIMIT + 1});
    return {
      rows: rows.slice(0, ${DATA_LIMIT}),
      more: rows.length > ${DATA_LIMIT},
      canCreate: allows(${n.access}.create, viewer),
    };`;
}
