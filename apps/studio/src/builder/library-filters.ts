/** Filter metadata shared by the public catalog and the owner's media list. */
export type LibraryFields = {
  name?: string;
  alt?: string;
  subject?: string;
  tags?: string[];
  role?: string;
  style?: string;
  width?: number;
  height?: number;
};

export type Orientation = "landscape" | "portrait" | "square";

export type LibraryFilters = {
  query: string;
  role: string;
  style: string;
  orientation: Orientation | "";
};

export const emptyLibraryFilters: LibraryFilters = {
  query: "",
  role: "",
  style: "",
  orientation: "",
};

const fold = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

export function orientationOf({ width, height }: LibraryFields): Orientation | undefined {
  if (
    width === undefined ||
    height === undefined ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  )
    return;
  return width > height ? "landscape" : width < height ? "portrait" : "square";
}

/** Filter the rows supplied by the active source. Missing metadata never matches a selected facet. */
export function filterLibrary<T extends LibraryFields>(
  rows: readonly T[],
  filters: LibraryFilters,
): T[] {
  const terms = fold(filters.query.trim()).split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    if (filters.role && row.role !== filters.role) return false;
    if (filters.style && row.style !== filters.style) return false;
    if (filters.orientation && orientationOf(row) !== filters.orientation) return false;
    if (!terms.length) return true;
    const text = fold([row.name, row.alt, row.subject, ...(row.tags ?? [])].join(" "));
    return terms.every((term) => text.includes(term));
  });
}

export function libraryFacets(rows: readonly LibraryFields[]) {
  const values = (field: "role" | "style") =>
    [...new Set(rows.flatMap((row) => (row[field] ? [row[field]] : [])))].sort();
  return {
    roles: values("role"),
    styles: values("style"),
    orientations: [...new Set(rows.flatMap((row) => orientationOf(row) ?? []))].sort(),
  };
}

/**
 * A partial result describes exactly how many files the filters have seen, and `where` which files
 * are counted: the suggestions and cut-outs listed beside them are not.
 */
export function libraryResultText(
  matches: number,
  loaded: number,
  partial: boolean,
  where = "",
): string {
  if (partial) return `Showing ${matches} of ${loaded} loaded${where}`;
  return matches === 0 ? `No matches${where}.` : `Showing ${matches} of ${loaded}${where}`;
}
