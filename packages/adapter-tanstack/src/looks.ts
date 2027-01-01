// The look plugins' files in an app (docs/design/look-plugins.md §3.1): each plugin's stylesheet
// in the kit, only when a look the app uses needs it, imported by src/looks.css in the
// registry's order. An app that uses no look gets an empty src/looks.css and no plugin file.
import {
  type DrawingIR,
  LOOK_PLUGINS,
  lookNamed,
  type ThemeIR,
  themeNamed,
  type UxIR,
} from "@smithable/core";

/** Each plugin's kit file, by its name. */
export const LOOK_FILES: Record<string, string> = {
  aurora: "src/kit/looks/aurora.css",
  rays: "src/kit/looks/rays.css",
  "soft-pools": "src/kit/looks/soft-pools.css",
  "hero-shapes": "src/kit/looks/hero-shapes.css",
  glass: "src/kit/looks/glass.css",
  bar: "src/kit/looks/bar.css",
};

export const EDGE_FILE = "src/kit/looks/band-edges.css";
export function usesBandEdges(ux: UxIR): boolean {
  return Object.values(ux.pages).some((page) =>
    Object.values(page.looks ?? {}).some((look) => look.edge && look.edge !== "straight"),
  );
}

/** The landing footer's fade, in the kit: only with a field that moves (T4038). */
export const FOOT_FILE = "src/kit/looks/foot.css";

/** Whether the app's looks have a field that moves: the footer's fade goes with it. */
export function footFades(ux: UxIR, themes?: readonly ThemeIR[]): boolean {
  const used = usedLookPlugins(ux, themes);
  return LOOK_PLUGINS.some((p) => p.slot === "field" && !p.fixed && used.includes(p.name));
}

/** The plugins the app's looks use, in the registry's order. */
export function usedLookPlugins(ux: UxIR, themes?: readonly ThemeIR[]): string[] {
  const used = new Set<string>();
  // Cards said none undo a theme's glass: glass.css's rule, only where a theme of glass cards is.
  const glassTheme = (page?: string) =>
    themeNamed({ ...ux.theme, ...(page ? ux.pages[page]?.theme : {}) }.preset ?? "modern", themes)
      ?.style.surfaces.cards === "glass";
  const add = (name?: string) => {
    const plugin = name && lookNamed(name)?.plugin.name;
    if (plugin) used.add(plugin);
  };
  for (const [id, page] of Object.entries(ux.pages)) {
    add(page.header?.look);
    for (const look of Object.values(page.looks ?? {})) {
      add(look.field);
      add(look.cards);
      if (look.cards === "none" && glassTheme(id)) used.add("glass");
    }
  }
  return LOOK_PLUGINS.map((p) => p.name).filter((name) => used.has(name));
}

/** src/looks.css: the used plugins' and drawings' stylesheets, imported by the kit's styles.css. */
export function looksCss(
  ux: UxIR,
  themes?: readonly ThemeIR[],
  drawings: readonly DrawingIR[] = [],
): string {
  const files = usedLookPlugins(ux, themes).flatMap((name) => {
    const file = LOOK_FILES[name];
    return file ? [`@import "./${file.slice("src/".length)}";`] : [];
  });
  if (usesBandEdges(ux)) files.push(`@import "./${EDGE_FILE.slice("src/".length)}";`);
  if (footFades(ux, themes)) files.push(`@import "./${FOOT_FILE.slice("src/".length)}";`);
  for (const { name } of drawings) files.push(`@import "./generated/drawings/${name}.css";`);
  return `/* The looks this app uses (generated): each look plugin's stylesheet in src/kit/looks/. */\n${files.join("\n")}${files.length ? "\n" : ""}`;
}
