// The wash over a hero's picture (the kit's styles.css [data-wash]; T4206): under the text it must
// let the text read (4.5:1) over the worst picture, a white or a black one, in every built-in
// theme and both modes, however light or dark its primary is. The brand wash's strength is the
// theme's own (core's brandWashStrength, written in the theme's css as --wash-strength).
import {
  BRAND_WASH_KEEP,
  brandWashColor,
  brandWashStrength,
  builtInThemes,
  contrast,
  emptyUx,
  over,
  paperWashStrength,
  type Tokens,
  tokensOf,
} from "@smithable/core";
import { expect, test } from "vitest";
import { TEMPLATES } from "./templates.gen.js";
import { themeCss } from "./themes.js";

const styles = TEMPLATES["src/styles.css"] ?? "";

/** The worst contrast of the text over the wash on a white and on a black picture. */
const worst = (wash: string, strength: number, text: string) =>
  Math.min(
    ...["#ffffff", "#000000"].map((picture) => contrast(text, over(wash, picture, strength))),
  );

test("the stylesheet mixes the brand wash as core does, and the dark wash is 72% black", () => {
  // color-mix(in oklab, <the primary> N%, <the color opposite the text's>): N is what core keeps.
  expect(styles).toContain(`var(--primary) ${BRAND_WASH_KEEP * 100}%,`);
  expect(styles).toContain(
    `color-mix(in oklab, var(--background) 65%, var(--primary)) ${BRAND_WASH_KEEP * 100}%,`,
  );
  expect(styles).toContain("--wash-from: var(--wash-strength, 0.88);");
  expect(styles).toMatch(/\[data-wash="dark"\] \{[^}]*--wash-from: 0\.72;/);
  // White text on the black wash, over a white and over a black picture.
  expect(worst("#000000", 0.72, "#ffffff")).toBeGreaterThanOrEqual(4.5);
});

test("each built-in theme's brand wash lets its text read over a white and a black picture, both modes, and shows the picture where it can", () => {
  const failing: string[] = [];
  const strengths: number[] = [];
  for (const theme of builtInThemes())
    for (const mode of ["light", "dark"] as const) {
      const tokens = tokensOf(theme, mode);
      const { wash, text } = brandWashColor(tokens, mode);
      const strength = brandWashStrength(tokens, mode);
      strengths.push(strength);
      if (worst(wash, strength, text) < 4.5) failing.push(`${theme.name} ${mode} ${strength}`);
      // The weakest that reads: two steps less does not (unless it is the least a wash may be).
      if (strength > 0.5 && worst(wash, strength - 0.02, text) >= 4.55)
        failing.push(`${theme.name} ${mode} ${strength} is stronger than it needs to be`);
    }
  expect(failing).toEqual([]);
  expect(Math.min(...strengths)).toBeGreaterThanOrEqual(0.5);
  expect(Math.max(...strengths)).toBeLessThanOrEqual(1);
});

test("a primary on the edge of its text's 4.5:1 gets a wash that reads, either way round", () => {
  for (const [primary, foreground] of [
    ["#767676", "#ffffff"],
    ["#4f46e5", "#ffffff"],
    ["#8a8a8a", "#111111"],
    ["#f5c518", "#111111"],
  ] as const) {
    expect(contrast(foreground, primary)).toBeGreaterThanOrEqual(4.5);
    const tokens = {
      ...tokensOf(builtInThemes()[0] as never, "light"),
      primary,
      "primary-foreground": foreground,
      background: "#ffffff",
    } as Tokens;
    const { wash, text } = brandWashColor(tokens, "light");
    expect(worst(wash, brandWashStrength(tokens, "light"), text)).toBeGreaterThanOrEqual(4.5);
  }
});

test("each theme's css carries the strength of its brand wash, in light and in dark", () => {
  const css = themeCss(emptyUx());
  expect(css.match(/--wash-strength: [\d.]+;/g)).toHaveLength(2);
  expect(css.match(/--paper-strength: [\d.]+;/g)).toHaveLength(2);
});

test("paper lets the page's text read over a white and a black picture, in every built-in theme and both modes", () => {
  expect(styles).toMatch(
    /\[data-wash="paper"\] \{\s*--wash-color: var\(--background\);\s*--wash-from: var\(--paper-strength, 1\);/,
  );
  const failing: string[] = [];
  for (const theme of builtInThemes())
    for (const mode of ["light", "dark"] as const) {
      const tokens = tokensOf(theme, mode);
      const strength = paperWashStrength(tokens);
      const got = worst(tokens.background, strength, tokens.foreground);
      if (got < 4.5 || strength < 0.92 || strength > 1)
        failing.push(`${theme.name} ${mode} ${strength}: ${got}`);
    }
  expect(failing).toEqual([]);
  // A theme whose text only just reads on its background gets a stronger wash, up to a whole one.
  const near = { ...tokensOf(builtInThemes()[0] as never, "light"), background: "#ffffff" };
  for (const foreground of ["#595959", "#6b6b6b", "#767676"])
    expect(
      worst("#ffffff", paperWashStrength({ ...near, foreground } as Tokens), foreground),
    ).toBeGreaterThanOrEqual(4.5);
});
