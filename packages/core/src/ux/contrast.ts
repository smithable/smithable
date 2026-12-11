// The contrast of the ux file's looks (../ux.ts): a section's band or field whose text would not
// read in its page's theme, light or dark.
import type { ParsedNode } from "yaml";
import { brandColors } from "../brand.js";
import type { ParseContext } from "../context.js";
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

/** A field a section's look gives: the light one, or an inverse band's dark aurora. */
export type FieldAt = {
  page: string;
  section: string;
  field: "light" | "dark";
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

/** A field whose text would not read where its wash is strongest: a warning, as a band's. */
export function checkFields(
  ctx: ParseContext,
  ux: UxIR,
  fields: FieldAt[],
  themes: readonly ThemeIR[] | undefined,
): void {
  for (const f of fields)
    for (const mode of ["light", "dark"] as const) {
      const tokens = pageTokens(ux, f.page, mode, themes);
      if (tokens && fieldLowContrast(tokens, f.field).length)
        ctx.warning(
          f.node,
          "field-contrast",
          `On the field of ${f.section} (page "${f.page}"), in ${mode} mode, the text may be hard to read.`,
          `Take the field away (setSectionLook ${f.page} ${f.section} field none), or choose a theme or brand colour that reads on it.`,
        );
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
