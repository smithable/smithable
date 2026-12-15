import { expect, test } from "vitest";
import { brandColor, hostedFont, marks, nearestScale, textColor } from "./look-rules.js";
import type { LookSheet } from "./look-sheet.js";
import type { ColorSheet, PageLook } from "./site-look.js";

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
