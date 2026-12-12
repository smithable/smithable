// The look plugins (docs/design/look-plugins.md §3.1): each kind of richer look, the slot it may
// be chosen in, its named looks and their envelopes. Pure data, shared by the ux file's parser,
// the theme defaults, the operations and the adapter (which owns each plugin's files).

/** Where a look may be chosen: behind a section, a section's cards, the header, a page's backdrop. */
export const LOOK_SLOTS = ["field", "cards", "header", "backdrop"] as const;
export type LookSlot = (typeof LOOK_SLOTS)[number];

/**
 * A look's envelope: the most of the theme's primary it mixes into the surface behind text, at
 * its strongest point and every moment of its motion. `light` on the page's own surface (a plain
 * hero, a call to action), `dark` on an inverse band's. Core checks the text there at that share.
 */
export interface LookEnvelope {
  light: number;
  dark: number;
}

export interface LookPlugin {
  /** The plugin's name; the adapter keys its files by it. */
  name: string;
  slot: LookSlot;
  /** Its named looks, the words a ux file or a theme's defaults say. */
  looks: Record<string, { envelope: LookEnvelope }>;
  /** What it shows with reduced motion, and in the first paint and the screenshots. */
  still: string;
}

/** The registry. A look's name is unique across every plugin, and `none` is no look's name. */
export const LOOK_PLUGINS: readonly LookPlugin[] = [
  {
    // Two soft washes of the primary, off centre: the light one on the page's surface, a darker
    // one with two still streaks on an inverse band. A hero's drifts in once, or loops when lively.
    // Dark: the wash's 35%, with a streak's 22% over it where they cross, is about half.
    name: "aurora",
    slot: "field",
    looks: { aurora: { envelope: { light: 0.15, dark: 0.5 } } },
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
];

/** A named look and the plugin it comes from, by its name. */
export function lookNamed(
  name: string,
): { plugin: LookPlugin; envelope: LookEnvelope } | undefined {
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

/** A section's field: none, or a field look by name. */
export const FIELD_LOOKS = ["none", ...slotLooks("field")] as const;
