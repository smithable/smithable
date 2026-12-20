// The look plugins (docs/design/look-plugins.md §3.1): each kind of richer look, the slot it may
// be chosen in, its named looks and their envelopes. Pure data, shared by the ux file's parser,
// the theme defaults, the operations and the adapter (which owns each plugin's files).

/** Where a look may be chosen: behind a section, a section's cards, the header, a page's backdrop. */
export const LOOK_SLOTS = ["field", "cards", "header", "backdrop"] as const;
export type LookSlot = (typeof LOOK_SLOTS)[number];

/**
 * A field look's envelope: the most of the theme's primary it mixes into the surface behind text,
 * at its strongest point and every moment of its motion. `light` on the page's own surface (a
 * plain hero, a call to action), `dark` on an inverse band's. Core checks the text there at that share.
 */
export interface LookEnvelope {
  light: number;
  dark: number;
  /** Without the extra streaks confined to the site frame. */
  darkOutsideSite?: number;
}

/**
 * A glass look's envelope (cards, header): the least opacity of its tint over what is behind it.
 * Core checks its text on the tint at that opacity over the worst that can be behind.
 */
export interface SurfaceEnvelope {
  opacity: number;
  /**
   * The most of the primary and then of the accent a bar's decoration mixes into its surface
   * (own design): core reads the text on the surface with both at that share.
   */
  wash?: number;
  /**
   * The (surface, text) token pairs a bar's text is read on, when not the card's own: a flat tint
   * is the muted surface, flat contrast the foreground's with the background's text.
   */
  pairs?: readonly (readonly [string, string])[];
}

export interface LookPlugin {
  /** The plugin's name; the adapter keys its files by it. */
  name: string;
  slot: LookSlot;
  /**
   * Its named looks, the words a ux file or a theme's defaults say: a field's envelope is light
   * and dark, a glass slot's a least opacity.
   */
  looks: Record<string, { envelope: LookEnvelope | SurfaceEnvelope }>;
  /** What it shows with reduced motion, and in the first paint and the screenshots. */
  still: string;
  /** A field only this section kind takes (a plain hero): refused on another, skipped where inherited. */
  onlyOn?: string;
  /** A field look that turns the primary's hue by these degrees for its other tints (the kit's CSS says the same). */
  turns?: readonly number[];
  /** A field that never moves: the page's foot stays flat for it (the fade belongs to a moving field). */
  fixed?: boolean;
  /**
   * A field that fills its section with the primary (a tint of it over the page's surface in dark
   * mode) and sets its text in the primary's own text colour, as a cover hero's brand wash does:
   * the envelope is the most its shapes mix towards that text colour where the text stands, and
   * core checks the text on that (washLowContrast). Its looks are named `shapes-…`: the kit says
   * the same, by the name, where it draws the section.
   */
  washed?: boolean;
}

