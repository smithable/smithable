import { expect, test } from "vitest";
import {
  emptyLibraryFilters,
  filterLibrary,
  libraryFacets,
  libraryResultText,
  orientationOf,
} from "./library-filters";

const fields = {
  alt: "Åland workshop",
  subject: "Joinery",
  tags: ["timber", "tools"],
  role: "hero",
  style: "natural",
  width: 1200,
  height: 800,
};

test("the same search and facets apply to rows supplied by either source", () => {
  const publicRow = { id: "catalog", ...fields };
  const privateRow = { id: "m_authorized", name: "workshop.webp", ...fields };
  const filters = {
    ...emptyLibraryFilters,
    query: "aland JOINERY timber",
    role: "hero",
    style: "natural",
    orientation: "landscape" as const,
  };
  expect(filterLibrary([publicRow], filters)).toEqual([publicRow]);
  expect(filterLibrary([privateRow], filters)).toEqual([privateRow]);
  expect(libraryFacets([publicRow])).toEqual(libraryFacets([privateRow]));
  expect(filterLibrary([privateRow], { ...filters, query: "another owner" })).toEqual([]);
});

test("entries with absent metadata still appear and can match their names", () => {
  const row = { id: "local", name: "Stone bench.webp" };
  expect(filterLibrary([row], emptyLibraryFilters)).toEqual([row]);
  expect(filterLibrary([row], { ...emptyLibraryFilters, query: "bench" })).toEqual([row]);
  expect(filterLibrary([row], { ...emptyLibraryFilters, style: "natural" })).toEqual([]);
  expect(libraryFacets([row, fields])).toEqual({
    roles: ["hero"],
    styles: ["natural"],
    orientations: ["landscape"],
  });
});

test("orientation comes from valid dimensions", () => {
  expect(orientationOf({ width: 400, height: 800 })).toBe("portrait");
  expect(orientationOf({ width: 400, height: 400 })).toBe("square");
  expect(orientationOf({ width: 0, height: 800 })).toBeUndefined();
  expect(orientationOf({ width: Infinity, height: 800 })).toBeUndefined();
  expect(orientationOf({})).toBeUndefined();
});

test("a filtered page reports its loaded rows while older files remain", () => {
  const first = [{ name: "counter.webp" }];
  const filters = { ...emptyLibraryFilters, query: "garden" };
  expect(libraryResultText(filterLibrary(first, filters).length, first.length, true)).toBe(
    "Showing 0 of 1 loaded",
  );
  const all = [...first, { name: "garden.webp" }];
  expect(libraryResultText(filterLibrary(all, filters).length, all.length, false)).toBe(
    "Showing 1 of 2",
  );
  expect(libraryResultText(0, all.length, false)).toBe("No matches.");
  // Beside cut-outs, which it does not count, the line says whose files it counts.
  const where = " in your library";
  expect(libraryResultText(1, 1, false, where)).toBe("Showing 1 of 1 in your library");
  expect(libraryResultText(0, 1, true, where)).toBe("Showing 0 of 1 loaded in your library");
  expect(libraryResultText(0, 1, false, where)).toBe("No matches in your library.");
});
