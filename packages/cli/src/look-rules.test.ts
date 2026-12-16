import {
  contrast,
  hexOf,
  parseTheme,
  resolveLook,
  validateSpec,
  validateUx,
} from "@smithable/core";
import { expect, test } from "vitest";
import {
  brandColor,
  hostedFont,
  marks,
  marksFile,
  nearestRhythm,
  nearestScale,
  sectionLooks,
  siteSections,
  siteTheme,
  textColor,
} from "./look-rules.js";
import type { LookSheet } from "./look-sheet.js";
import type { ColorSheet, PageLook } from "./site-look.js";
import type { BlockLook } from "./site-structure.js";

const colors = (some: Partial<ColorSheet> = {}): ColorSheet => ({
  themeColor: null,
  logo: null,
  button: null,
  saturated: null,
  heading: null,
  text: null,
  generic: { body: null, heading: null },
  contrast: { checked: 10, failing: 0, lowest: 5 },
  ...some,
});
const role = (size: number, sizes = [size], leading = 1.5) => ({
  size,
  middle: size,
  leading,
  weight: 400,
  sizes,
});

test("the brand colour by what is trusted first, and none on a grey site", () => {
  const all = { themeColor: "#006961", logo: "#aa2200", button: "#0044cc", saturated: "#cc0066" };
  expect(brandColor(colors(all))).toEqual({ color: "#006961", from: "themeColor" });
  expect(brandColor(colors({ ...all, themeColor: null }))?.from).toBe("logo");
  expect(brandColor(colors({ button: "#0044cc", saturated: "#cc0066" }))?.from).toBe("button");
  expect(brandColor(colors({ saturated: "#cc0066" }))?.from).toBe("saturated");
  expect(brandColor(colors())).toBeUndefined();
});

test("the text colour is the headings', unless they are in the brand's", () => {
  expect(textColor(colors({ heading: "#172033", text: "#536077" }))).toBe("#172033");
  expect(textColor(colors({ heading: "#cc0000", text: "#333333" }))).toBe("#333333");
  expect(textColor(colors({ text: "#333333" }))).toBe("#333333");
  expect(textColor(colors())).toBeUndefined();
});

test("the nearest named scale to the site's titles", () => {
  expect(nearestScale({ body: role(16), h1: role(60), h2: role(32) })).toBe("regular");
  expect(nearestScale({ body: role(16), h1: role(88), h2: role(46) })).toBe("huge");
  expect(nearestScale({ body: role(18), h2: role(30) })).toBe("small");
  // One heading below the kit's and one above: between them, not the first that ties.
  expect(nearestScale({ body: role(15), h1: role(44), h2: role(44) })).toBe("regular");
  expect(nearestScale({ body: role(16) })).toBeUndefined();
  expect(nearestScale({ h1: role(60) })).toBeUndefined();
});

test("a site's font: itself, its near match, its class, else the theme's", () => {
  expect(hostedFont("Zilla Slab", "serif")).toBe("Zilla Slab");
  expect(hostedFont("Newsreader Variable", "serif")).toBe("Newsreader");
  expect(hostedFont("Poppins", "sans-serif")).toBe("Nunito Sans");
  expect(hostedFont("Made Up Antiqua", "serif")).toBe("Source Serif 4");
  expect(hostedFont("Made Up", null)).toBeUndefined();
});

