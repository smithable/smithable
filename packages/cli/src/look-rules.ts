// The rules of docs/design/from-website-looks.md §2.1 and §2.2, and §4's marks: from the look
// sheet's figures alone, with no model, so the same site gives the same theme and the same marks.
import {
  applyOperations,
  FONTS,
  hexOf,
  hexToRgb,
  type ProjectFiles,
  parseTheme,
  resolveLook,
  rgbToOklch,
  SECTION_LOOKS,
  type SpecIR,
  type ThemeIR,
  validateUx,
} from "@smithable/core";
import { type LookSheet, pagesToRead } from "./look-sheet.js";
import { type ColorSheet, type PageLook, RESOURCE_CAP, type TypeSheet } from "./site-look.js";
import { type BlockKind, type BlockLook, pageKey, SECTION_BLOCKS } from "./site-structure.js";
import { matchSiteFont, themeFromLook } from "./theme-from.js";
import { sourceFontTheme } from "./website-layout.js";
import { PICTURE_CAP } from "./website-widths.js";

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
  const body = type.body?.middle;
  const ratios = (["h1", "h2"] as const).flatMap((role) => {
    const size = type[role]?.size;
    return body && size ? [Math.log(size / body / KIT[role])] : [];
  });
  if (!ratios.length) return undefined;
  const away = (scale: Scale) =>
    // Squared: with one heading below the kit's and one above, plain distances tie in between.
    ratios.reduce((sum, ratio) => sum + (ratio - Math.log(SCALES[scale])) ** 2, 0);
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

/**
 * The draft's theme with the site's colours (made readable where they are not, a dark mode derived
 * where it has none), its fonts and its nearest type scale. What no figure decides stays the
 * draft's: a grey site keeps its primary. Undefined when the draft has no look to change.
 */
export function siteTheme(
  home: PageLook,
  files: Record<string, string>,
  ir: SpecIR,
  themes: ThemeIR[] = [],
) {
  const { ux } = validateUx(
    { path: "smithable.ux.yml", text: files["smithable.ux.yml"] ?? "smithableUx: 0.1\n" },
    ir,
    themes,
  );
  if (!home.colors || !ux) return undefined;
  const draft = resolveLook(ux, themes).tokens;
  const brand = brandColor(home.colors);
  const { text } = themeFromLook(
    "the site",
    "website-type",
    {
      ...home.light,
      primary: brand?.color ?? hexOf(draft.light.primary),
      foreground: textColor(home.colors) ?? home.light.foreground,
    },
    home.dark && {
      ...home.dark,
      foreground: (home.darkColors && textColor(home.darkColors)) ?? home.dark.foreground,
    },
    "",
  );
  const { theme } = parseTheme({ path: "themes/website-type.yml", text });
  const { generic } = home.colors;
  const body = hostedFont(home.light.bodyFont, generic.body);
  const heading = hostedFont(home.light.headingFont, generic.heading);
  const scale = nearestScale(home.type);
  const measured = {
    ...(body ? { body } : {}),
    ...(heading ? { heading } : {}),
    ...(scale ? { scale } : {}),
    ...(theme ? { light: theme.light, dark: theme.dark } : {}),
  };
  return sourceFontTheme({}, files, ir, measured, themes);
}

/** The fewest spaces between sections that say how even they are. */
const SPACES = 3;
/** A step between two rhythms' space between sections (compact's is about 64 px, airy's 208). */
const SPACE_STEP = 72;

/** The sections' rhythm nearest the site's space between its own; none where too little says it. */
export function nearestRhythm(gaps: number[] | undefined): "compact" | "airy" | undefined {
  if (!gaps || gaps.length < SPACES) return undefined;
  const middle = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)] ?? 0;
  return middle <= 80 ? "compact" : middle >= 155 ? "airy" : undefined;
}

type Ground = `${BlockKind} ${"dark" | "light"} ${"picture" | "plain"} ${BlockLook["edge"]}`;
const DARK_BAND = { band: "inverse" };
const DARK_PICTURE = { layout: "photo", overlay: "dark" };
/**
 * A section's named look by what is measured of the site's block: its kind, dark or light, a
 * picture behind its text, and its cards' edge (§2.7). A key that is not here keeps the starter's
 * look; there is no nearest. A dark form is not: the red of its marks and errors is faint on the band.
 */
