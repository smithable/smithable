// A theme is data (docs/design/look.md §3): a font, a corner radius, a shadow and the color
// tokens the app kit uses, in light and dark mode. The thirteen built-in presets are themes; a
// project's own live in themes/<name>.yml and are checked like the built-ins: every pair of
// text and background the kit puts together must read. A theme never ships CSS or code.
import { isScalar, LineCounter, parseDocument } from "yaml";
import {
  clamp,
  contrast,
  gamutMap,
  hexOf,
  hexToRgb,
  over,
  type Rgb,
  rgbToHex,
  rgbToOklch,
} from "./color.js";
import { checkKeys, mapEntries, ParseContext, readString } from "./context.js";
import type { Diagnostic } from "./diagnostics.js";
import { glassOpacity, type SurfaceEnvelope } from "./look-plugins.js";
import { didYouMean } from "./suggest.js";
import { readThemeDefaults, type ThemeUxDefaults } from "./theme-default-schema.js";
import { THEME_LIBRARY } from "./theme-library.js";
import { PICKED_THEME_NAMES } from "./theme-picked.js";
import { PRESET_TOKENS } from "./theme-presets.js";
import { DEFAULT_STYLE, FONTS, readStyle, type ThemeStyle } from "./theme-style.js";

export { FONTS } from "./theme-style.js";

export type Mode = "light" | "dark";

/** The color tokens the app kit's styles use (shadcn/ui's names), each a CSS color. */
export const TOKEN_NAMES = [
  "background",
  "foreground",
  "card",
  "card-foreground",
  "primary",
  "primary-foreground",
  "secondary",
  "secondary-foreground",
  "muted",
  "muted-foreground",
  "accent",
  "accent-foreground",
  "border",
  "input",
  "ring",
  "sidebar",
  "sidebar-foreground",
  "destructive",
  "destructive-foreground",
  "success",
  "success-foreground",
  "warning",
  "warning-foreground",
  "chart-1",
  "chart-2",
  "chart-3",
  "chart-4",
  "chart-5",
] as const;
export type TokenName = (typeof TOKEN_NAMES)[number];
export type Tokens = Record<TokenName, string>;

export interface ThemeIR {
  /** The name the ux file's `theme.preset` uses (kebab-case). */
  name: string;
  /** Where it comes from: built into Smithable, or the project's themes/ folder. */
  source: "built-in" | "project";
  font: string;
  radius: string;
  shadow: string;
  density: "comfortable" | "standard" | "compact";
  /** How much the app moves: none, subtle (short fades and slides) or lively (a little more). */
  motion: "none" | "subtle" | "lively";
  /** The most chroma a brand color keeps on this theme (quiet themes stay quiet). */
  chroma: number;
  /** Headings, labels, surfaces, buttons, pictures, tables and texture (theme-style.ts). */
  style: ThemeStyle;
  /**
   * Both modes, or one by design (docs/design/look-breadth.md §3): a one-mode theme carries that
   * mode's colours alone, the app shows it whatever the device says, and no mode switch is made.
   * Both `light` and `dark` are filled either way, so a reader needs no case.
   */
  defaults?: ThemeUxDefaults;
  modes: "both" | "light" | "dark";
  light: Tokens;
  dark: Tokens;
}

export const THEME_VERSION = "0.1";
export const SHADOWS = {
  none: "none",
  soft: "0 1px 3px rgb(0 0 0 / 0.08)",
  raised: "0 4px 12px rgb(0 0 0 / 0.12)",
  small: "0 1px 2px rgb(0 0 0 / 0.05)",
  /** A soft shadow tinted with the theme's primary color. */
  tinted: "0 4px 12px color-mix(in oklch, var(--primary) 15%, transparent)",
} as const;

/**
 * Each built-in preset's font, corner radius, shadow, chroma cap, density and motion (the design
 * delivery's, with the shapes that tell them apart at a glance, 2026-10-02).
 */
const FOUNDATIONS: Record<
  keyof typeof PRESET_TOKENS,
  {
    font: string;
    radius: string;
    shadow: string;
    chroma: number;
    density: ThemeIR["density"];
    motion: ThemeIR["motion"];
    style: ThemeStyle;
  }
> = {
  modern: {
    font: "Inter",
    radius: "10px",
    shadow: SHADOWS.small,
    chroma: 0.22,
    density: "comfortable",
    motion: "subtle",
    style: DEFAULT_STYLE,
  },
  minimal: {
    font: "Inter",
    radius: "6px",
    shadow: SHADOWS.none,
    chroma: 0.08,
    density: "comfortable",
    motion: "subtle",
    style: {
      ...DEFAULT_STYLE,
      headings: { ...DEFAULT_STYLE.headings, weight: 600, tracking: "normal" },
    },
  },
  playful: {
    font: "Nunito Sans",
    radius: "16px",
    shadow: SHADOWS.tinted,
    chroma: 0.22,
    density: "comfortable",
    motion: "lively",
    style: {
      ...DEFAULT_STYLE,
      headings: { ...DEFAULT_STYLE.headings, weight: 800, tracking: "normal" },
      surfaces: { ...DEFAULT_STYLE.surfaces, cards: "raised" },
      buttons: { ...DEFAULT_STYLE.buttons, shape: "pill" },
    },
  },
  corporate: {
    font: "Source Sans 3",
    radius: "4px",
    shadow: SHADOWS.none,
    chroma: 0.16,
    density: "compact",
    motion: "subtle",
    style: {
      ...DEFAULT_STYLE,
      headings: { ...DEFAULT_STYLE.headings, weight: 600, tracking: "normal" },
      tables: { ...DEFAULT_STYLE.tables, numbers: "tabular" },
    },
  },
};