test("each check marked from the two sides, over the pages read on both", () => {
  const look = (path: string, some: Partial<PageLook>): PageLook => ({
    path,
    light: {} as PageLook["light"],
    type: {},
    ...some,
  });
  const failing = (n: number) => colors({ contrast: { checked: 20, failing: n, lowest: 3 } });
  const sheet = {
    map: [
      { source: "/", app: "/" },
      { source: "/old", app: null },
    ],
    source: {
      url: "https://site.example/",
      structure: [],
      looks: [
        look("/", {
          colors: failing(14),
          type: { body: role(16, [16], 1.2), h2: role(30, [24, 30]) },
          dark: {} as PageLook["light"],
        }),
        // No page of the app's: none of its figures count.
        look("/old", { colors: failing(99), type: { body: role(9) } }),
      ],
    },
    app: {
      looks: [
        look("/", { colors: failing(0), type: { body: role(16, [16], 1.25), h2: role(32) } }),
      ],
    },
  } as unknown as LookSheet;
  expect(marks(sheet)).toEqual([
    { check: "contrast", mark: "improved", before: 14, after: 0 },
    { check: "titleSizes", mark: "improved", before: 2, after: 1 },
    { check: "bodySize", mark: "already passed", before: 16, after: 16 },
    { check: "leading", mark: "still failing", before: 1.2, after: 1.25 },
    { check: "darkMode", mark: "regressed", before: 1, after: 0 },
  ]);
  expect(marks({ ...sheet, app: { ...sheet.app, looks: [] } })).toEqual([]);
});

const files = {
  "smithable.ux.yml": "smithableUx: 0.1\n",
  "smithable.yml": `smithable: 0.1
app: { name: Made up }
models:
  Message:
    fields: { text: text }
pages:
  home: { route: /, landing: { hero: {} } }
  messages: { crud: Message }
`,
  "smithable.auth.yml": "smithableAuth: 0.1\nsignIn: none\ndefaultAccess: shared\n",
};
const home = (some: Partial<ColorSheet>): PageLook => ({
  path: "/",
  light: {
    background: "#ffffff",
    foreground: "#999999",
    primary: "#0044cc",
    link: null,
    card: null,
    border: null,
    shadowShare: 0,
    radius: 8,
    bodyFont: "Made Up Sans",
    headingFont: "Made Up Antiqua",
  },
  type: { body: role(16), h1: role(88), h2: role(46) },
  colors: colors({ generic: { body: "sans-serif", heading: "serif" }, ...some }),
});

test("the site's theme: its brand colour, fonts of its classes, its scale, a derived dark mode", () => {
  const ir = validateSpec({ path: "smithable.yml", text: files["smithable.yml"] }).ir;
  if (!ir) throw new Error("the spec did not validate");
  const made = (some: Partial<ColorSheet>) => {
    const result = siteTheme(home(some), files, ir);
    if (!result?.ok) throw new Error(JSON.stringify(result));
    const { theme } = parseTheme({
      path: "themes/website-type.yml",
      text: result.added[0]?.text ?? "",
    });
    if (!theme) throw new Error("the theme did not parse");
    return theme;
  };
  const theme = made({ themeColor: "#006961", heading: "#172033", text: "#777777" });
  expect(hexOf(theme.light.primary)).toBe("#006961");
  expect(hexOf(theme.light.foreground)).toBe("#172033");
  expect(theme.font).toBe("Inter");
  expect(theme.style.headingFont).toBe("Source Serif 4");
  expect(theme.style.headings.scale).toBe("huge");
  expect(contrast(hexOf(theme.dark.foreground), hexOf(theme.dark.background))).toBeGreaterThan(4.5);
  // A pale brand colour is moved until it stands out; its hue stays.
  const pale = made({ logo: "#ffe680", heading: "#222222" });
  expect(contrast(hexOf(pale.light.primary), hexOf(pale.light.background))).toBeGreaterThanOrEqual(
    3,
  );
  // The dark mode's text is its headings' too.
  const night = siteTheme(
    {
      ...home({ button: "#006961", heading: "#172033" }),
      dark: { ...home({}).light, background: "#0e1922", foreground: "#aabec8", primary: "#85e1cf" },
      darkColors: colors({ heading: "#f0f4f8", text: "#aabec8" }),
    },
    files,
    ir,
  );
  if (!night?.ok) throw new Error(JSON.stringify(night));
  const dark = parseTheme({ path: "themes/website-type.yml", text: night.added[0]?.text ?? "" });
  expect(hexOf(dark.theme?.dark.foreground ?? "#000000")).toBe("#f0f4f8");
  // It is the whole app's, over a colour the draft set itself, also where no landing page is at "/".
  const shop = {
    ...files,
    "smithable.yml": files["smithable.yml"].replace("route: /,", "route: /welcome,"),
    "smithable.ux.yml":
      'smithableUx: 0.1\ntheme: { preset: minimal, brand: { primary: "#aa0000" } }\npages: { home: { theme: { brand: { primary: "#00aa00" } } } }\n',
  };
  const shopIr = validateSpec({ path: "smithable.yml", text: shop["smithable.yml"] }).ir;
  if (!shopIr) throw new Error("the spec did not validate");
  const all = siteTheme(home({ themeColor: "#006961" }), shop, shopIr);
  if (!all?.ok) throw new Error(JSON.stringify(all));
  const own = parseTheme({ path: "themes/website-type.yml", text: all.added[0]?.text ?? "" }).theme;
  if (!own) throw new Error("the theme did not parse");
  const { ux } = validateUx({ path: "smithable.ux.yml", text: all.files.ux ?? "" }, shopIr, [own]);
  if (!ux) throw new Error("the ux did not validate");
  for (const page of [undefined, "home", "messages"])
    expect(hexOf(resolveLook(ux, [own], page).tokens.light.primary)).toBe("#006961");
  // A grey site keeps the draft's own primary.
  const { theme: draft } = resolveLook(
    validateUx({ path: "smithable.ux.yml", text: files["smithable.ux.yml"] }, ir).ux as never,
    [],
    "home",
  );
  expect(hexOf(made({ heading: "#222222" }).light.primary)).toBe(hexOf(draft.light.primary));
});