const LOOKS: Partial<Record<Ground, Record<string, string>>> = {
  "hero dark picture none": DARK_PICTURE,
  "cards dark plain none": DARK_BAND,
  "cards dark plain shadow": DARK_BAND,
  "cards dark plain border": DARK_BAND,
  "pictureProse dark plain none": DARK_BAND,
  "gallery dark plain none": DARK_BAND,
  "list dark plain none": DARK_BAND,
  "prose dark plain none": DARK_BAND,
};

/** The operations that give an app's sections the site's rhythm and named looks, home to home. */
export function sectionLooks(
  home: PageLook,
  ir: SpecIR,
): { page: string; section: string; key: string; value: string }[] {
  const landings = ir.pages.flatMap(({ id, route, pattern }) =>
    pattern.kind === "landing" ? [{ id, route, sections: pattern.sections }] : [],
  );
  const rhythm = nearestRhythm(home.gaps);
  const spaced = landings.flatMap(({ id, sections }) =>
    rhythm
      ? sections.flatMap(({ name, kind }) =>
          SECTION_LOOKS[kind]?.rhythm
            ? [{ page: id, section: name, key: "rhythm", value: rhythm }]
            : [],
        )
      : [],
  );
  // The app's home alone: another landing page is not the site's home.
  const start = landings.find(({ route }) => route === "/");
  // On a site that is dark all over, a dark block is no band: the theme has that ground.
  const ground = home.light.background;
  const darkSite = ground !== null && rgbToOklch(hexToRgb(ground))[0] < 0.5;
  const left = [...(home.blocks ?? [])];
  let banded = false;
  const looked = (start?.sections ?? []).flatMap(({ name, kind }) => {
    // The first of the site's blocks of its kind that no section before it took.
    const at = left.findIndex((block) => block.kind === SECTION_BLOCKS[kind]);
    const [block] = at < 0 ? [] : left.splice(at, 1);
    const named =
      block &&
      LOOKS[
        `${block.kind} ${block.dark ? "dark" : "light"} ${block.picture ? "picture" : "plain"} ${block.edge}`
      ];
    // A band fades from the page and back: one right after another leaves a page-wide gap.
    const look = named === DARK_BAND && (banded || darkSite) ? undefined : named;
    banded = look === DARK_BAND;
    return Object.entries(look ?? {}).map(([key, value]) => ({
      page: start?.id ?? "",
      section: name,
      key,
      value,
    }));
  });
  return [...spaced, ...looked];
}

/**
 * The ux file with the site's rhythm and named looks on the app's sections. One a section does not
 * take, or whose text would be hard to read in the app's colours, leaves that section as it was.
 */
export function siteSections(
  home: PageLook,
  files: ProjectFiles & { ux: string },
  ir: SpecIR,
): string {
  const { themes = [] } = files;
  const faults = (text: string) =>
    validateUx({ path: "smithable.ux.yml", text }, ir, themes).diagnostics.length;
  const steps = Map.groupBy(
    sectionLooks(home, ir),
    ({ page, section, key }) => `${page} ${section} ${key === "rhythm"}`,
  );
  let { ux } = files;
  for (const step of steps.values()) {
    const made = applyOperations(
      { ...files, ux },
      step.map((args) => ({ op: "setSectionLook", args })),
    );
    if (made.ok && made.files.ux && faults(made.files.ux) <= faults(ux)) ux = made.files.ux;
  }
  return ux;
}

export type Mark = "already passed" | "improved" | "regressed" | "still failing";
export interface Check {
  check:
    | "hero"
    | "contrast"
    | "titleSizes"
    | "bodySize"
    | "leading"
    | "darkMode"
    | "spacing"
    | "pictures"
    | "sideways"
    | "menu"
    | "targets"
    | "phoneText"
    | "pages";
  mark: Mark;
  /** The figure on the site and in the new app. */
  before: number;
  after: number;
}

