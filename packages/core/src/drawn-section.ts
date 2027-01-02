// A records section with a drawing of the project's (drawing.ts): whether the drawing can draw it,
// by what the spec alone says. Each record shown is measured where the page is drawn.
import type { Diagnostic } from "./diagnostics.js";
import { type DrawingIR, type DrawnPart, drawingNamed, drawingPath, partsOf } from "./drawing.js";
import type { LandingSection, SpecIR } from "./ir.js";
import { landingCardFields } from "./record-card.js";
import type { SectionLook, UxIR } from "./ux.js";

/** What each part of a card is, as a person says it, and how a model or a section comes to have it. */
const PARTS: Record<DrawnPart, { said: string; from: string }> = {
  title: { said: "a title", from: "a field that names the record" },
  picture: { said: "a picture", from: "a picture field" },
  amount: { said: "a price", from: "a money field" },
  text: { said: "a text", from: "a text field" },
  badge: { said: "a badge", from: "a choice field the section shows more than one value of" },
  line: { said: "a second line", from: 'a "line" in the section\'s look' },
};

/** Why a drawing cannot draw a section, in words that end a sentence; nothing when it can. */
export function undrawable(
  ir: SpecIR,
  section: LandingSection,
  look: SectionLook | undefined,
  drawing: DrawingIR,
): string | undefined {
  if (section.kind !== "records" || (section.view ?? "cards") !== "cards")
    return "a drawing is for records shown as cards";
  const model = ir.models.find((m) => m.name === section.model);
  if (!model) return undefined;
  // The cards are the ordinary section's, as its other keys have them. Under a title they have no
  // badge that is the same on each; without one such a badge is not counted on either, so that
  // giving the section a title never takes its drawing away.
  const fields = landingCardFields(model, section.where, look, true);
  const has: Record<DrawnPart, unknown> = {
    title: true,
    picture: fields.picture,
    amount: fields.money,
    text: fields.summary,
    badge: fields.choice,
    line: fields.lineFields?.length,
  };
  const missing = drawing.needs.filter((part) => !has[part]).map((part) => PARTS[part]);
  return missing.length
    ? `each record needs ${missing.map((p) => p.said).join(" and ")}, and the section's cards have none: give ${section.model} ${missing.map((p) => p.from).join(" and ")}`
    : undefined;
}

/** What a drawing asks of each record shown, for the person who chooses it. */
export function drawingAsks(drawing: DrawingIR): string {
  const shown = new Set(partsOf(drawing.item));
  const words = Object.entries(drawing.limits)
    .filter(([part]) => shown.has(part as DrawnPart))
    .map(
      ([part, most]) => `${part === "amount" ? "an" : "a"} ${part} of at most ${most} characters`,
    );
  return [
    drawing.items > 1 ? `at least ${drawing.items} records` : "",
    drawing.needs.length ? `${drawing.needs.map((p) => PARTS[p].said).join(" and ")} on each` : "",
    words.length ? words.join(", ") : "",
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * The drawings the ux file names that are not there, or cannot draw their section. Warnings: the
 * section is then its ordinary self, and the app works.
 */
export function drawingFindings(
  ir: SpecIR,
  ux: UxIR | undefined,
  drawings: readonly DrawingIR[],
  file: string,
): Diagnostic[] {
  const found: Diagnostic[] = [];
  for (const page of ir.pages)
    for (const section of page.sections) {
      const look = section.own ? undefined : ux?.pages[page.id]?.looks?.[section.name];
      if (!look?.drawing) continue;
      const drawing = drawingNamed(look.drawing, drawings);
      const why = drawing
        ? undrawable(ir, section, look, drawing)
        : `there is no drawing that can be read in ${drawingPath(look.drawing)}`;
      if (why)
        found.push({
          severity: "warning",
          code: "drawing-place",
          message: `The ${section.name} section of ${page.id} is shown without its drawing "${look.drawing}": ${why}.`,
          hint: `smithable op setSectionLook ${page.id} ${section.name} drawing default takes the drawing off.`,
          file,
          line: 1,
          column: 1,
        });
    }
  return found;
}
