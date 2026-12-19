// The short choice a draft sees (first-look §9). Describe the result, never a business
// category. Hard exclusions come from the same fit check as the theme lab.
import type { FONTS } from "./theme.js";
import { themeNamed } from "./theme.js";
import { themeFit } from "./theme-fit.js";
import { THEME_AREAS, THEME_PRESETS, type ThemeArea, type ThemePreset } from "./ux/theme.js";

const characters: Record<ThemePreset, string> = {
  arcade: "Game posters. Avoid quiet reading",
  darkmatter: "Technical consoles. Avoid soft invitations",
  halftone: "Printed zines. Avoid formal paperwork",
  "starry-night": "Dreamy stories. Avoid busy controls",
  nature: "Gentle introductions. Avoid sharp industrial type",
  dusk: "Layered glass. Avoid plain paper",
  "hallmark-midnight": "Polished glass panels. Avoid rustic print",
  ultraviolet: "Electric announcements. Avoid muted reports",
  ribbon: "Clean graphic launches. Avoid vintage pages",
  studio: "Elegant portfolios. Avoid dense dashboards",
  vantage: "Clear product overviews. Avoid hand lettering",
  specimen: "Fashion spreads. Avoid compact headings",
  spore: "Playful organic titles. Avoid formal tables",
  sticker: "Oversized punchy labels. Avoid understated prose",
  broadside: "Condensed headlines. Avoid delicate invitations",
  solstice: "Glossy editorial covers. Avoid plain utilities",
  kiln: "Sculptural serif titles. Avoid compact forms",
  refract: "Translucent showcases. Avoid flat print",
  terrazzo: "Friendly geometric panels. Avoid austere reports",
  "sunset-horizon": "Warm energetic highlights. Avoid cool neutrals",
  "amber-minimal": "Sparse amber accents. Avoid multicolour displays",
  coral: "Bright friendly prompts. Avoid sober ledgers",
  "amethyst-haze": "Soft purple panels. Avoid stark monochrome",
  "cosmic-night": "Space-like contrasts. Avoid warm paper",
  caffeine: "Warm restrained screens. Avoid neon posters",
  ink: "Sharp graphic layouts. Avoid ornate prose",
  riso: "Printed colour blocks. Avoid glassy layers",
  vellum: "Expressive paper layouts. Avoid strict consoles",
  loom: "Serif storytelling. Avoid bold signage",
  terminal: "Code-like readouts. Avoid intimate stories",
  "neo-brutalism": "Blunt outlines. Avoid subtle decoration",
  sport: "Athletic headlines. Avoid long formal titles",
  squeeze: "Upbeat compact cards. Avoid literary pages",
  "midnight-bloom": "Atmospheric highlights. Avoid plain forms",
  rim: "Light-catching glass. Avoid solid paper",
  "elegant-luxury": "Polished displays. Avoid rough sketches",
  darkroom: "Cinematic titles. Avoid quiet instructions",
  tangerine: "Citrus accents. Avoid cool restraint",
  mono: "Fixed-width details. Avoid flowing prose",
  "mocha-mousse": "Soft earthy surfaces. Avoid bright signage",
  graphite: "Restrained grey panels. Avoid playful colour",
  notebook: "Informal notes. Avoid ceremonial type",
  "modern-minimal": "Clean outlines. Avoid elaborate decoration",
  manifesto: "Forceful statements. Avoid gentle openings",
  "solar-dusk": "Warm dramatic contrast. Avoid neutral forms",
  "sage-garden": "Quiet green accents. Avoid loud promotion",
  grid: "Ordered panels. Avoid freeform stories",
  furrow: "Grounded tactile cards. Avoid airy glass",
  modern: "Everyday controls. Avoid period styling",
  minimal: "Unobtrusive lists. Avoid expressive posters",
  playful: "Rounded friendly cards. Avoid formal reports",
  corporate: "Formal team pages. Avoid playful graphics",
  coastal: "Breezy friendly pages. Avoid heavy typography",
  navy: "Steady professional layouts. Avoid bright experiments",
  editorial: "Structured articles. Avoid playful controls",
  woodland: "Natural muted colours. Avoid electric highlights",
  contrast: "Strong separation. Avoid tonal subtlety",
  nordic: "Cool clear spacing. Avoid rich ornament",
  pastel: "Soft rounded surfaces. Avoid stark signage",
  midnight: "Deep-toned screens. Avoid sunny paper",
  craft: "Warm handmade feel. Avoid sleek machinery",
  restaurant: "Spacious serif menus. Avoid compact consoles",
  "street-food": "Bold narrow signs. Avoid delicate reading",
  cafe: "Casual welcoming cards. Avoid technical detail",
  "warm-service": "Personal introductions. Avoid severe grids",
  "quiet-workspace": "Focused daily tasks. Avoid splashy launches",
  "ink-and-brass": "Classic restrained detail. Avoid bright play",
  workbench: "Practical controls. Avoid ornamental covers",
  stillwater: "Warm paper and quiet serif introductions. Avoid loud posters",
  brass: "Refined serif headings. Avoid plain utilities",
  paperwork: "Orderly forms. Avoid dramatic display",
  monochrome: "Heavy black and white titles. Avoid soft colour",
  softbox: "Gentle product cards. Avoid hard outlines",
  helpdesk: "Clear task queues. Avoid editorial spreads",
};