const mark = (before: boolean, after: boolean): Mark =>
  before ? (after ? "already passed" : "regressed") : after ? "improved" : "still failing";

const sum = (all: number[]) => all.reduce((total, n) => total + n, 0);

/**
 * Each check: a page's figures, undefined where it has none; the one figure over all of them; and
 * whether that passes.
 */
const CHECKS: Record<
  Exclude<Check["check"], "pages">,
  {
    /** Read on the home page alone. */
    home?: true;
    of: (look: PageLook) => (number | undefined)[];
    over: (figures: number[]) => number;
    passes: (figure: number) => boolean;
  }
> = {
  // A first screen with a title and a button.
  hero: {
    home: true,
    of: ({ first }) => [first && Number(first.hero)],
    over: sum,
    passes: (pages) => pages > 0,
  },
  // Texts that do not stand out enough from what is behind them.
  contrast: {
    of: ({ colors }) => [colors?.contrast.checked ? colors.contrast.failing : undefined],
    over: sum,
    passes: (failing) => failing === 0,
  },
  // The most sizes one level of heading comes in on a page.
  titleSizes: {
    of: ({ type: { h1, h2, h3 } }) => [h1, h2, h3].map((role) => role?.sizes.length),
    over: (sizes) => Math.max(...sizes),
    passes: (sizes) => sizes <= 1,
  },
  bodySize: {
    of: ({ type }) => [type.body?.middle],
    over: (sizes) => Math.min(...sizes),
    passes: (size) => size >= 16,
  },
  leading: {
    of: ({ type }) => [type.body?.leading],
    over: (leadings) => Math.min(...leadings),
    passes: (leading) => leading >= 1.3,
  },
  // Pages with a dark mode of their own.
  darkMode: { of: ({ dark }) => [dark ? 1 : 0], over: sum, passes: (pages) => pages > 0 },
  // How much the empty space between sections differs, in pixels.
  spacing: {
    of: ({ gaps }) => [
      gaps && gaps.length >= SPACES ? Math.max(...gaps) - Math.min(...gaps) : undefined,
    ],
    over: (spreads) => Math.max(...spreads),
    passes: (spread) => spread <= SPACE_STEP,
  },
  // The bytes of the heaviest picture.
  pictures: {
    of: ({ heaviest }) => [heaviest],
    over: (sizes) => Math.max(...sizes),
    passes: (size) => size <= PICTURE_CAP,
  },
  // On a phone: the furthest a page scrolls sideways, pages whose menu runs over the edge, what is
  // too small to tap, and the smallest running text.
  sideways: {
    of: ({ phone }) => [phone?.sideways],
    over: (widths) => Math.max(...widths),
    passes: (width) => width === 0,
  },
  menu: {
    of: ({ phone }) => [phone && Number(phone.menuOver)],
    over: sum,
    passes: (pages) => pages === 0,
  },
  targets: {
    of: ({ phone }) => [phone?.targets],
    over: sum,
    passes: (small) => small === 0,
  },
  phoneText: {
    of: ({ phone }) => [phone?.text ?? undefined],
    over: (sizes) => Math.min(...sizes),
    passes: (size) => size >= 16,
  },
};

/** The site's home in the sheet. */
export const homeOf = (sheet: LookSheet): string | undefined =>
  pagesToRead(sheet.map, pageKey(sheet.source.url))[0]?.source;

/**
 * The site's pages with blocks of their own that the app has no page for; those a sample had
 * nothing to show for are left out, as the map says why.
 */
export const pagesWithout = (sheet: LookSheet): string[] =>
  sheet.map.flatMap(({ source, app, why }) =>
    !app &&
    !why &&
    sheet.source.structure.some((page) => page.path === source && page.blocks.length)
      ? [source]
      : [],
  );

/**
 * Every check of §2 and §4 that is measured, marked from the two sheets. A figure counts only where the site's
 * page and the app's both have it (a heading level too), so what one side lacks is never better or
 * worse; a check with no such figure is left out.
 */