/** The registry. A look's name is unique across every plugin, and `none` is no look's name. */
export const LOOK_PLUGINS: readonly LookPlugin[] = [
  {
    // Two soft washes of the primary, off centre: the light one on the page's surface, a darker
    // one with two still streaks on an inverse band. A hero's drifts in once, or loops when lively.
    // Dark: the wash's 35%, with a streak's 22% over it where they cross, is about half.
    name: "aurora",
    slot: "field",
    looks: { aurora: { envelope: { light: 0.15, dark: 0.5, darkOutsideSite: 0.35 } } },
    still: "the two washes where they settle",
  },
  {
    // Rays of light fanning from above the section's corner, swaying slowly; soft or bold.
    name: "rays",
    slot: "field",
    looks: {
      "rays-soft": { envelope: { light: 0.12, dark: 0.3 } },
      "rays-bold": { envelope: { light: 0.22, dark: 0.45 } },
    },
    still: "the rays at rest, fanned straight down from their source",
  },
  {
    // Three large, soft pools of the primary and its hue turned each way, behind the top of a page
    // (a plain hero) and the header over it, fading to nothing at their edges; still. The pools
    // composite over the page's surface, so the colour is at most 15% of a tint: the envelope.
    // Only on a plain hero: a page-level choice is one top treatment, never a wash per section.
    name: "soft-pools",
    slot: "field",
    onlyOn: "hero",
    turns: [55, -55],
    fixed: true,
    looks: { "soft-pools": { envelope: { light: 0.15, dark: 0.15 } } },
    still: "the same: the pools do not move",
  },
  {
    // Large, calm shapes in tints of the primary across a plain hero's whole width, behind its
    // headline (T4144): CSS only, drawn from the theme's own tokens, so a colour change follows.
    // The field is the primary, softer in dark mode, with the text in its own colour on it. The
    // shapes begin where the text column ends, on a wide screen to its right and on a phone below
    // everything, and mix towards the text colour: no text stands on one. The envelope is the
    // sliver of headroom at the column's edge, a tint at most 2% of the way to the text colour.
    name: "hero-shapes",
    slot: "field",
    onlyOn: "hero",
    fixed: true,
    washed: true,
    looks: {
      "shapes-horizon": { envelope: { light: 0.02, dark: 0.02 } },
      "shapes-slopes": { envelope: { light: 0.02, dark: 0.02 } },
      "shapes-fan": { envelope: { light: 0.02, dark: 0.02 } },
    },
    still: "the same: the shapes do not move",
  },
  {
    // A card of tinted glass: what is behind shows through, blurred, under a hairline edge and a
    // layered shadow in the card's tint. Frosted is the theme's glass; clear tints less.
    name: "glass",
    slot: "cards",
    looks: {
      "glass-frosted": { envelope: { opacity: 0.65 } },
      "glass-clear": { envelope: { opacity: 0.5 } },
    },
    still: "the same: glass does not move",
  },
  {
    // The header's bar: glass across the top with the page showing through it (translucent), the
    // theme's card with two static washes of its primary and accent (own-design, and over glass
    // translucent-own), the page's own surface with a line, the card on scroll (seamless-line),
    // a muted or an inverse flat surface (flat-tint, flat-contrast), or a rounded bar of glass
    // inset from the edges (floating-glass). Anything can scroll under the glass ones.
    name: "bar",
    slot: "header",
    looks: {
      translucent: { envelope: { opacity: 0.85 } },
      "own-design": { envelope: { opacity: 1, wash: 0.2 } },
      "seamless-line": {
        envelope: {
          opacity: 1,
          pairs: [
            ["background", "foreground"],
            ["card", "foreground"],
            ["card", "card-foreground"],
          ],
        },
      },
      // At 85% and a fifth, squeeze and notebook in dark mode do not read (T4211): 95%, a sixth.
      "translucent-own": { envelope: { opacity: 0.95, wash: 0.16 } },
      "flat-tint": { envelope: { opacity: 1, pairs: [["muted", "foreground"]] } },
      "flat-contrast": { envelope: { opacity: 1, pairs: [["foreground", "background"]] } },
      "floating-glass": { envelope: { opacity: 0.85 } },
    },
    still: "the same: the bar does not move",
  },
];

/** A named look and the plugin it comes from, by its name. */
export function lookNamed(
  name: string,
): { plugin: LookPlugin; envelope: LookEnvelope | SurfaceEnvelope } | undefined {
  for (const plugin of LOOK_PLUGINS) {
    const look = Object.hasOwn(plugin.looks, name) ? plugin.looks[name] : undefined;
    if (look) return { plugin, envelope: look.envelope };
  }
  return undefined;
}

/** The named looks of a slot, in the registry's order. */
export function slotLooks(slot: LookSlot): string[] {
  return LOOK_PLUGINS.filter((p) => p.slot === slot).flatMap((p) => Object.keys(p.looks));
}

/** The one section kind a field look is for, when it has one (a look of another slot: none). */
export function fieldOnlyOn(name: string): string | undefined {
  return lookNamed(name)?.plugin.onlyOn;
}

/** The degrees a field look turns the primary's hue by for its other tints (none: only the primary). */
export function fieldTurns(name: string): readonly number[] {
  return lookNamed(name)?.plugin.turns ?? [];
}

/** Whether a field look fills its section with the primary and sets the text on that (washed). */
export function fieldWashed(name: string): boolean {
  return lookNamed(name)?.plugin.washed === true;
}

/** A field look's envelope, by its name (none for a look of another slot). */
export function fieldEnvelope(name: string): LookEnvelope | undefined {
  const envelope = lookNamed(name)?.envelope;
  return envelope && "light" in envelope ? envelope : undefined;
}

/** A glass look's least opacity, by its name (none for a field look). */
export function glassOpacity(name: string): number | undefined {
  const envelope = lookNamed(name)?.envelope;
  return envelope && "opacity" in envelope ? envelope.opacity : undefined;
}

/** A header look's envelope, by its name (none for a look of another slot). */
export function barEnvelope(name: string): SurfaceEnvelope | undefined {
  const found = lookNamed(name);
  return found?.plugin.slot === "header" && "opacity" in found.envelope
    ? found.envelope
    : undefined;
}

/** The washed field looks (the hero's shapes), by name, in the registry's order. */
export const SHAPE_LOOKS: readonly string[] = LOOK_PLUGINS.filter((p) => p.washed).flatMap((p) =>
  Object.keys(p.looks),
);

/** A section's field: none, or a field look by name. */
export const FIELD_LOOKS = ["none", ...slotLooks("field")] as const;
/** A section's or a page's cards: none (the theme's own card, opaque), or a cards look by name. */
export const CARDS_LOOKS = ["none", ...slotLooks("cards")] as const;
/** A landing page's header's material: none (its own surface), or a header look by name. */
export const HEADER_MATERIALS = ["none", ...slotLooks("header")] as const;
