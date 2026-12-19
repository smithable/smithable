import { parseDocument } from "yaml";

// What the app's ux file says of its own for a page or a section (T4296, H590): the pages and
// sections that "have anything custom added", so Look can list them and mark each choice. What a
// page only inherits is not listed; an explicit `none` is, since it is a choice.

export interface Custom {
  /** The key as the ux file names it, e.g. "theme.font", "field", "header.look". */
  key: string;
  /** What it is set to, in the file's words ("none" included). */
  value: string;
}

export interface CustomPage {
  id: string;
  customs: Custom[];
  sections: { name: string; customs: Custom[] }[];
}

const text = (value: unknown) =>
  value !== null && typeof value === "object" ? JSON.stringify(value) : String(value);

/** The leaves of a value as dotted keys: { theme: { brand: { font: "Lora" } } } -> theme.brand.font. */
function leaves(prefix: string, value: unknown, into: Custom[]): void {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    for (const [key, inner] of Object.entries(value)) leaves(`${prefix}.${key}`, inner, into);
  } else into.push({ key: prefix, value: text(value) });
}

const customsOf = (entry: Record<string, unknown>, skip: string[] = []): Custom[] => {
  const found: Custom[] = [];
  for (const [key, value] of Object.entries(entry))
    if (!skip.includes(key) && value !== undefined && value !== null) leaves(key, value, found);
  return found;
};

/** The pages (in the file's order) and their sections that carry a choice of their own. */
export function customPages(uxText: string): CustomPage[] {
  const pages = parseDocument(uxText ?? "").getIn(["pages"], false);
  const read = (pages as { toJSON?: () => unknown } | undefined)?.toJSON?.();
  if (read === null || typeof read !== "object") return [];
  const result: CustomPage[] = [];
  for (const [id, entry] of Object.entries(read as Record<string, unknown>)) {
    if (entry === null || typeof entry !== "object") continue;
    const page = entry as Record<string, unknown>;
    const sections = Object.entries((page.sections ?? {}) as Record<string, unknown>)
      .filter(([, section]) => section !== null && typeof section === "object")
      .map(([name, section]) => ({ name, customs: customsOf(section as Record<string, unknown>) }))
      .filter((section) => section.customs.length > 0);
    const customs = customsOf(page, ["sections"]);
    if (customs.length > 0 || sections.length > 0) result.push({ id, customs, sections });
  }
  return result;
}

/** Whether a setting of the page theme is the page's own (so it can say so). */
export const isCustom = (customs: Custom[], key: string) =>
  customs.some((custom) => custom.key === key || custom.key.startsWith(`${key}.`));