/**
 * A look suggested for a kind of app: one of the presets above, and the body face over it where
 * the preset's own is not the one (the owner's theme.brand.font). Its headings stay the preset's.
 */
export interface AreaChoice {
  preset: ThemePreset;
  font?: (typeof FONTS)[number];
}

/**
 * Each area's two looks, the usual one first, then a distinctive one (look-plugins.md §10). The
 * faces are the body's; a face that reads poorly on a phone is not suggested where there is
 * another.
 */
const areas: Record<ThemeArea, readonly [AreaChoice, AreaChoice]> = {
  booking: [{ preset: "nordic" }, { preset: "coastal", font: "DM Sans" }],
  trades: [
    { preset: "nordic", font: "Instrument Sans" },
    { preset: "craft", font: "Instrument Sans" },
  ],
  food: [
    { preset: "restaurant", font: "DM Sans" },
    { preset: "spore", font: "DM Sans" },
  ],
  health: [{ preset: "coastal" }, { preset: "pastel" }],
  services: [
    { preset: "navy", font: "Instrument Sans" },
    { preset: "editorial", font: "Instrument Sans" },
  ],
  finance: [
    { preset: "navy", font: "Inter" },
    { preset: "woodland", font: "Instrument Sans" },
  ],
  shop: [{ preset: "woodland", font: "Inter" }, { preset: "contrast" }],
  education: [
    { preset: "navy", font: "Instrument Sans" },
    { preset: "coastal", font: "Instrument Sans" },
  ],
  events: [{ preset: "contrast" }, { preset: "midnight" }],
  community: [{ preset: "coastal" }, { preset: "woodland", font: "Nunito Sans" }],
  internal: [{ preset: "nordic" }, { preset: "navy", font: "Inter" }],
  developer: [
    { preset: "navy", font: "Inter" },
    { preset: "midnight", font: "Hanken Grotesk" },
  ],
  property: [
    { preset: "nordic", font: "DM Sans" },
    { preset: "woodland", font: "DM Sans" },
  ],
  travel: [{ preset: "coastal" }, { preset: "cafe" }],
  publishing: [
    { preset: "editorial", font: "Instrument Sans" },
    { preset: "contrast", font: "Source Serif 4" },
  ],
  nonprofit: [
    { preset: "woodland", font: "Instrument Sans" },
    { preset: "contrast", font: "Instrument Sans" },
  ],
  product: [
    { preset: "nordic", font: "Instrument Sans" },
    { preset: "editorial", font: "Instrument Sans" },
  ],
};

/**
 * An area's two looks in the order to offer them: the usual first, or as a seed turns them. The
 * one order for a new app from a starter and for Studio's picker, so the same area and seed give
 * the same first look in both.
 */
export function areaChoices(area: ThemeArea, seed?: number): readonly [AreaChoice, AreaChoice] {
  const [usual, distinctive] = areas[area];
  return seed !== undefined && Math.abs(Math.trunc(seed)) % 2 === 1
    ? [distinctive, usual]
    : [usual, distinctive];
}

/** In gallery order. Build on demand so importing core does not parse every theme. */
export function themeCharacters() {
  return THEME_PRESETS.map((preset) => {
    const theme = themeNamed(preset);
    if (!theme) throw new Error(`Missing built-in theme ${preset}`);
    const avoid = themeFit(theme)
      .filter((f) => f.verdict === "avoid")
      .map((f) => f.rule);
    // The kinds of app it is suggested for (the same data, read the other way).
    const suggested = THEME_AREAS.filter((area) => areas[area].some((c) => c.preset === preset));
    return { preset, character: characters[preset], avoid, areas: suggested };
  });
}