export function marks(sheet: LookSheet): Check[] {
  const pairs = sheet.map.flatMap(({ source, app }) => {
    const before = sheet.source.looks.find((look) => look.path === source);
    const after = app ? sheet.app.looks.find((look) => look.path === app) : undefined;
    return before && after ? [{ source, before, after }] : [];
  });
  const start = homeOf(sheet);
  const looks = (Object.keys(CHECKS) as (keyof typeof CHECKS)[]).flatMap((check): Check[] => {
    const { home, of, over, passes } = CHECKS[check];
    const both = pairs.flatMap((pair) => {
      if (home && pair.source !== start) return [];
      const there = of(pair.after);
      return of(pair.before).flatMap((before, at) => {
        const after = there[at];
        return before === undefined || after === undefined ? [] : [{ before, after }];
      });
    });
    if (!both.length) return [];
    const before = over(both.map((figure) => figure.before));
    const after = over(both.map((figure) => figure.after));
    return [{ check, mark: mark(passes(before), passes(after)), before, after }];
  });
  if (!sheet.source.structure.some((page) => page.blocks.length)) return looks;
  // The site has all its pages, so this one is kept or lost, never improved.
  const missing = pagesWithout(sheet).length;
  return [...looks, { check: "pages", mark: mark(true, !missing), before: 0, after: missing }];
}

/** Bytes as whole kilobytes, rounded up: one just over the cap never reads as at it. A file is read no further than RESOURCE_CAP. */
export const kilobytes = (bytes: number) =>
  bytes > RESOURCE_CAP ? `over ${RESOURCE_CAP / 1024} KB` : `${Math.ceil(bytes / 1024)} KB`;

const SENTENCES: Record<Check["check"], (check: Check) => string> = {
  hero: ({ before, after }) =>
    `A title with a button on the first screen: ${before ? "the site has both" : "the site lacks one or both"}, ${after ? "the new app has both" : "the new app lacks one or both"}.`,
  contrast: ({ before, after }) =>
    `Texts that are hard to read against their background: ${before} on the site, ${after} in the new app.`,
  titleSizes: ({ before, after }) =>
    `Sizes one level of heading comes in: up to ${before} on the site, ${after} in the new app.`,
  bodySize: ({ before, after }) =>
    `Size of the running text, half of it this or smaller: ${before} pixels on the site, ${after} in the new app.`,
  leading: ({ before, after }) =>
    `Space between lines: ${before} times the text's size on the site, ${after} in the new app.`,
  darkMode: ({ after, before }) =>
    `Dark mode: ${before ? "the site has one" : "the site has none"}, ${after ? "the new app has one" : "the new app has none"}.`,
  pictures: ({ before, after }) =>
    `The heaviest picture: ${kilobytes(before)} on the site, ${kilobytes(after)} in the new app.`,
  spacing: ({ before, after }) =>
    `How much the space between sections differs: ${before} pixels on the site, ${after} in the new app.`,
  sideways: ({ before, after }) =>
    `How far a page scrolls sideways on a phone: ${before} pixels on the site, ${after} in the new app.`,
  menu: ({ before, after }) =>
    `Pages whose menu does not fit a phone: ${before} on the site, ${after} in the new app.`,
  targets: ({ before, after }) =>
    `Links, buttons and fields too small to tap on a phone: ${before} on the site, ${after} in the new app.`,
  phoneText: ({ before, after }) =>
    `Size of the running text on a phone, half of it this or smaller: ${before} pixels on the site, ${after} in the new app.`,
  pages: ({ after }) =>
    `The site's pages with content of their own that the new app has no page for: ${after}.`,
};

/** A check in a sentence, with its figures. */
export const sentence = (check: Check): string => SENTENCES[check.check](check);

/** Where the marks are kept: in the project's own data, not in Git, for Studio and the CLI to show. */
export const MARKS = "data/.smithable/from-website.json";

/** The marks as they are kept: figures and sentences, never an address or a word of the site. */
export function marksFile(sheet: LookSheet): string {
  const checks = marks(sheet).map((check) => ({ ...check, text: sentence(check) }));
  return `${JSON.stringify({ version: 1, checks }, null, 2)}\n`;
}