test("a figure one side lacks makes the other neither better nor worse", () => {
  const look = (path: string, contrast: [number, number], type: PageLook["type"]) =>
    ({
      path,
      light: {},
      type,
      colors: colors({ contrast: { checked: contrast[0], failing: contrast[1], lowest: 3 } }),
    }) as unknown as PageLook;
  const full = look("/", [5, 2], { body: role(12, [12], 1.1), h1: role(40, [30, 40]) });
  const bare = look("/", [0, 0], { h2: role(30) });
  const info = look("/info", [5, 0], { body: role(16), h2: role(30) });
  const of = (source: PageLook[], app: PageLook[]) =>
    marks({
      map: ["/", "/info"].map((path) => ({ source: path, app: path })),
      source: { url: "https://site.example/", structure: [], looks: source },
      app: { looks: app },
    } as unknown as LookSheet);
  // Only /info has the figures on both sides, whichever side of / lacks them.
  const same = [
    { check: "contrast", mark: "already passed", before: 0, after: 0 },
    { check: "titleSizes", mark: "already passed", before: 1, after: 1 },
    { check: "bodySize", mark: "already passed", before: 16, after: 16 },
    { check: "leading", mark: "already passed", before: 1.5, after: 1.5 },
    { check: "darkMode", mark: "still failing", before: 0, after: 0 },
  ];
  expect(of([full, info], [bare, info])).toEqual(same);
  expect(of([bare, info], [full, info])).toEqual(same);
  // None has: no mark but the dark mode's, which every page read has.
  expect(of([full], [bare]).map(({ check }) => check)).toEqual(["darkMode"]);
  expect(of([bare], [full]).map(({ check }) => check)).toEqual(["darkMode"]);
});

test("the marks are kept as figures and sentences, with nothing of the site", () => {
  const look = { ...home({}), colors: colors({ contrast: { checked: 9, failing: 4, lowest: 2 } }) };
  const sheet = {
    map: [{ source: "/", app: "/" }],
    source: { url: "https://site.example/", structure: [], looks: [look] },
    app: { looks: [{ ...look, colors: colors() }] },
  } as unknown as LookSheet;
  const kept = marksFile(sheet);
  expect(JSON.parse(kept).checks[0]).toEqual({
    check: "contrast",
    mark: "improved",
    before: 4,
    after: 0,
    text: "Texts that are hard to read against their background: 4 on the site, 0 in the new app.",
  });
  expect(kept).not.toContain("site.example");
});

