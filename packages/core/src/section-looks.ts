// Pure finite section metadata shared by UX validation, defaults, operations and controls.
import { CARDS_LOOKS, FIELD_LOOKS } from "./look-plugins.js";

export const RHYTHMS = ["standard", "compact", "airy"] as const;
export const READING_MEASURES = ["reading", "wide"] as const;
export const MEDIA_LOOKS = {
  fit: ["cover", "contain"],
  aspect: ["landscape", "portrait", "square"],
  focal: ["center", "top", "bottom", "left", "right"],
} as const;
const RHYTHM = { rhythm: RHYTHMS };
/** The hero layouts whose picture is cut to the hero's own shape, which a phone makes tall. */
export const HERO_ACROSS: readonly string[] = ["cover", "photo", "centered", "tiles"];
export const BANDS = ["none", "muted", "inverse", "primary"] as const;
export type Band = (typeof BANDS)[number];
/** Where a section's heading stands from a wide screen: over its content, or beside it at the start. */
const HEADING = ["above", "aside"] as const;
/** A field behind a section's text: none, or a field look of the registry (look-plugins.ts). */
const FIELDS = FIELD_LOOKS;
/** A section's cards: none (the theme's card, opaque), or a cards look of the registry. */
const CARDS = CARDS_LOOKS;

/**
 * The looks each section kind has: a key's allowed values, "text" for any (a pricing plan's
 * name), "unit" for text or false (a ledger's or dates' figure), "models" for a list of the spec's models
 * (a hero's facts), or "fields" for one or two of the section's model's fields (a card's line). The first value of a layout
 * is the kind's own look, used when none is given.
 */
export const SECTION_LOOKS: Partial<
  Record<
    string,
    Record<
      string,
      readonly (string | number | boolean)[] | "text" | "unit" | "models" | "page" | "fields"
    >
  >
> = {
  mediaText: {
    ...RHYTHM,
    ...MEDIA_LOOKS,
    measure: READING_MEASURES,
    layout: ["split", "stacked", "collage"],
    image: ["left", "right"],
    band: BANDS,
    field: FIELDS,
  },
  hero: {
    layout: ["split", "centered", "plain", "cover", "photo", "inset", "stage", "tiles"],
    image: ["right", "left"],
    // A split or inset hero's framed picture takes all three; one across the hero, its focal point.
    ...MEDIA_LOOKS,
    // A picture across the hero is cut to a tall shape on a phone: the point kept there.
    phoneFocal: MEDIA_LOOKS.focal,
    overlay: ["brand", "dark", "paper"],
    mark: ["title", "logo"],
    eyebrow: ["address", "hours"],
    facts: "models",
    stage: "page",
    // Unsaid, the layout's own height; auto, the content's; full, the window's under the header.
    height: ["auto", "full"],
    field: FIELDS,
    // A stage hero's preview stands on a card.
    cards: CARDS,
  },
  features: { ...RHYTHM, columns: [3, 2, 4, 5, 6], band: BANDS, cards: CARDS },
  // Records' columns: the first (3) is for cards; a grid's own is 4 (RECORD_GRID_COLUMNS), a list has none.
  records: {
    ...RHYTHM,
    layout: ["cards", "list", "grid", "ledger", "week", "dates"],
    columns: [3, 2, 4, 5, 6],
    band: BANDS,
    heading: HEADING,
    by: "text",
    figure: "unit",
    line: "fields",
    cards: CARDS,
  },
  testimonials: { ...RHYTHM, layout: ["cards", "carousel", "one"], band: BANDS, cards: CARDS },
  pricing: { ...RHYTHM, highlight: "text", band: BANDS, cards: CARDS },
  // An FAQ's columns are its list's (every answer shown); the accordion and the rows (each answer
  // beside its question) are one question wide.
  faq: {
    ...RHYTHM,
    layout: ["accordion", "list", "rows"],
    columns: [1, 2, 4],
    heading: HEADING,
    band: BANDS,
  },
  gallery: { ...RHYTHM, ...MEDIA_LOOKS, columns: [3, 2, 4, 5, 6], band: BANDS },
  // Its other half: nothing, its own picture, or its button with the site's contact details.
  callToAction: {
    ...RHYTHM,
    layout: ["standard", "picture", "contact"],
    band: BANDS,
    field: FIELDS,
  },
  contact: { ...RHYTHM, band: BANDS, cards: CARDS },
  footer: { layout: ["standard", "contactBand"] },
  text: { ...RHYTHM, measure: READING_MEASURES, heading: HEADING, band: BANDS },
  calculator: { ...RHYTHM, band: BANDS },
};

/**
 * Whether a section's picture lies behind its words, under a dark wash of its own: a text's,
 * features' and a call to action's, unless that is laid out with its picture beside them.
 */
export const pictureBehind = (kind: string, look?: { layout?: string }): boolean =>
  kind === "text" || kind === "features" || (kind === "callToAction" && look?.layout !== "picture");

/**
 * Whether a section draws cards as it is laid out, for its cards' look: a stage hero's preview,
 * records in their cards layout (unsaid, theirs) or as dates, testimonials but one large quote, a contact
 * section's form, and features and pricing.
 */
export function drawsCards(
  section: { kind: string; form?: string },
  look: { layout?: string },
): boolean {
  if (SECTION_LOOKS[section.kind]?.cards === undefined) return false;
  if (section.kind === "hero") return look.layout === "stage";
  if (section.kind === "records") return ["cards", "dates"].includes(look.layout ?? "cards");
  if (section.kind === "testimonials") return look.layout !== "one";
  if (section.kind === "contact") return !!section.form;
  return true;
}
