// The rules of docs/design/from-website-looks.md §2.1 and §2.2, and §4's marks: from the look
// sheet's figures alone, with no model, so the same site gives the same theme and the same marks.
import { FONTS, hexToRgb, rgbToOklch } from "@smithable/core";
import type { LookSheet } from "./look-sheet.js";
import type { ColorSheet, PageLook, TypeSheet } from "./site-look.js";
import { matchSiteFont } from "./theme-from.js";

/** The site's brand colour and what named it, in the order they are trusted; none when all is grey. */
export function brandColor(
  colors: ColorSheet,
): { color: string; from: "themeColor" | "logo" | "button" | "saturated" } | undefined {
  for (const from of ["themeColor", "logo", "button", "saturated"] as const) {
    const color = colors[from];
    if (color) return { color, from };
  }
  return undefined;
}

const chroma = (color: string) => rgbToOklch(hexToRgb(color))[1];

/**
 * The theme's text colour: the kit sets headings and text in it, and derives the quieter one, so
 * the headings' own colour where it is not a brand's, else the paragraphs' most read one.
 */
export function textColor(colors: ColorSheet): string | undefined {
  const { heading, text } = colors;
  return (heading && chroma(heading) < 0.08 ? heading : text) ?? undefined;
}

/** The kit's section title and page title, in body sizes, at each named scale (Landing.tsx, themes.ts). */
const SCALES = { small: 0.875, regular: 1, large: 1.2, huge: 1.45 } as const;
const KIT = { h1: 3.75, h2: 2 } as const;
export type Scale = keyof typeof SCALES;

/** The named scale nearest to the site's titles against its body text; none when it has neither. */
export function nearestScale(type: TypeSheet): Scale | undefined {
  const body = type.body?.size;
  const ratios = (["h1", "h2"] as const).flatMap((role) => {
    const size = type[role]?.size;
    return body && size ? [Math.log(size / body / KIT[role])] : [];
  });
  if (!ratios.length) return undefined;
  const away = (scale: Scale) =>
    ratios.reduce((sum, ratio) => sum + Math.abs(ratio - Math.log(SCALES[scale])), 0);
  return (Object.keys(SCALES) as Scale[]).reduce((a, b) => (away(b) < away(a) ? b : a));
}

/** A hosted face for each generic family, for a font with no match of its own. */
const CLASS_FONT: Record<string, (typeof FONTS)[number]> = {
  serif: "Source Serif 4",
  "sans-serif": "Inter",
  monospace: "JetBrains Mono",
};

/** The hosted font for a site's: itself, its near match, else its class; none leaves the theme's. */
export function hostedFont(
  family: string | null | undefined,
  generic: string | null | undefined,
): string | undefined {
  const name = family?.replace(/ variable$/iu, "").toLowerCase();
  return (
    FONTS.find((font) => font.toLowerCase() === name) ??
    matchSiteFont(family) ??
    CLASS_FONT[generic ?? ""]
  );
}

export type Mark = "already passed" | "improved" | "regressed" | "still failing";
export interface Check {
  check: "contrast" | "titleSizes" | "bodySize" | "leading" | "darkMode";
  mark: Mark;
  /** The figure on the site and in the new app. */
  before: number;
  after: number;
}

const mark = (before: boolean, after: boolean): Mark =>
  before ? (after ? "already passed" : "regressed") : after ? "improved" : "still failing";

/** Each check's figure over the pages read, and whether it passes; nothing when it does not apply. */
const CHECKS: Record<
  Check["check"],
  { of: (looks: PageLook[]) => number | undefined; passes: (figure: number) => boolean }
> = {
  // Texts that do not stand out enough from what is behind them.
  contrast: {
    of: (looks) => {
      const read = looks.flatMap((look) => (look.colors?.contrast.checked ? [look.colors] : []));
      return read.length
        ? read.reduce((sum, { contrast }) => sum + contrast.failing, 0)
        : undefined;
    },
    passes: (failing) => failing === 0,
  },
  // The most sizes one level of heading comes in on a page.
  titleSizes: {
    of: (looks) => most(looks, ({ h1, h2, h3 }) => [h1, h2, h3].map((role) => role?.sizes.length)),
    passes: (sizes) => sizes <= 1,
  },
  bodySize: {
    of: (looks) => least(looks, ({ body }) => body?.size),
    passes: (size) => size >= 16,
  },
  leading: {
    of: (looks) => least(looks, ({ body }) => body?.leading),
    passes: (leading) => leading >= 1.3,
  },
  // Pages with a dark mode of their own.
  darkMode: {
    of: (looks) => (looks.length ? looks.filter((look) => look.dark).length : undefined),
    passes: (pages) => pages > 0,
  },
};

function most(looks: PageLook[], figures: (type: TypeSheet) => (number | undefined)[]) {
  const all = looks.flatMap((look) => figures(look.type)).filter((n) => n !== undefined);
  return all.length ? Math.max(...all) : undefined;
}
function least(looks: PageLook[], figure: (type: TypeSheet) => number | undefined) {
  const all = looks.map((look) => figure(look.type)).filter((n) => n !== undefined);
  return all.length ? Math.min(...all) : undefined;
}

/**
 * Every check of §2.1 and §2.2 that applies to both sides, marked from the two sheets. Only pages
 * read on both sides count, so a page the app has not is no figure of either.
 */
export function marks(sheet: LookSheet): Check[] {
  const pairs = sheet.map.flatMap(({ source, app }) => {
    const before = sheet.source.looks.find((look) => look.path === source);
    const after = app ? sheet.app.looks.find((look) => look.path === app) : undefined;
    return before && after ? [{ before, after }] : [];
  });
  return (Object.keys(CHECKS) as Check["check"][]).flatMap((check) => {
    const { of, passes } = CHECKS[check];
    const before = of(pairs.map((pair) => pair.before));
    const after = of(pairs.map((pair) => pair.after));
    if (before === undefined || after === undefined) return [];
    return [{ check, mark: mark(passes(before), passes(after)), before, after }];
  });
}