/** A theme by name among the built-ins and the project's; the project's wins a clash. */
export function themeNamed(name: string, themes: readonly ThemeIR[] = []): ThemeIR | undefined {
  return themes.find((t) => t.name === name) ?? builtInTheme(name);
}

/** The names a ux file may use, for checks and suggestions. */
export function themeNames(themes: readonly ThemeIR[] = []): string[] {
  return [...new Set([...BUILT_IN_NAMES, ...themes.map((t) => t.name)])];
}

const COLOR = /^(?:#[0-9a-f]{6}|oklch\([\d.]+ [\d.]+ [\d.]+\))$/i;
const DARK_TEXT = "#101522";
const LIGHT_TEXT = "#ffffff";

/**
 * Parses a project's theme file. A theme can be as short as three colors per mode
 * (background, foreground, primary): the rest is derived as a brand color is, and every pair
 * the kit puts together is checked for contrast. Text that may not read is said in plain words,
 * never refused: the colours are the person's choice (Johan, 2026-10-24 and 2026-10-25).
 */
export function parseTheme(
  file: { path: string; text: string },
  /** "error": a theme that does not read is refused (the candidates script, which drops those). */
  options: { contrast?: "error" | "warning" } = {},
): {
  theme?: ThemeIR;
  diagnostics: Diagnostic[];
} {
  const counter = new LineCounter();
  const doc = parseDocument(file.text, {
    lineCounter: counter,
    keepSourceTokens: true,
    prettyErrors: false,
  });
  const ctx = new ParseContext(file.path, counter);
  ctx.yamlErrors(doc);
  if (doc.errors.length) return { diagnostics: ctx.diagnostics };
  const root = doc.contents;
  const entries = mapEntries(ctx, root, "the theme") ?? [];
  const known = checkKeys(ctx, entries, "the theme", {
    allowed: [
      "smithableTheme",
      "defaults",
      "name",
      "font",
      "fonts",
      "headings",
      "labels",
      "surfaces",
      "buttons",
      "pictures",
      "tables",
      "texture",
      "radius",
      "shadow",
      "density",
      "motion",
      "chroma",
      "modes",
      "light",
      "dark",
    ],
  });
  const byKey = new Map(known.map((e) => [e.key, e]));
  const version = byKey.get("smithableTheme");
  if (!version) ctx.error(root, "missing-key", 'A theme starts with "smithableTheme: 0.1".');
  const fileName = file.path.replace(/^.*\//, "").replace(/\.ya?ml$/, "");
  const optional = (key: string) => {
    const entry = byKey.get(key);
    return entry ? readString(ctx, entry.value, `"${key}"`) : undefined;
  };
  const name = optional("name") ?? fileName;
  if (!/^[a-z][a-z0-9-]*$/.test(name))
    ctx.error(
      byKey.get("name")?.value ?? root,
      "invalid-value",
      `A theme's name is kebab-case, like "forest" or "warm-sand".`,
    );
  const named = optional("font");
  if (named !== undefined && !(FONTS as readonly string[]).includes(named))
    ctx.error(
      byKey.get("font")?.value ?? root,
      "invalid-value",
      `"font" must be one of ${FONTS.join(", ")}: fonts the app hosts itself.`,
    );
  const defaultsNode = byKey.get("defaults");
  const defaults = defaultsNode ? readThemeDefaults(ctx, defaultsNode.value) : undefined;
  const { body, style } = readStyle(ctx, byKey as never, named);
  const font = body ?? "Inter";
  const radius = optional("radius") ?? "12px";
  if (!/^\d+(?:\.\d+)?(?:px|rem)$/.test(radius))
    ctx.error(
      byKey.get("radius")?.value ?? root,
      "invalid-value",
      `"radius" is a length like 12px or 0.75rem.`,
    );
  const shadowName = optional("shadow") ?? "soft";
  if (!Object.hasOwn(SHADOWS, shadowName))
    ctx.error(
      byKey.get("shadow")?.value ?? root,
      "invalid-value",
      `"shadow" is none, soft or raised.`,
    );
  const density = optional("density") ?? "comfortable";
  if (density !== "comfortable" && density !== "standard" && density !== "compact")
    ctx.error(
      byKey.get("density")?.value ?? root,
      "invalid-value",
      `"density" is comfortable, standard or compact.`,
    );
  const motion = optional("motion") ?? "subtle";
  if (motion !== "none" && motion !== "subtle" && motion !== "lively")
    ctx.error(
      byKey.get("motion")?.value ?? root,
      "invalid-value",
      `"motion" is none, subtle or lively.`,
    );
  const chromaNode = byKey.get("chroma")?.value;
  const chroma =
    chromaNode && isScalar(chromaNode) && typeof chromaNode.value === "number"
      ? chromaNode.value
      : 0.22;
  if (chromaNode && (typeof chroma !== "number" || chroma < 0 || chroma > 0.4))
    ctx.error(chromaNode, "invalid-value", `"chroma" is a number between 0 and 0.4.`);
  let modesName = optional("modes") ?? "both";
  if (modesName !== "both" && modesName !== "light" && modesName !== "dark") {
    ctx.error(
      byKey.get("modes")?.value ?? root,
      "invalid-value",
      `"modes" is both, light or dark.`,
    );
    modesName = "both";
  }
  const modes = {} as Record<Mode, Tokens>;
  for (const mode of ["light", "dark"] as const) {
    const given: Partial<Tokens> = {};
    const node = byKey.get(mode)?.value;
    if (modesName !== "both" && modesName !== mode) {
      // A one-mode theme: the other mode's colours would never show.
      if (node)
        ctx.error(
          byKey.get(mode)?.keyNode ?? node,
          "invalid-value",
          `"modes: ${modesName}" shows one mode: the "${mode}" colours would never be seen; take them out or say "modes: both".`,
        );
      continue;
    }
    if (!node) {
      ctx.error(
        root,
        "missing-key",
        `A theme needs "${mode}" colors: at least background, foreground and primary.`,
      );
      continue;
    }
    for (const entry of mapEntries(ctx, node, `"${mode}"`) ?? []) {
      if (!(TOKEN_NAMES as readonly string[]).includes(entry.key)) {
        ctx.error(
          entry.keyNode,
          "unknown-key",
          `Unknown color "${entry.key}" in "${mode}".`,
          didYouMean(entry.key, TOKEN_NAMES),
        );
        continue;
      }
      const value = readString(ctx, entry.value, `"${entry.key}" in "${mode}"`);
      if (value === undefined) continue;
      if (!COLOR.test(value)) {
        ctx.error(
          entry.value,
          "invalid-value",
          `"${entry.key}" in "${mode}" is a color like "#2f6b3a" or "oklch(0.51 0.23 277)".`,
        );
        continue;
      }
      given[entry.key as TokenName] = hexOf(value);
    }
    for (const needed of ["background", "foreground", "primary"] as const)
      if (!given[needed]) ctx.error(node, "missing-key", `"${mode}" needs at least "${needed}".`);
    if (given.background && given.foreground && given.primary) {
      modes[mode] = deriveTokens(
        given as Partial<Tokens> & Pick<Tokens, "background" | "foreground" | "primary">,
        mode,
      );
      for (const problem of hardToRead(modes[mode], mode))
        if (options.contrast === "error") ctx.error(node, "theme-contrast", problem);
        else ctx.warning(node, "theme-contrast", problem);
      // Text on a glass card is read on the card's tint at the kit's least opacity over what is
      // behind it: the page, a soft band (muted) or a strong one (a step further from the page).
      if (style.surfaces.cards === "glass")
        for (const { text, got } of cardsLowContrast(
          modes[mode],
          "none",
          GLASS_OPACITY,
          style.surfaces.bands === "strong",
        )) {
          const problem = `In ${mode} mode, ${text === "card-foreground" ? "the text" : "the muted text"} on a glass card may be hard to read (${got.toFixed(1)}:1 at its worst; 4.5:1 is the floor).`;
          if (options.contrast === "error") ctx.error(node, "theme-contrast", problem);
          else ctx.warning(node, "theme-contrast", problem);
        }
    }
  }
  // One mode by design: the other is the same colours, so every reader finds both.
  if (modesName === "light" && modes.light) modes.dark = { ...modes.light };
  if (modesName === "dark" && modes.dark) modes.light = { ...modes.dark };
  if (ctx.diagnostics.some((d) => d.severity === "error")) return { diagnostics: ctx.diagnostics };
  return {
    theme: {
      name,
      source: "project",
      ...(defaults ? { defaults } : {}),
      font,
      radius,
      shadow: SHADOWS[shadowName as keyof typeof SHADOWS],
      density: density as ThemeIR["density"],
      motion: motion as ThemeIR["motion"],
      chroma,
      style,
      modes: modesName as ThemeIR["modes"],
      light: modes.light as Tokens,
      dark: modes.dark as Tokens,
    },
    diagnostics: ctx.diagnostics,
  };
}

/** A theme's glass is the cards look glass-frosted: its text is checked at that look's opacity. */
const GLASS_OPACITY = glassOpacity("glass-frosted") ?? 0.65;

/**
 * A color moved towards another by a share of the way (0 stays, 1 arrives), mixed in OKLab, so a
 * pale paper moved a little towards a dark ink keeps the paper's own cast: mixing hue and chroma
 * apart took the ink's hue whenever the paper's chroma was low, and cream towards a green ink
 * came out a cool grey that read lilac beside the cream (the barbers' band, 2026-11-01).
 */
export function towards(from: string, to: string, share: number, turn = 0): string {
  const [l1, c1, h1] = rgbToOklch(hexToRgb(hexOf(from)));
  const [l2, c2, h2Own] = rgbToOklch(hexToRgb(hexOf(to)));
  // A turned tint keeps the colour's lightness and chroma and is not mapped into the gamut before
  // the mix, as CSS's relative colour (oklch(from ... calc(h + turn))) is not.
  const h2 = h2Own + turn;
  const ab = (c: number, h: number) =>
    [c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)] as const;
  const [a1, b1] = ab(c1, h1);
  const [a2, b2] = ab(c2, h2);
  const a = a1 + (a2 - a1) * share;
  const b = b1 + (b2 - b1) * share;
  const c = Math.hypot(a, b);
  const h = c < 0.0001 ? 0 : ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  return gamutMap([l1 + (l2 - l1) * share, c, h]);
}

/** The text that reads best on a color. */
const bestText = (bg: string) =>
  contrast(LIGHT_TEXT, hexOf(bg)) >= contrast(DARK_TEXT, hexOf(bg)) ? LIGHT_TEXT : DARK_TEXT;

/** A color on `bg` moved towards `towardsColor` until it reads at `ratio`. */
function readable(color: string, bg: string, towardsColor: string, ratio: number): string {
  let out = color;
  for (let i = 0; i < 40 && contrast(hexOf(out), hexOf(bg)) < ratio; i++)
    out = towards(out, towardsColor, 0.1);
  return out;
}

/** The surfaces text sits on: the page, a card, the muted surface and a strong band's paper. */
export const textSurfaces = (tokens: Tokens): string[] => [
  tokens.background,
  tokens.card,
  tokens.muted,
  towards(tokens.muted, tokens.foreground, 0.12),
];

/**
 * The primary as text (an eyebrow, a link, an active tab), read at 4.5:1 on every surface text
 * sits on: the page, a card, the muted surface and a strong band (a step further from the page).
 * A theme's primary is made for a button with its own text on it; as text on the page it can
 * fall short (halftone's red, 3.2:1 on its paper; T975). Moved towards the text color until it
 * reads; the primary itself, for buttons and bands, stays the theme's.
 */
export function primaryText(tokens: Tokens): string {
  const surfaces = textSurfaces(tokens);
  const reads = (color: string) => surfaces.every((s) => contrast(hexOf(color), hexOf(s)) >= 4.5);
  let out = tokens.primary;
  for (let i = 0; i < 40 && !reads(out); i++) out = towards(out, tokens.foreground, 0.1);
  // Never reached (a theme whose text itself falls short on a strong band): the text color.
  return reads(out) ? out : tokens.foreground;
}

/** A hue-rotated color of the same lightness and chroma. */
function rotate(color: string, degrees: number): string {
  const [l, c, h] = rgbToOklch(hexToRgb(hexOf(color)));
  return gamutMap([l, Math.max(c, 0.08), (h + degrees) % 360]);
}

/**
 * Every token from the ones given, the way a brand color derives its colors: the "-foreground"
 * of a color is the text that reads on it, muted and secondary step the background towards
 * the foreground, borders a step further, the accent tints the background with the primary,
 * and the charts spread around the primary's hue.
 */
export function deriveTokens(
  given: Partial<Tokens> & Pick<Tokens, "background" | "foreground" | "primary">,
  mode: Mode,
): Tokens {
  const dark = mode === "dark";
  const { background, foreground, primary } = given;
  const card = given.card ?? (dark ? towards(background, foreground, 0.05) : LIGHT_TEXT);
  const muted = given.muted ?? towards(background, foreground, 0.06);
  const accent =
    given.accent ?? readable(towards(background, primary, 0.14), foreground, background, 4.5);
  const destructive = given.destructive ?? (dark ? "#f08a80" : "#b42318");
  const success = given.success ?? (dark ? "#7fd39a" : "#1e6b3a");
  const warning = given.warning ?? (dark ? "#f2c66d" : "#8a5a00");
  const t: Tokens = {
    background,
    foreground,
    card,
    "card-foreground": given["card-foreground"] ?? foreground,
    primary,
    "primary-foreground": given["primary-foreground"] ?? bestText(primary),
    secondary: given.secondary ?? towards(background, foreground, 0.08),
    "secondary-foreground": given["secondary-foreground"] ?? foreground,
    muted,
    "muted-foreground":
      given["muted-foreground"] ??
      readable(towards(foreground, background, 0.35), muted, foreground, 4.5),
    accent,
    "accent-foreground": given["accent-foreground"] ?? foreground,
    border: given.border ?? towards(background, foreground, 0.3),
    // A field's edge at 3:1 on the card and the page (WCAG 1.4.11): a theme's quiet border, made
    // for dividers, would leave its fields unseen; an input the theme names stays as it is.
    input:
      given.input ??
      readable(
        readable(
          given.border ?? towards(background, foreground, 0.3),
          card,
          given["card-foreground"] ?? foreground,
          3,
        ),
        background,
        foreground,
        3,
      ),
    // The primary, or for a bright one a step towards the card's text, so the focus ring shows.
    ring: given.ring ?? readable(primary, card, given["card-foreground"] ?? foreground, 3),
    sidebar: given.sidebar ?? card,
    "sidebar-foreground": given["sidebar-foreground"] ?? foreground,
    destructive,
    "destructive-foreground": given["destructive-foreground"] ?? bestText(destructive),
    success,
    "success-foreground": given["success-foreground"] ?? bestText(success),
    warning,
    "warning-foreground": given["warning-foreground"] ?? bestText(warning),
    "chart-1": given["chart-1"] ?? primary,
    "chart-2": given["chart-2"] ?? rotate(primary, 60),
    "chart-3": given["chart-3"] ?? rotate(primary, 130),
    "chart-4": given["chart-4"] ?? rotate(primary, 200),
    "chart-5": given["chart-5"] ?? rotate(primary, 280),
  };
  return t;
}

/**
 * The other mode's colours from one mode's (docs/design/look-breadth.md; the lab's button, and
 * the import of a catalog's one-palette materials): the same hues, the lightness turned over
 * (light paper becomes deep paper of the same tint, ink becomes pale ink), the primary moved
 * until it reads on the new background and its own text reads on it; the rest derives as a
 * theme's does. The result reads by the same floor a theme file is checked against.
 */
export function oppositeMode(tokens: Tokens, from: Mode): Tokens {
  const to: Mode = from === "light" ? "dark" : "light";
  // A colour at a lightness, its chroma capped, in the hue of another when that one has a hue
  // (a neutral paper's hue is noise, so a tinted ink keeps its own then).
  const tinted = (hex: string, lightness: number, chromaCap: number, hueOf = hex) => {
    const [, c, own] = rgbToOklch(hexToRgb(hexOf(hex)));
    const [, c2, h2] = rgbToOklch(hexToRgb(hexOf(hueOf)));
    return gamutMap([lightness, Math.min(c, chromaCap), c2 >= 0.01 ? h2 : own]);
  };
  const [bgL] = rgbToOklch(hexToRgb(hexOf(tokens.background)));
  const [fgL] = rgbToOklch(hexToRgb(hexOf(tokens.foreground)));
  // Paper at 0.90 to 1.0 turns to paper at 0.13 to 0.26, a paler page giving a deeper one; back
  // the same way. Ink at 0.1 to 0.35 turns to ink at 0.9 to 0.96, and the ink takes the paper's
  // tint, so the surfaces derived between them stay one family.
  const background =
    to === "dark"
      ? tinted(tokens.background, clamp(0.17 + (0.97 - bgL) * 0.6, 0.13, 0.26), 0.035)
      : tinted(tokens.background, clamp(0.97 - (bgL - 0.17) * 0.5, 0.9, 0.99), 0.03);
  const foreground =
    to === "dark"
      ? tinted(tokens.foreground, clamp(0.96 - (fgL - 0.15) * 0.25, 0.88, 0.96), 0.02, background)
      : tinted(tokens.foreground, clamp(0.2 + (0.96 - fgL) * 0.5, 0.16, 0.32), 0.03, background);
  // The primary keeps its hue; it moves towards the new mode's text colour until it shows on
  // the background (3:1) and its own text reads on it (4.5:1).
  const away = to === "dark" ? LIGHT_TEXT : DARK_TEXT;
  let primary = readable(hexOf(tokens.primary), background, away, 3);
  for (let i = 0; i < 40 && contrast(bestText(primary), primary) < 4.5; i++)
    primary = towards(primary, away, 0.1);
  // A primary no step could settle (none so far) becomes the mode's text colour itself.
  if (contrast(bestText(primary), primary) < 4.5) primary = away;
  return deriveTokens({ background, foreground, primary }, to);
}

/**
 * A theme with a background color of the owner's (smithable.ux.yml's `theme.background`): in
 * light mode a pale wash of it, in dark mode a deep one of the same hue, quiet enough for text,
 * with the colors that sit on the background derived again (cards, muted, borders, accent) and
 * the primary, the states and the charts kept. Undefined when the result would not read.
 */
export function withBackground(theme: ThemeIR, color: string): ThemeIR | undefined {
  const [, c, h] = rgbToOklch(hexToRgb(hexOf(color)));
  const chroma = Math.min(c, theme.chroma, 0.045);
  const mode = (m: Mode): Tokens => {
    const own = theme[m];
    const background = gamutMap([m === "dark" ? 0.17 : 0.965, chroma, h]);
    // The theme's text when it still reads, else the text that does.
    const foreground =
      contrast(hexOf(own.foreground), background) >= 7 ? own.foreground : bestText(background);
    return deriveTokens(
      {
        background,
        foreground,
        primary: own.primary,
        "primary-foreground": own["primary-foreground"],
        ring: own.ring,
        destructive: own.destructive,
        "destructive-foreground": own["destructive-foreground"],
        success: own.success,
        "success-foreground": own["success-foreground"],
        warning: own.warning,
        "warning-foreground": own["warning-foreground"],
        "chart-1": own["chart-1"],
        "chart-2": own["chart-2"],
        "chart-3": own["chart-3"],
        "chart-4": own["chart-4"],
        "chart-5": own["chart-5"],
      },
      m,
    );
  };
  const out = { ...theme, light: mode("light"), dark: mode("dark") };
  return checkContrast(out.light).length || checkContrast(out.dark).length ? undefined : out;
}

/** The pairs the kit puts together and the ratio each needs. */
const PAIRS: [text: TokenName, on: TokenName, ratio: number][] = [
  ["foreground", "background", 4.5],
  ["card-foreground", "card", 4.5],
  ["primary-foreground", "primary", 4.5],
  ["secondary-foreground", "secondary", 4.5],
  ["muted-foreground", "muted", 4.5],
  ["muted-foreground", "card", 4.5],
  ["accent-foreground", "accent", 4.5],
  ["sidebar-foreground", "sidebar", 4.5],
  ["destructive-foreground", "destructive", 4.5],
  ["success-foreground", "success", 4.5],
  ["warning-foreground", "warning", 4.5],
  ["ring", "card", 3],
  ["input", "card", 3],
  ["input", "background", 3],
];

/** The pairs that may not read: the text's colour, the one it is on, their ratio and the one needed. */
export function lowContrast(
  tokens: Tokens,
): { text: TokenName; on: TokenName; got: number; needed: number }[] {
  return PAIRS.flatMap(([text, on, needed]) => {
    const got = contrast(hexOf(tokens[text]), hexOf(tokens[on]));
    return got < needed ? [{ text, on, got, needed }] : [];
  });
}

/** Where each colour pair is used, in words a non-designer knows (no colour names, no ratios). */
const WHERE: Partial<Record<TokenName, string>> = {
  background: "the text on the page",
  card: "the text on cards",
  primary: "the text on the main buttons",
  secondary: "the text on the other buttons",
  muted: "the quieter text, such as hints and dates,",
  accent: "the text on highlighted rows and menu items",
  sidebar: "the text in the side menu",
  destructive: "the text on delete buttons",
  success: "the text on the green badges",
  warning: "the text on the warning badges",
};

/**
 * What may be hard to read in a mode, one plain sentence each (no colour names, no ratios):
 * what the theme lab, the CLI and addTheme say, as a warning. Pairs on the same colour share one.
 */
export function hardToRead(tokens: Tokens, mode: "light" | "dark"): string[] {
  return [
    ...new Set(
      lowContrast(tokens).map(({ text, on }) =>
        text === "input"
          ? `In ${mode} mode, the edges of form fields may be hard to see.`
          : text === "ring"
            ? `In ${mode} mode, the outline that shows where you are typing may be hard to see.`
            : `In ${mode} mode, ${WHERE[on] ?? "some text"} may be hard to read.`,
      ),
    ),
  ];
}

/**
 * The pairs a landing section's band puts together (the kit's styles.css): on a muted band the
 * page's text, its muted text and the primary as text (eyebrows, links) on the muted surface; on an inverse band the background's color
 * as text on the foreground's; on a primary band the primary's own text color on it. Inside a band
 * every text, card and button takes the band's colors, so these are the ones that must read.
 */
const BAND_PAIRS: Record<string, [text: TokenName, on: TokenName][]> = {
  muted: [
    ["foreground", "muted"],
    ["muted-foreground", "muted"],
    ["primary", "muted"],
  ],
  inverse: [["background", "foreground"]],
  primary: [["primary-foreground", "primary"]],
};

/**
 * A field's text that would not read where its wash is strongest (under 4.5:1): the primary mixed
 * into the surface the text stands on at the look's envelope share (look-plugins.ts), the page's
 * own on the light tone (a plain hero, a call to action; the kit draws muted and primary text in
 * it as the page's text), an inverse band's on the dark one (its text the background's color).
 * Buttons keep their own surface on a field, so their labels are the theme's own pair, not
 * checked here.
 */
export function fieldLowContrast(
  tokens: Tokens,
  tone: "light" | "dark",
  share: number,
  /** A look that turns the primary's hue (soft-pools): each turned tint is checked as well. */
  turns: readonly number[] = [],
): { text: TokenName; got: number }[] {
  const surface = hexOf(tone === "light" ? tokens.background : tokens.foreground);
  const pools = [0, ...turns].map((turn) => towards(surface, tokens.primary, share, turn));
  // Pools that overlap, and that fade out into the surface, mix in sRGB: every pair of the
  // surface and the pools at a quarter, a half and three quarters, and the pools' middle, is
  // checked as well (a mix of colours of the same lightness can be darker or lighter than each).
  const mix = (a: string, b: string, t: number) =>
    rgbToHex(hexToRgb(a).map((v, i) => v + ((hexToRgb(b)[i] ?? 0) - v) * t) as Rgb);
  const colors = [...pools];
  if (turns.length) {
    const all = [surface, ...pools];
    for (const [i, a] of all.entries())
      for (const b of all.slice(i + 1))
        for (const t of [0.25, 0.5, 0.75]) colors.push(mix(a, b, t));
    const rgbs = pools.map((p) => hexToRgb(p));
    colors.push(
      rgbToHex(
        [0, 1, 2].map((i) => rgbs.reduce((sum, p) => sum + (p[i] ?? 0), 0) / rgbs.length) as Rgb,
      ),
    );
  }
  const texts: TokenName[] = tone === "light" ? ["foreground"] : ["background"];
  return texts.flatMap((text) => {
    const got = Math.min(...colors.map((c) => contrast(hexOf(tokens[text]), c)));
    return got < 4.5 ? [{ text, got }] : [];
  });
}

/**
 * The colours of a washed field (look-plugins.ts): its surface and the text on it. Light mode, the
 * primary and its own text colour (a cover hero's brand wash); dark mode, 35% of the primary over
 * the page's background (the primary is a light one there) and the page's own text. The kit's
 * hero-shapes.css says the same.
 */
export function washColors(
  tokens: Tokens,
  mode: "light" | "dark",
): { field: string; text: string } {
  return mode === "light"
    ? { field: hexOf(tokens.primary), text: hexOf(tokens["primary-foreground"]) }
    : {
        field: towards(hexOf(tokens.background), hexOf(tokens.primary), 0.35),
        text: hexOf(tokens.foreground),
      };
}

/**
 * A washed field's text that would not read (under 4.5:1) where its shapes come closest to it: the
 * field mixed towards the text colour by the look's envelope share, the most any shape tint is
 * under the text's last edge (the shapes begin past it, and are masked to that share below it).
 */
export function washLowContrast(
  tokens: Tokens,
  mode: "light" | "dark",
  share: number,
): { text: TokenName; got: number }[] {
  const { field, text } = washColors(tokens, mode);
  const got = Math.min(contrast(text, field), contrast(text, towards(field, text, share)));
  return got < 4.5 ? [{ text: mode === "light" ? "primary-foreground" : "foreground", got }] : [];
}

/** The share of the primary the brand wash keeps; the rest is the color opposite the text's (the kit's styles.css, [data-wash="brand"], says the same). */
export const BRAND_WASH_KEEP = 0.4;

/**
 * A cover or photo hero's brand wash (the kit's styles.css [data-wash="brand"]; T4206): the primary
 * (in dark mode 35% of it over the page's background) moved away from the text's color, the
 * primary's own in light mode and the page's in dark mode, by the share it does not keep, so that
 * the text reads on it whatever picture lies under it.
 */
export function brandWashColor(
  tokens: Tokens,
  mode: "light" | "dark",
): { wash: string; text: string } {
  const { field, text } = washColors(tokens, mode);
  const opposite = gamutMap([1 - rgbToOklch(hexToRgb(text))[0], 0, 0]);
  return { wash: towards(opposite, field, BRAND_WASH_KEEP), text };
}

/**
 * How strong the brand wash (brandWashColor) must be under the text for the text to read at 4.5:1,
 * with a little to spare, over the worst picture: a white one and a black one. The weakest such
 * strength in steps of 0.02, never under a half (a wash that shows) and one at most.
 */
export function brandWashStrength(tokens: Tokens, mode: "light" | "dark"): number {
  const { wash, text } = brandWashColor(tokens, mode);
  const reads = (strength: number) =>
    ["#ffffff", "#000000"].every(
      (picture) => contrast(text, over(wash, picture, strength)) >= 4.55,
    );
  for (let strength = 0.5; strength < 1; strength += 0.02)
    if (reads(strength)) return Math.round(strength * 100) / 100;
  return 1;
}

/**
 * How strong a hero's paper wash (the kit's styles.css, [data-wash="paper"]) must be: the page's
 * background under the page's text, which reads at 4.5:1, with a little to spare, over a white and
 * a black picture. Never under 0.92: weaker, the picture shows as a ghost behind the words.
 */
export function paperWashStrength(tokens: Tokens): number {
  const [wash, text] = [hexOf(tokens.background), hexOf(tokens.foreground)];
  const reads = (strength: number) =>
    ["#ffffff", "#000000"].every(
      (picture) => contrast(text, over(wash, picture, strength)) >= 4.55,
    );
  for (let strength = 0.92; strength < 1; strength += 0.02)
    if (reads(strength)) return Math.round(strength * 100) / 100;
  return 1;
}

/**
 * Text on a glass card that would not read (under 4.5:1): the card's tint at the look's least
 * opacity over the worst surface behind it. On no band or a muted one, the page, the muted surface
 * and, in a theme of strong bands, a step further; on an inverse or primary band, its surface, with
 * the band's card (8% of its text) and its text, as the kit draws them.
 */
export function cardsLowContrast(
  tokens: Tokens,
  band: string,
  opacity: number,
  strongBands = false,
): { text: string; got: number }[] {
  const surface =
    band === "inverse" ? tokens.foreground : band === "primary" ? tokens.primary : undefined;
  const ink =
    band === "inverse"
      ? tokens.background
      : band === "primary"
        ? tokens["primary-foreground"]
        : undefined;
  const behind =
    surface !== undefined
      ? [surface]
      : [
          tokens.background,
          tokens.muted,
          ...(strongBands ? [towards(tokens.muted, tokens.foreground, 0.12)] : []),
        ];
  const card = surface && ink ? towards(surface, ink, 0.08) : hexOf(tokens.card);
  const texts: [string, string][] = ink
    ? [["band text", ink]]
    : [
        ["card-foreground", tokens["card-foreground"]],
        ["muted-foreground", tokens["muted-foreground"]],
      ];
  return texts.flatMap(([text, color]) => {
    const got = Math.min(
      ...behind.map((b) => contrast(hexOf(color), over(hexOf(card), hexOf(b), opacity))),
      // The opaque card that stands in for the glass under reduced transparency.
      contrast(hexOf(color), hexOf(card)),
    );
    return got < 4.5 ? [{ text, got }] : [];
  });
}

/**
 * The header's text on its glass bar (the card's colour at the look's opacity) over black and
 * white, under 4.5:1: the page's text and a floating bar's card text. On glass the current menu
 * link is drawn in the bar's text colour, underlined (bar.css), since no primary reads over both.
 */
export function barLowContrast(
  tokens: Tokens,
  shape: number | SurfaceEnvelope,
): { text: string; got: number }[] {
  const envelope = typeof shape === "number" ? { opacity: shape } : shape;
  const pairs = envelope.pairs ?? [
    ["card", "foreground"],
    ["card", "card-foreground"],
  ];
  const named = tokens as Record<string, string>;
  return pairs.flatMap(([surface, text]) => {
    const color = hexOf(named[text] ?? "");
    const base = hexOf(named[surface] ?? "");
    const grounds = [
      ...(envelope.opacity >= 1
        ? []
        : ["#000000", "#ffffff"].map((b) => over(base, b, envelope.opacity))),
      // The opaque bar under reduced transparency, or the bar itself when it is opaque.
      base,
    ];
    // A wash of the primary, of the accent, and of both where they meet, at their strongest.
    const washed = envelope.wash
      ? grounds.flatMap((g) => {
          const p = towards(g, tokens.primary, envelope.wash ?? 0);
          return [
            g,
            p,
            towards(g, tokens.accent, envelope.wash ?? 0),
            towards(p, tokens.accent, envelope.wash ?? 0),
          ];
        })
      : grounds;
    const got = Math.min(...washed.map((ground) => contrast(color, ground)));
    return got < 4.5 ? [{ text: text as string, got }] : [];
  });
}

/**
 * The workspace menu's text on its tone's surface (T4299), in a mode, under 4.5:1: plain is the
 * page, soft the page with 8% of the primary, contrast the text colour as the surface (in dark
 * mode a step below the page). The same formulas as the kit's CSS (themes.ts).
 */
export function menuToneLowContrast(tokens: Tokens, tone: string, mode: Mode): number | undefined {
  // match draws nothing of its own: it is the menu as the theme has it.
  if (tone === "match") return undefined;
  const ink = hexOf(tokens.foreground);
  const page = hexOf(tokens.background);
  const surface =
    tone === "soft"
      ? hexOf(towards(page, tokens.primary, 0.08))
      : tone === "contrast"
        ? mode === "light"
          ? ink
          : hexOf(towards(page, "#000000", 0.4))
        : page;
  const text = tone === "contrast" && mode === "light" ? page : ink;
  const got = contrast(text, surface);
  return got < 4.5 ? got : undefined;
}

/** A band's text that would not read on its surface (under 4.5:1), as lowContrast says it. */
export function bandLowContrast(
  tokens: Tokens,
  band: string,
): { text: TokenName; on: TokenName; got: number; needed: number }[] {
  return (BAND_PAIRS[band] ?? []).flatMap(([text, on]) => {
    const got = contrast(hexOf(tokens[text]), hexOf(tokens[on]));
    return got < 4.5 ? [{ text, on, got, needed: 4.5 }] : [];
  });
}

/** What does not read, as sentences naming the pair and its ratio; empty when all is well. */
export function checkContrast(tokens: Tokens): string[] {
  // Rounded down, so a ratio just under the one needed never reads as reaching it ("4.5 needs 4.5").
  return lowContrast(tokens).map(
    ({ text, on, got, needed }) =>
      `${text} on ${on} is ${(Math.floor(got * 10) / 10).toFixed(1)}:1; it needs ${needed}:1 to read.`,
  );
}

/**
 * A theme's picture, drawn from its tokens: light and dark halves with the background, a
 * card, a heading, a line of muted text, a primary button and a success badge, in the
 * theme's font and radius. The same for a built-in and a project theme, so nobody draws one.
 */
export function themeThumbnail(theme: ThemeIR): string {
  const half = (tokens: Tokens, x: number) => {
    const r = Number.parseFloat(theme.radius) * (theme.radius.endsWith("rem") ? 16 : 1);
    const radius = Math.min(r, 10);
    return `<g transform="translate(${x} 0)">
  <rect width="160" height="100" fill="${hexOf(tokens.background)}"/>
  <rect x="14" y="14" width="132" height="72" rx="${radius}" fill="${hexOf(tokens.card)}" stroke="${hexOf(tokens.border)}"/>
  <text x="26" y="36" font-family="${theme.font}, sans-serif" font-size="12" font-weight="700" fill="${hexOf(tokens["card-foreground"])}">${theme.name.replace(/-/g, " ")}</text>
  <rect x="26" y="44" width="80" height="5" rx="2.5" fill="${hexOf(tokens["muted-foreground"])}" opacity="0.6"/>
  <rect x="26" y="60" width="52" height="16" rx="${Math.min(radius, 8)}" fill="${hexOf(tokens.primary)}"/>
  <rect x="34" y="66" width="36" height="4" rx="2" fill="${hexOf(tokens["primary-foreground"])}"/>
  <rect x="88" y="62" width="40" height="12" rx="6" fill="${hexOf(tokens.success)}"/>
  <rect x="96" y="66" width="24" height="4" rx="2" fill="${hexOf(tokens["success-foreground"])}"/>
</g>`;
  };
  return `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="100" viewBox="0 0 320 100" role="img" aria-label="The ${theme.name} theme in light and dark mode">
${half(theme.light, 0)}
${half(theme.dark, 160)}
</svg>
`;
}

/** The theme's colors in one mode as written, with a brand color's changes on top when given. */
export function tokensOf(theme: ThemeIR, mode: Mode, over: Partial<Tokens> = {}): Tokens {
  const out = {} as Tokens;
  for (const name of Object.keys(theme[mode]) as TokenName[])
    out[name] = over[name] ?? theme[mode][name];
  return out;
}

/**
 * The themes Smithable ships: the four from the design delivery's tokens, then the theme
 * library's, read with the parser and the checks a project's own theme gets. Each is parsed
 * when first asked for: parsing them all costs tens of milliseconds on every import of core.
 */
const galleryRank = new Map<string, number>(PICKED_THEME_NAMES.map((name, i) => [name, i]));
const BUILT_IN_NAMES: readonly string[] = [
  ...Object.keys(PRESET_TOKENS),
  ...Object.keys(THEME_LIBRARY),
].sort(
  (a, b) => (galleryRank.get(a) ?? galleryRank.size) - (galleryRank.get(b) ?? galleryRank.size),
);
const parsedBuiltIns = new Map<string, ThemeIR>();

function builtInTheme(name: string): ThemeIR | undefined {
  const known = parsedBuiltIns.get(name);
  if (known) return known;
  let theme: ThemeIR;
  if (Object.hasOwn(PRESET_TOKENS, name)) {
    const preset = name as keyof typeof PRESET_TOKENS;
    theme = {
      name,
      source: "built-in",
      ...FOUNDATIONS[preset],
      modes: "both",
      light: { ...PRESET_TOKENS[preset].light },
      dark: { ...PRESET_TOKENS[preset].dark },
    };
  } else if (Object.hasOwn(THEME_LIBRARY, name)) {
    const parsed = parseTheme({ path: `themes/${name}.yml`, text: THEME_LIBRARY[name] as string });
    if (!parsed.theme)
      throw new Error(
        `The built-in theme "${name}" is not valid: ${parsed.diagnostics.map((d) => d.message).join(" ")}`,
      );
    theme = { ...parsed.theme, source: "built-in" };
  } else return undefined;
  parsedBuiltIns.set(name, theme);
  return theme;
}

let allBuiltIns: readonly ThemeIR[] | undefined;
/** Every built-in theme, in the gallery's order. */
export function builtInThemes(): readonly ThemeIR[] {
  allBuiltIns ??= BUILT_IN_NAMES.map((name) => builtInTheme(name) as ThemeIR);
  return allBuiltIns;
}
