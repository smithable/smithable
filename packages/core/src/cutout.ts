// A licensed cut-out in a split hero (picture-providers.md §4): where one may stand.
// Pure: the content file and the ux file say it, the host never infers it from a client's flag.
import type { ContentIR } from "./content.js";
import type { Diagnostic } from "./diagnostics.js";
import type { SpecIR } from "./ir.js";
import type { UxIR } from "./ux.js";

/** A hero's layout leaves room for a cut-out only when it is the split one (the kind's own, unsaid). */
export const cutoutLayout = (layout: unknown): boolean =>
  layout === undefined || layout === "split";

/**
 * Each cut-out the content file holds that is not where one may be: a hero's own picture, in a
 * split layout, with no film. Editing the YAML grants nothing and turns no cut-out into a background.
 */
export function cutoutFindings(
  ir: SpecIR,
  content: ContentIR | undefined,
  ux: UxIR | undefined,
  contentFile: string,
): Diagnostic[] {
  const found: Diagnostic[] = [];
  for (const [page, { sections = {} } = {}] of Object.entries(content?.pages ?? {}))
    for (const [name, section] of Object.entries(sections)) {
      if (!section.image?.library?.cutout) continue;
      const kind = ir.pages.find((p) => p.id === page)?.sections.find((s) => s.name === name)?.kind;
      const layout = ux?.pages[page]?.looks?.[name]?.layout;
      const problem =
        kind !== "hero"
          ? `a cut-out is a hero's picture; ${name} is ${kind ? `a ${kind} section` : "no section of the page"}.`
          : !cutoutLayout(layout)
            ? `a cut-out fills a split hero's foreground; the hero's layout is ${layout}.`
            : section.image.film
              ? "a cut-out has no film over it."
              : undefined;
      if (problem)
        found.push({
          severity: "error",
          code: "cutout-place",
          message: `The picture of ${page} ${name}: ${problem}`,
          hint: `Replace or remove the picture first: smithable op setSectionPicture ${page} ${name}`,
          file: contentFile,
          line: 1,
          column: 1,
        });
    }
  return found;
}
