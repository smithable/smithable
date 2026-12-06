// Pure finite section metadata shared by UX validation, defaults, operations and controls.
export const RHYTHMS = ["standard", "compact", "airy"] as const;
export const READING_MEASURES = ["reading", "wide"] as const;
export const MEDIA_LOOKS = {
  fit: ["cover", "contain"],
  aspect: ["landscape", "portrait", "square"],
  focal: ["center", "top", "bottom", "left", "right"],
} as const;
const RHYTHM = { rhythm: RHYTHMS };
export const BANDS = ["none", "muted", "inverse", "primary"] as const;
export type Band = (typeof BANDS)[number];
/**
 * A field: two soft washes of the primary on the section's own surface, behind its text. One
 * recipe, no colours of its own: the light one on a plain or centered hero and a call to action,
 * the dark aurora on an inverse mediaText band.
 */
export const FIELDS = ["none", "aurora"] as const;

/**
 * The looks each section kind has: a key's allowed values, "text" for any (a pricing plan's
 * name), or "models" for a list of the spec's models (a hero's facts). The first value of a layout
 * is the kind's own look, used when none is given.
 */
export const SECTION_LOOKS: Partial<
  Record<
    string,
    Record<string, readonly (string | number | boolean)[] | "text" | "models" | "page">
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
    overlay: ["brand", "dark"],
    mark: ["title", "logo"],
    eyebrow: ["address", "hours"],
    facts: "models",
    stage: "page",
    // Unsaid, the layout's own height; auto, the content's; full, the window's under the header.
    height: ["auto", "full"],
    field: FIELDS,
  },
  features: { ...RHYTHM, columns: [3, 2, 4, 5, 6], band: BANDS },
  // Records' columns: the first (3) is for cards; a grid's own is 4 (RECORD_GRID_COLUMNS), a list has none.
  records: {
    ...RHYTHM,
    layout: ["cards", "list", "grid", "ledger", "week"],
    columns: [3, 2, 4, 5, 6],
    band: BANDS,
    by: "text",
    line: "text",
  },
  testimonials: { ...RHYTHM, layout: ["cards", "carousel", "one"], band: BANDS },
  pricing: { ...RHYTHM, highlight: "text", band: BANDS },
  // An FAQ's columns are its list's (every answer shown); the accordion is one column.
  faq: { ...RHYTHM, layout: ["accordion", "list"], columns: [1, 2], band: BANDS },
  gallery: { ...RHYTHM, ...MEDIA_LOOKS, columns: [3, 2, 4, 5, 6], band: BANDS },
  callToAction: { ...RHYTHM, band: BANDS, field: FIELDS },
  contact: { ...RHYTHM, band: BANDS },
  footer: { layout: ["standard", "contactBand"] },
  text: { ...RHYTHM, measure: READING_MEASURES, band: BANDS },
  calculator: { ...RHYTHM, band: BANDS },
};
