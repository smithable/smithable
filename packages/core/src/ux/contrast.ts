// The contrast of the ux file's looks (../ux.ts): a section's band or field whose text would not
// read in its page's theme, light or dark.
import type { ParsedNode } from "yaml";
import { brandColors } from "../brand.js";
import type { ParseContext } from "../context.js";
import { lookNamed } from "../look-plugins.js";
import type { Band } from "../section-looks.js";
import {
  bandLowContrast,
  fieldLowContrast,
  type ThemeIR,
  themeNamed,
  tokensOf,
  withBackground,
} from "../theme.js";
import type { UxIR } from "../ux.js";

/**
 * A field a section shows, resolved (its own, the page's or the theme's): the look by name and
 * its tone, light on the page's own surface or dark on an inverse band.
 */
export type FieldAt = {
  page: string;
  section: string;
  look: string;
  tone: "light" | "dark";
  node: ParsedNode | null;
};

/** A page's theme's tokens in a mode, the brand's colours on top, as the kit draws them. */
function pageTokens(
  ux: UxIR,
  page: string,
  mode: "light" | "dark",
  themes: readonly ThemeIR[] | undefined,
) {
  const own = { ...ux.theme, ...ux.pages[page]?.theme };
  const named = themeNamed(own.preset ?? "modern", themes);
  if (!named) return undefined;
  const theme = (own.background && withBackground(named, own.background)) || named;
  // With a brand colour the app's primary, ring and accent are the brand's (brandColors), so
  // the band is checked with those, not the preset's own (kiosk's false warning, 2026-11-01).
  return tokensOf(
    theme,
    mode,
    own.primary && /^#[0-9a-f]{6}$/i.test(own.primary) ? brandColors(own.primary, theme, mode) : {},
  );
}

/**
 * A field whose text would not read where its wash is strongest, at its look's envelope
 * (look-plugins.ts), with the page's theme, the brand and the band it stands on: refused, with
 * the place and the pair, on the operation that makes it and at generation. A band that reads
 * alone can fail with a field on it, so the two are checked as they are stacked.
 */
export function checkFields(
  ctx: ParseContext,
  ux: UxIR,
  fields: FieldAt[],
  themes: readonly ThemeIR[] | undefined,
): void {
  for (const f of fields) {
    const envelope = lookNamed(f.look)?.envelope;
    if (!envelope) continue;
    for (const mode of ["light", "dark"] as const) {
      const tokens = pageTokens(ux, f.page, mode, themes);
      if (!tokens || !fieldLowContrast(tokens, f.tone, envelope[f.tone]).length) continue;
      ctx.error(
        f.node,
        "field-contrast",
        `On ${f.section} (page "${f.page}"), in ${mode} mode, the text would be hard to read on the ${f.look} field${f.tone === "dark" ? " over its inverse band" : ""} where it is strongest.`,
        `Choose a softer field or none (setSectionLook ${f.page} ${f.section} field none), or a theme or brand colour that reads on it.`,
      );
      break;
    }
  }
}

/** A band a section's look gives, where it is written. */
export type BandAt = { page: string; section: string; band: Band; node: ParsedNode | null };

/**
 * A band whose text would not read on its surface, in the page's theme (the app's, or the
 * landing page's own, with the brand's background) in light or dark mode: a warning, as the
 * theme's own colors are checked (checkContrast), not a silent result.
 */
export function checkBands(
  ctx: ParseContext,
  ux: UxIR,
  bands: BandAt[],
  themes: readonly ThemeIR[] | undefined,
): void {
  for (const b of bands) {
    for (const mode of ["light", "dark"] as const) {
      const tokens = pageTokens(ux, b.page, mode, themes);
      if (!tokens) break;
      const low = bandLowContrast(tokens, b.band);
      if (low.length)
        ctx.warning(
          b.node,
          "band-contrast",
          // Plain words, as a theme's own contrast is said (hardToRead): no colour names, no ratios.
          `On the ${b.band} band of ${b.section} (page "${b.page}"), in ${mode} mode, ${low.every((l) => l.text === "primary") ? "its eyebrows and links" : "the text"} may be hard to read.`,
          `Choose another band (setSectionLook ${b.page} ${b.section} band muted|inverse|primary|none), or a theme whose colours read on that surface.`,
        );
    }
  }
}
