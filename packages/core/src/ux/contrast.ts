// The contrast of the ux file's looks (../ux.ts): a section's band or field whose text would not
// read in its page's theme, light or dark.

import type { ParsedNode } from "yaml";
import type { AuthIR } from "../auth.js";
import { brandColors } from "../brand.js";
import type { ParseContext } from "../context.js";
import type { SpecIR } from "../ir.js";
import {
  barEnvelope,
  fieldEnvelope,
  fieldTurns,
  fieldWashed,
  glassOpacity,
} from "../look-plugins.js";
import { type Band, pictureBehind } from "../section-looks.js";
import {
  bandLowContrast,
  barLowContrast,
  cardsLowContrast,
  fieldLowContrast,
  menuToneLowContrast,
  type ThemeIR,
  themeNamed,
  tokensOf,
  washLowContrast,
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

/** A page's theme: the app's, or the landing page's own. */
const pageTheme = (ux: UxIR, page: string, themes: readonly ThemeIR[] | undefined) =>
  themeNamed({ ...ux.theme, ...ux.pages[page]?.theme }.preset ?? "modern", themes);

/**
 * A page's theme's tokens in a mode, the brand's colours on top, as the kit draws them; undefined
 * when the theme it names is not there.
 */
export function pageTokens(
  ux: UxIR,
  page: string,
  mode: "light" | "dark",
  themes: readonly ThemeIR[] | undefined,
) {
  const own = { ...ux.theme, ...ux.pages[page]?.theme };
  const named = pageTheme(ux, page, themes);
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
  ir: SpecIR,
  auth?: AuthIR,
  images?: Record<string, string[]>,
): void {
  // A public page can use the site frame for visitors and the app frame after sign-in.
  // Check the stronger wash whenever the site frame can appear (root.ts in the kit).
  if (!fields.length) return;
  const isPublic = (id: string) => auth?.public.pages.includes(id) ?? true;
  const site = ir.pages.some(
    (p) =>
      p.pattern.kind === "landing" ||
      ux.pages[p.id]?.frame === "site" ||
      (isPublic(p.id) &&
        (p.pattern.kind === "articles" || (p.pattern.kind === "crud" && p.route === "/"))),
  );
  for (const f of fields) {
    const page = ir.pages.find((p) => p.id === f.page);
    const kind = page?.sections.find((s) => s.name === f.section)?.kind;
    // A call to action's picture behind its words covers the field.
    if (
      kind === "callToAction" &&
      images?.[f.page]?.includes(f.section) &&
      pictureBehind(kind, ux.pages[f.page]?.looks?.[f.section])
    )
      continue;
    const envelope = fieldEnvelope(f.look);
    if (!envelope) continue;
    const frame = ux.pages[f.page]?.frame;
    const inSite =
      page?.pattern.kind === "landing" ||
      frame === "site" ||
      (page?.pattern.kind === "articles" && isPublic(f.page)) ||
      (!frame && site && auth?.signIn !== "none" && isPublic(f.page));
    const share =
      f.tone === "dark" && !inSite ? (envelope.darkOutsideSite ?? envelope.dark) : envelope[f.tone];
    for (const mode of ["light", "dark"] as const) {
      const tokens = pageTokens(ux, f.page, mode, themes);
      if (!tokens) continue;
      // A washed field's text is the primary's own on it, not the page's on its surface.
      const low = fieldWashed(f.look)
        ? washLowContrast(tokens, mode, share)
        : fieldLowContrast(tokens, f.tone, share, fieldTurns(f.look));
      if (!low.length) continue;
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

/**
 * Whether a field look on a plain hero reads in a page's theme in both modes: the check's own
 * answer (checkFields), for a form that offers only what the check would not refuse.
 */
export function fieldReads(
  ux: UxIR,
  page: string,
  look: string,
  themes?: readonly ThemeIR[],
): boolean {
  const envelope = fieldEnvelope(look);
  if (!envelope) return true;
  for (const mode of ["light", "dark"] as const) {
    const tokens = pageTokens(ux, page, mode, themes);
    if (!tokens) continue;
    const low = fieldWashed(look)
      ? washLowContrast(tokens, mode, envelope.light)
      : fieldLowContrast(tokens, "light", envelope.light, fieldTurns(look));
    if (low.length) return false;
  }
  return true;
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

/**
 * A menu tone its text would not read on, for the app's and each page's (T4299): refused where it
 * is written, in the mode that fails, naming the tone and the pair's ratio.
 */
export function checkMenuTones(
  ctx: ParseContext,
  ux: UxIR,
  themes: readonly ThemeIR[] | undefined,
  nodeOf: (page?: string) => ParsedNode | null,
): void {
  const places: { page?: string; tone: string }[] = [
    ...(ux.menu?.tone ? [{ tone: ux.menu.tone }] : []),
    ...Object.entries(ux.pages).flatMap(([page, p]) =>
      p.menu?.tone ? [{ page, tone: p.menu.tone }] : [],
    ),
  ];
  for (const place of places) {
    for (const mode of ["light", "dark"] as const) {
      const tokens = pageTokens(ux, place.page ?? "", mode, themes);
      if (!tokens) break;
      const got = menuToneLowContrast(tokens, place.tone, mode);
      if (got === undefined) continue;
      ctx.error(
        nodeOf(place.page),
        "menu-contrast",
        `The menu's text would be hard to read on the ${place.tone} background ${place.page ? `of page "${place.page}" ` : "of the app "}in ${mode} mode (${(Math.floor(got * 10) / 10).toFixed(1)}:1; it needs 4.5:1).`,
        `Choose another menu background, or a theme or brand colour that reads on it.`,
      );
      break;
    }
  }
}

/**
 * Glass that its text would not read on, at the look's least opacity (look-plugins.ts) over the
 * worst that can be behind it, in the page's theme with the brand: a section's glass cards on the
 * band they stand in, a header's glass bar over black and white (anything scrolls under it).
 * Refused, naming the place and the pair. A glass theme's own cards are checked with the theme.
 */
export function checkGlass(
  ctx: ParseContext,
  ux: UxIR,
  themes: readonly ThemeIR[] | undefined,
  /** Where it is written: a section's cards, or the header's look (no section). */
  nodeOf: (page: string, section?: string) => ParsedNode | null,
): void {
  for (const [page, p] of Object.entries(ux.pages)) {
    const places: { section?: string; look: string; band?: Band }[] = [
      ...(p.header?.look ? [{ look: p.header.look }] : []),
      // Only cards that are drawn are in the looks (dropUndrawnCards).
      ...Object.entries(p.looks ?? {}).flatMap(([section, look]) =>
        look.cards ? [{ section, look: look.cards, band: look.band }] : [],
      ),
    ];
    for (const place of places) {
      const bar = place.section === undefined ? barEnvelope(place.look) : undefined;
      const opacity = place.section === undefined ? bar?.opacity : glassOpacity(place.look);
      if (opacity === undefined) continue;
      for (const mode of ["light", "dark"] as const) {
        const tokens = pageTokens(ux, page, mode, themes);
        if (!tokens) break;
        const low =
          place.section === undefined
            ? barLowContrast(tokens, bar ?? opacity)
            : cardsLowContrast(
                tokens,
                place.band ?? "none",
                opacity,
                pageTheme(ux, page, themes)?.style.surfaces.bands === "strong",
              );
        if (!low.length) continue;
        const band = place.band && place.band !== "none" ? ` on the ${place.band} band` : "";
        ctx.error(
          nodeOf(page, place.section),
          "glass-contrast",
          place.section === undefined
            ? `On the header of page "${page}", in ${mode} mode, its text would be hard to read on the ${place.look} bar over a dark or light page under it.`
            : `On ${place.section} (page "${page}"), in ${mode} mode, the ${low.some((l) => l.text === "muted-foreground") ? "muted text" : "text"} on its ${place.look} cards would be hard to read${band}.`,
          place.section === undefined
            ? `Choose another look or none (setSectionLook ${page} header look none), or a theme or brand colour that reads on it.`
            : `Choose a more frosted look or none (setSectionLook ${page} ${place.section} cards none), or a theme or brand colour that reads on it.`,
        );
        break;
      }
    }
  }
}