test("the sections' rhythm by the site's middle space, and none where too little says it", () => {
  expect(nearestRhythm([50, 64, 70])).toBe("compact");
  expect(nearestRhythm([90, 120, 400])).toBeUndefined();
  expect(nearestRhythm([160, 200, 210])).toBe("airy");
  expect(nearestRhythm([50, 64])).toBeUndefined();
  expect(nearestRhythm(undefined)).toBeUndefined();
});

test("a section takes the named look of the site's block of its kind, and no nearest", () => {
  const spec = `smithable: 0.1
app: { name: Made up }
models:
  Message:
    fields: { text: text }
pages:
  home:
    route: /
    landing:
      hero: {}
      features: {}
      callToAction: {}
`;
  const ir = validateSpec({ path: "smithable.yml", text: spec }).ir;
  if (!ir) throw new Error("the spec did not validate");
  const block = (kind: BlockLook["kind"], some: Partial<BlockLook> = {}): BlockLook => ({
    kind,
    dark: false,
    picture: false,
    edge: "none",
    ...some,
  });
  const site = (some: Partial<PageLook>) => ({ ...home({}), ...some });
  const bands = (page: PageLook) =>
    sectionLooks(page, ir).map(({ section, key, value }) => `${section} ${key} ${value}`);
  const dark = site({
    blocks: [block("hero", { dark: true, picture: true }), block("cards", { dark: true })],
  });
  expect(bands(dark)).toEqual(["hero layout photo", "hero overlay dark", "features band inverse"]);
  // Light ones, and a key the table lacks, keep the starter's look.
  expect(bands(site({ blocks: [block("hero", { dark: true }), block("cards")] }))).toEqual([]);
  expect(bands(site({}))).toEqual([]);
  // Only the home takes them, and a section of a kind the site's blocks do not have takes none.
  const away = { ...ir, pages: ir.pages.map((p) => ({ ...p, route: `/about${p.route}` })) };
  expect(sectionLooks(dark, away)).toEqual([]);
  const other = ir.pages.map((p) =>
    p.pattern.kind === "landing"
      ? {
          ...p,
          pattern: {
            ...p.pattern,
            sections: p.pattern.sections.map((s) =>
              s.kind === "features" ? { ...s, kind: "stats" as typeof s.kind } : s,
            ),
          },
        }
      : p,
  );
  const prose = site({ blocks: [block("prose", { dark: true })] });
  expect(sectionLooks(prose, { ...ir, pages: other }).map((l) => l.section)).toEqual([
    "callToAction",
  ]);
  // Two dark blocks in a row give one band, and a site that is dark all over none.
  const night = { ...home({}).light, background: "#101418" };
  const two = [block("cards", { dark: true }), block("prose", { dark: true })];
  expect(bands(site({ blocks: two }))).toEqual(["features band inverse"]);
  expect(bands(site({ blocks: two, light: night }))).toEqual([]);
  // One rhythm for every section that takes one, so not the hero.
  expect(bands(site({ gaps: [50, 60, 64] }))).toEqual([
    "features rhythm compact",
    "callToAction rhythm compact",
  ]);
  const ux = "smithableUx: 0.1\ntheme: { preset: minimal }\n";
  const made = siteSections({ ...dark, gaps: [50, 60, 64] }, { spec, ux }, ir);
  expect(made).toContain("inverse");
  expect(made).toContain("compact");
  expect(
    validateUx({ path: "smithable.ux.yml", text: made }, ir).diagnostics.map((d) => d.message),
  ).toEqual([]);
  expect(siteSections(site({}), { spec, ux }, ir)).toBe(ux);
});
