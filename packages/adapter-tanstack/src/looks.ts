// The look plugins' files in an app (docs/design/look-plugins.md §3.1): each plugin's stylesheet
// in the kit, only when a look the app uses needs it, imported by src/looks.css in the
// registry's order. An app that uses no look gets an empty src/looks.css and no plugin file.
import { LOOK_PLUGINS, lookNamed, type UxIR } from "@smithable/core";

/** Each plugin's kit file, by its name. */
export const LOOK_FILES: Record<string, string> = {
  aurora: "src/kit/looks/aurora.css",
  rays: "src/kit/looks/rays.css",
  glass: "src/kit/looks/glass.css",
  bar: "src/kit/looks/bar.css",
};

/** The plugins the app's looks use, in the registry's order. */
export function usedLookPlugins(ux: UxIR): string[] {
  const used = new Set<string>();
  const add = (name?: string) => {
    const plugin = name && lookNamed(name)?.plugin.name;
    if (plugin) used.add(plugin);
  };
  for (const page of Object.values(ux.pages)) {
    add(page.header?.look);
    for (const look of Object.values(page.looks ?? {})) {
      add(look.field);
      add(look.cards);
      // Cards said none take the glass file's rule for an opaque card (under a glass theme).
      if (look.cards === "none") used.add("glass");
    }
  }
  return LOOK_PLUGINS.map((p) => p.name).filter((name) => used.has(name));
}

/** src/looks.css: the used plugins' stylesheets, imported by the kit's styles.css. */
export function looksCss(ux: UxIR): string {
  const files = usedLookPlugins(ux).flatMap((name) => {
    const file = LOOK_FILES[name];
    return file ? [`@import "./${file.slice("src/".length)}";`] : [];
  });
  return `/* The looks this app uses (generated): each look plugin's stylesheet in src/kit/looks/. */\n${files.join("\n")}${files.length ? "\n" : ""}`;
}
