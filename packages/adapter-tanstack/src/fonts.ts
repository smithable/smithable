// Authoritative hosted font metadata shared by generation, preview and static export.
import { FONT_WEIGHTS, FONTS } from "@smithable/core";

/** Fonts hosted by the app itself (Fontsource, OFL); the package is added to package.json. */
export const FONT_PACKAGES: Record<(typeof FONTS)[number], string> = {
  Inter: "@fontsource-variable/inter",
  "Nunito Sans": "@fontsource-variable/nunito-sans",
  "Source Sans 3": "@fontsource-variable/source-sans-3",
  "Source Serif 4": "@fontsource-variable/source-serif-4",
  Fraunces: "@fontsource-variable/fraunces",
  "Archivo Narrow": "@fontsource-variable/archivo-narrow",
  "DM Sans": "@fontsource-variable/dm-sans",
  Outfit: "@fontsource-variable/outfit",
  // The twelve of docs/design/look-breadth.md §2; a one-weight face is a plain package.
  "Hanken Grotesk": "@fontsource-variable/hanken-grotesk",
  "Instrument Sans": "@fontsource-variable/instrument-sans",
  "Mona Sans": "@fontsource-variable/mona-sans",
  "Bricolage Grotesque": "@fontsource-variable/bricolage-grotesque",
  Oswald: "@fontsource-variable/oswald",
  "Big Shoulders Display": "@fontsource-variable/big-shoulders-display",
  "Instrument Serif": "@fontsource/instrument-serif",
  "Young Serif": "@fontsource/young-serif",
  Newsreader: "@fontsource-variable/newsreader",
  "Bodoni Moda": "@fontsource-variable/bodoni-moda",
  "Zilla Slab": "@fontsource/zilla-slab",
  "JetBrains Mono": "@fontsource-variable/jetbrains-mono",
  Bungee: "@fontsource/bungee",
  Chivo: "@fontsource-variable/chivo",
};

/**
 * The faces with a true italic, by the file their package keeps it in (look-breadth.md §2): the
 * app imports it beside the roman; the others fall back to the browser's slanted roman.
 */
export const FONT_ITALICS: Record<string, string> = {
  Inter: "wght-italic.css",
  "Nunito Sans": "wght-italic.css",
  "Source Sans 3": "wght-italic.css",
  "Source Serif 4": "wght-italic.css",
  Fraunces: "wght-italic.css",
  "Archivo Narrow": "wght-italic.css",
  "DM Sans": "wght-italic.css",
  "Hanken Grotesk": "wght-italic.css",
  "Instrument Sans": "wght-italic.css",
  "Mona Sans": "wght-italic.css",
  "Instrument Serif": "400-italic.css",
  Newsreader: "wght-italic.css",
  "Bodoni Moda": "wght-italic.css",
  "Zilla Slab": "400-italic.css",
  "JetBrains Mono": "wght-italic.css",
  Chivo: "wght-italic.css",
};

/** Each face's mean width in em of its capitals, small letters and digits, at the weight the app's
 *  name takes: by it the sidebar fits a long name in a wide brand face (T3180). Measured, never
 *  typed: `node scripts/font-advance.mjs <app>` prints this table. */
export const FONT_ADVANCE: Record<(typeof FONTS)[number], readonly [number, number, number]> = {
  Inter: [0.71, 0.57, 0.62],
  "Nunito Sans": [0.68, 0.53, 0.6],
  "Source Sans 3": [0.6, 0.51, 0.53],
  "Source Serif 4": [0.69, 0.58, 0.57],
  Fraunces: [0.75, 0.58, 0.62],
  "Archivo Narrow": [0.57, 0.45, 0.46],
  "DM Sans": [0.67, 0.57, 0.59],
  Outfit: [0.68, 0.53, 0.56],
  "Hanken Grotesk": [0.65, 0.51, 0.56],
  "Instrument Sans": [0.7, 0.55, 0.59],
  "Mona Sans": [0.72, 0.57, 0.6],
  "Bricolage Grotesque": [0.67, 0.57, 0.6],
  Oswald: [0.54, 0.46, 0.51],
  "Big Shoulders Display": [0.42, 0.39, 0.42],
  "Instrument Serif": [0.48, 0.39, 0.39],
  "Young Serif": [0.77, 0.58, 0.56],
  Newsreader: [0.74, 0.53, 0.63],
  "Bodoni Moda": [0.74, 0.57, 0.59],
  "Zilla Slab": [0.66, 0.52, 0.53],
  "JetBrains Mono": [0.6, 0.6, 0.6],
  Bungee: [0.72, 0.72, 0.67],
  Chivo: [0.67, 0.56, 0.62],
};

