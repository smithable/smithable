export const previewWidths = ["desktop", "tablet", "phone"] as const;
export type PreviewWidth = (typeof previewWidths)[number];
export type PreviewVisit = { page: string; width: PreviewWidth };
type PageVisit = { version: string; widths: PreviewWidth[] };
export type PreviewCoverage = Map<string, PageVisit>;

const storageKey = (project: string) => `smithable:preview-coverage:${project}`;

export function readCoverage(project: string): PreviewCoverage {
  try {
    const saved: [string, PageVisit][] = JSON.parse(
      sessionStorage.getItem(storageKey(project)) ?? "[]",
    );
    return new Map(
      saved.filter(
        ([page, visit]) =>
          typeof page === "string" &&
          typeof visit?.version === "string" &&
          Array.isArray(visit.widths) &&
          visit.widths.every((width) => previewWidths.includes(width)),
      ),
    );
  } catch {
    return new Map();
  }
}

export function keepCoverage(project: string, coverage: PreviewCoverage) {
  try {
    sessionStorage.setItem(storageKey(project), JSON.stringify([...coverage]));
  } catch {}
}

export function recordVisit(
  coverage: PreviewCoverage,
  { page, width }: PreviewVisit,
  version: string,
): PreviewCoverage {
  const widths = openedWidths(coverage, page, version);
  if (widths.includes(width)) return coverage;
  return new Map(coverage).set(page, { version, widths: [...widths, width] });
}

export function openedWidths(coverage: PreviewCoverage, page: string, version: string) {
  const visit = coverage.get(page);
  return visit?.version === version ? visit.widths : [];
}
export function currentCoverage(coverage: PreviewCoverage, versions: Map<string, string>) {
  const current = new Map(
    [...coverage].filter(([page, visit]) => versions.get(page) === visit.version),
  );
  return current.size === coverage.size ? coverage : current;
}