/** Each face's height in em of its capitals and small letters (Bungee's small letters are
 *  capitals): with the widths above, how large a name in it looks (T3839). Measured the same way. */
export const FONT_HEIGHT: Record<(typeof FONTS)[number], readonly [number, number]> = {
  Inter: [0.73, 0.55],
  "Nunito Sans": [0.71, 0.48],
  "Source Sans 3": [0.66, 0.48],
  "Source Serif 4": [0.67, 0.48],
  Fraunces: [0.7, 0.48],
  "Archivo Narrow": [0.69, 0.53],
  "DM Sans": [0.7, 0.5],
  Outfit: [0.68, 0.46],
  "Hanken Grotesk": [0.7, 0.49],
  "Instrument Sans": [0.72, 0.51],
  "Mona Sans": [0.73, 0.52],
  "Bricolage Grotesque": [0.66, 0.53],
  Oswald: [0.81, 0.58],
  "Big Shoulders Display": [0.8, 0.6],
  "Instrument Serif": [0.72, 0.51],
  "Young Serif": [0.75, 0.5],
  Newsreader: [0.67, 0.43],
  "Bodoni Moda": [0.75, 0.46],
  "Zilla Slab": [0.65, 0.45],
  "JetBrains Mono": [0.73, 0.55],
  Bungee: [0.72, 0.72],
  Chivo: [0.69, 0.51],
};

export const FONT_ASSET_VERSION = 1;
export interface FontAsset {
  font: string;
  package: string;
  family: string;
  weights: readonly [number, number];
  variants: { import: string; file: string }[];
}
export const FONT_ASSETS: readonly FontAsset[] = FONTS.map((font) => {
  const pkg = FONT_PACKAGES[font];
  const italic = FONT_ITALICS[font];
  const weights = FONT_WEIGHTS[font];
  const fixed = !pkg.startsWith("@fontsource-variable/");
  const extra = fixed
    ? Array.from({ length: (weights[1] - weights[0]) / 100 + 1 }, (_, i) => weights[0] + i * 100)
        .filter((weight) => weight !== 400)
        .flatMap((weight) => [
          { import: `${pkg}/${weight}.css`, file: `${weight}.css` },
          ...(italic
            ? [{ import: `${pkg}/${weight}-italic.css`, file: `${weight}-italic.css` }]
            : []),
        ])
    : [];
  return {
    font,
    package: pkg,
    weights,
    family: pkg.startsWith("@fontsource-variable/") ? `${font} Variable` : font,
    variants: [
      { import: pkg, file: "index.css" },
      ...(italic ? [{ import: `${pkg}/${italic}`, file: italic }] : []),
      ...extra,
    ],
  };
});

/** Only known package/variant imports have a preview URL; never accept arbitrary URLs. */
export function fontImportUrls(target: "local" | "static"): Record<string, string> {
  return Object.fromEntries(
    FONT_ASSETS.flatMap((asset) =>
      asset.variants.map((variant) => [
        variant.import,
        `${target === "local" ? "/node_modules" : "../fonts"}/${asset.package}/${variant.file}`,
      ]),
    ),
  );
}

/** Keep font sheets stable across token edits: replacing @imports aborts in-flight loads. */
export function fontImportRuntime(target: "local" | "static"): string {
  return `(css) => {
    const urls = ${JSON.stringify(fontImportUrls(target))};
    return css.replace(/@import\\s+(?:"([^"]+)"|'([^']+)'|url\\([^)]*\\))[^;]*;/gi, (_, quoted, single) => {
      const name = quoted ?? single;
      const url = Object.hasOwn(urls, name) ? urls[name] : undefined;
      if (url) {
        const id = "sm-font:" + name;
        if (!document.getElementById(id)) {
          const link = document.createElement("link");
          link.id = id;
          link.rel = "stylesheet";
          link.href = url;
          document.head.append(link);
        }
      }
      return "";
    });
  }`;
}
