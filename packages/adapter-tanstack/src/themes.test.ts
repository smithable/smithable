import {
  contrast,
  emptyUx,
  FONTS,
  gamutMap,
  hexOf,
  hexToRgb,
  over,
  parseTheme,
  rgbToOklch,
  type ThemeIR,
  themeNamed,
  themeNames,
} from "@smithable/core";
import { expect, test } from "vitest";
import { FONT_ADVANCE } from "./fonts.js";
import { TEMPLATES } from "./templates.gen.js";
import { FONT_PACKAGES, nameScale, themeCss } from "./themes.js";

test("the AI badge: every mark on, none (aiBadge: false), or by kind when unsaid", () => {
  expect(themeCss({ ...emptyUx(), aiBadge: true })).not.toContain("ai-mark");
  expect(themeCss({ ...emptyUx(), aiBadge: false })).toContain(
    '[data-part="ai-mark"] {\n  display: none;',
  );
  // Unsaid: a drawn picture's mark is hidden, a realistic one's (and a kindless one's) shows.
  const unsaid = themeCss(emptyUx());
  expect(unsaid).toContain('[data-part="ai-mark"][data-kind="ai-drawn"] {\n  display: none;');
  expect(unsaid).not.toContain('[data-part="ai-mark"] {');
});

test("an owner's background goes in under the brand color, in both modes", () => {
  const ux = {
    ...emptyUx(),
    theme: { ...emptyUx().theme, background: "#f5efe6", primary: "#7c3aed" },
  };
  const css = themeCss(ux);
  const plain = themeCss({ ...ux, theme: { ...ux.theme, background: undefined } });
  // The light mode's background, then the dark mode's.
  const backgrounds = (text: string) =>
    [...text.matchAll(/--background: ([^;]+);/g)].map((m) => m[1]);
  const [light, dark] = backgrounds(css);
  const [plainLight, plainDark] = backgrounds(plain);
  expect(light).toBe("#f9f3ea");
  expect(dark).toBe("#130f09");
  expect([plainLight, plainDark]).not.toContain(light);
  // The brand's primary is the same with or without the background.
  const primary = (text: string) => /:root \{[^}]*--primary: ([^;]+);/.exec(text)?.[1];
  expect(primary(css)).toBe(primary(plain));
});

test("every font a theme may name is one the app can host: it has a package", () => {
  for (const font of FONTS) expect(FONT_PACKAGES[font], font).toBeTruthy();
});

test("a theme's style is one variable per field; the presets read as before by the defaults", () => {
  const css = (preset: string) =>
    themeCss({ ...emptyUx(), theme: { ...emptyUx().theme, preset: preset as never } });
  const root = (text: string, name: string) =>
    new RegExp(`:root \\{[^}]*--${name}: ([^;]+);`).exec(text)?.[1];
  const modern = css("modern");
  expect(root(modern, "heading-weight")).toBe("700");
  expect(root(modern, "heading-tracking")).toBe("-0.02em");
  expect(root(modern, "card-border")).toBe("1px");
  expect(root(modern, "button-radius")).toBe("calc(var(--radius) - 2px)");
  // Section headings at the start unless a theme centers them (headings.align).
  expect(root(modern, "heading-align")).toBe("start");
  expect(root(modern, "heading-inline")).toBe("0");
  // The display titles' line height: 1.25, Tailwind's leading-tight they had before (T3530).
  expect(root(modern, "heading-leading")).toBe("1.25");
  expect(root(css("playful"), "card-border")).toBe("0");
  expect(root(css("playful"), "button-radius")).toBe("9999px");
  expect(root(css("corporate"), "table-numbers")).toBe("tabular-nums");
  // A serif face falls back to a serif.
  expect(root(css("restaurant"), "font-heading")).toMatch(
    /^"Fraunces Variable", ui-serif,.* serif$/,
  );
  // Street food: capitals tracked wide, its heading font imported beside the body's.
  const street = css("street-food");
  expect(root(street, "heading-case")).toBe("uppercase");
  expect(root(street, "section-gap")).toBe("1.5rem");
  expect(root(street, "heading-tracking")).toBe("0.05em");
  expect(root(street, "font-heading")).toContain("Archivo Narrow Variable");
  expect(street).toContain('@import "@fontsource-variable/archivo-narrow";');
  expect(street).toContain('@import "@fontsource-variable/dm-sans";');
});

test("the theme's motion is a few variables, all 0 for a visitor who asks for less", () => {
  const css = (motion: "none" | "subtle" | "lively") =>
    themeCss({ ...emptyUx(), theme: { ...emptyUx().theme, motion } });
  const slow = (text: string) => /:root \{[^}]*--motion-slow: ([^;]+);/.exec(text)?.[1];
  expect(slow(css("none"))).toBe("0ms");
  expect(slow(css("subtle"))).toBe("180ms");
  expect(slow(css("lively"))).toBe("200ms");
  expect(css("lively")).toMatch(
    /@media \(prefers-reduced-motion: reduce\) \{\s*:root \{\s*--motion-fast: 0ms;\s*--motion-slow: 0ms;\s*--motion-distance: 0px;/,
  );
});

test("subtle motion's variables keep a field's sway and name no entrance, on the app and on one page", () => {
  const css = (app: "none" | "subtle" | "lively", page: "none" | "subtle" | "lively") =>
    themeCss({
      ...emptyUx(),
      theme: { ...emptyUx().theme, motion: app },
      pages: { home: { theme: { motion: page } } } as never,
    });
  const scope = (text: string, selector: string) =>
    text.slice(text.indexOf(`${selector} {`)).split("\n}")[0] ?? "";
  const page = '[data-page="home"]';
  const still = scope(css("lively", "subtle"), page);
  expect(still).toContain("--field-sway: kit-sway;");
  for (const name of ["landing-motion", "landing-finish", "landing-draw"])
    expect(still).toContain(`--${name}: none;`);
  // The page's own setting stays on the page.
  expect(scope(css("lively", "subtle"), ":root")).toContain("--landing-motion: kit-enter;");
  expect(scope(css("subtle", "lively"), ":root")).toContain("--landing-motion: none;");
  expect(scope(css("subtle", "subtle"), ":root")).toContain("--field-sway: kit-sway;");
  expect(scope(css("lively", "none"), page)).toContain("--field-sway: none;");
  expect(scope(css("none", "none"), ":root")).toContain("--field-sway: none;");
  // A visitor who asks for less motion gets a still field on the page too.
  expect(css("lively", "subtle")).toMatch(
    /prefers-reduced-motion: reduce\) \{\s*:root,\s*\[data-page="home"\] \{[^}]*--field-sway: none;/,
  );
});

test("only lively motion moves a landing page: the entry, the hero's leaving, a field that never settles", () => {
  const css = (motion: "none" | "subtle" | "lively") =>
    themeCss({ ...emptyUx(), theme: { ...emptyUx().theme, motion } });
  const names = [
    "landing-motion",
    "landing-finish",
    "hero-motion",
    "hero-leave",
    "hero-recede",
    "field-travel",
    "landing-draw",
  ];
  const lively = [
    "kit-enter",
    "kit-finish-entry",
    "kit-settle",
    "kit-leave",
    "kit-recede",
    "kit-travel",
    "kit-draw",
  ];
  names.forEach((name, i) => {
    expect(css("lively")).toContain(`--${name}: ${lively[i]};`);
    expect(css("subtle")).toContain(`--${name}: none;`);
    // A visitor who asks for less motion gets none of it.
    expect(css("lively")).toMatch(
      new RegExp(`prefers-reduced-motion: reduce[^}]*--${name}: none;`),
    );
  });
  // The hero's field: subtle drifts in once, lively loops endlessly, none and "reduce" are still.
  expect(css("subtle")).toContain("--field-motion: kit-drift;");
  expect(css("lively")).toContain("--field-motion: kit-wander;");
  expect(css("lively")).toContain("--field-timing: 48s ease-in-out infinite alternate both;");
  expect(css("subtle")).not.toContain("--field-timing");
  expect(css("none")).toContain("--field-motion: none;");
  expect(css("lively")).toMatch(/prefers-reduced-motion: reduce[^}]*--field-motion: none;/);
});

test("the three densities size the kit's controls, rows, cells and cards; standard sits between", () => {
  const css = (density: "comfortable" | "standard" | "compact") =>
    themeCss({ ...emptyUx(), theme: { ...emptyUx().theme, density } });
  const root = (text: string, name: string) =>
    new RegExp(`:root \\{[^}]*--${name}: ([^;]+);`).exec(text)?.[1];
  const sizes = (density: "comfortable" | "standard" | "compact") =>
    ["control-height", "row-height", "cell-padding", "card-padding"].map((n) =>
      root(css(density), n),
    );
  expect(sizes("comfortable")).toEqual(["2.75rem", "4rem", "1rem", "1.5rem"]);
  expect(sizes("standard")).toEqual(["2.5rem", "3.5rem", "0.875rem", "1.25rem"]);
  expect(sizes("compact")).toEqual(["2.25rem", "3.25rem", "0.75rem", "1.25rem"]);
});

test("the style layer's new fields render, in the combinations where misses would show (look-breadth.md §3)", () => {
  const theme = (name: string, body: string) => {
    const parsed = parseTheme({
      path: `themes/${name}.yml`,
      text: `smithableTheme: 0.1\nname: ${name}\n${body}`,
    });
    expect(parsed.diagnostics, name).toEqual([]);
    return parsed.theme as ThemeIR;
  };
  const colors = (mode: string, background: string, foreground: string, primary: string) =>
    `${mode}:\n  background: "${background}"\n  foreground: "${foreground}"\n  primary: "${primary}"\n`;
  const both =
    colors("light", "#f4f1ea", "#1b1d22", "#3346c8") +
    colors("dark", "#14161b", "#eceef2", "#e8b04a");
  const themes = [
    // Glass in dark: the card's tint over the page and a strong band, blurred, a lit top edge.
    theme(
      "glassy",
      `surfaces: { cards: glass, sections: banded, bands: strong }\nmodes: dark\n${colors("dark", "#101218", "#eef0f5", "#8fb4ff")}`,
    ),
    // Duotone in both modes: each mode's primary washes the pictures.
    theme("toned", `pictures: { treatment: duotone }\n${both}`),
    // A condensed display face, huge, in capitals: labels follow in capitals, tracked wide.
    theme(
      "poster",
      `fonts: { body: Inter, heading: Oswald, labels: JetBrains Mono }\nheadings: { weight: 700, tracking: normal, scale: huge, case: upper }\n${both}`,
    ),
    // Texture with bands.
    theme("papery", `texture: paper\nsurfaces: { sections: banded, bands: strong }\n${both}`),
  ];
  const css = (name: string) =>
    themeCss({ ...emptyUx(), theme: { ...emptyUx().theme, preset: name as never } }, themes);
  const root = (text: string, name: string) =>
    new RegExp(`:root \\{[^}]*--${name}: ([^;]+);`).exec(text)?.[1];
  const dark = (text: string, name: string) =>
    new RegExp(`:root\\[data-appearance="dark"\\] \\{[^}]*--${name}: ([^;]+);`).exec(text)?.[1];

  const glassy = css("glassy");
  expect(root(glassy, "card-surface")).toBe("color-mix(in oklab, var(--card) 65%, transparent)");
  expect(root(glassy, "card-blur")).toBe("blur(14px)");
  expect(root(glassy, "band-step")).toBe("12%");
  // One mode by design: the same colours under both, and no appearance to choose.
  expect(root(glassy, "background")).toBe(dark(glassy, "background"));
  expect(glassy).toContain('[data-part="appearance"] {\n  display: none;');
  expect(css("toned")).not.toContain('[data-part="appearance"]');

  const toned = css("toned");
  expect(root(toned, "picture-filter")).toMatch(
    /^grayscale\(1\) sepia\(1\) hue-rotate\(-?\d+deg\)/,
  );
  expect(root(toned, "picture-filter")).not.toBe(dark(toned, "picture-filter"));
  expect(root(css("papery"), "picture-filter")).toBe("none");

  const poster = css("poster");
  expect(root(poster, "heading-scale")).toBe("1.45");
  expect(root(poster, "font-heading")).toContain('"Oswald Variable"');
  expect(root(poster, "font-labels")).toContain('"JetBrains Mono Variable", ui-monospace');
  expect(root(poster, "label-case")).toBe("uppercase");
  expect(root(poster, "label-tracking")).toBe("0.05em");
  expect(poster).toContain('@import "@fontsource-variable/jetbrains-mono/wght-italic.css";');
  expect(poster).not.toContain("oswald/wght-italic");

  expect(root(css("papery"), "texture")).toMatch(/^url\("data:image\/svg\+xml,/);
  // Labels unsaid follow the headings: sentence case under headings in sentence case.
  expect(root(css("papery"), "label-case")).toBe("none");
  for (const t of themes) expect(css(t.name)).toMatchSnapshot(t.name);
});

test("a heading face fitted tight keeps its own spacing: its letters never touch (T2756)", () => {
  const css = (preset: string) =>
    themeCss({ ...emptyUx(), theme: { ...emptyUx().theme, preset: preset as never } });
  const root = (text: string, name: string) =>
    new RegExp(`:root \\{[^}]*--${name}: ([^;]+);`).exec(text)?.[1];
  const spore = css("spore");
  expect(root(spore, "heading-tracking")).toBe("normal");
  expect(root(spore, "wordmark-tracking")).toBe("normal");
  const modern = css("modern");
  expect(root(modern, "heading-tracking")).toBe("-0.02em");
  expect(root(modern, "wordmark-tracking")).toBe("-0.02em");
});

test("a face fitted tight keeps wide tracking on its headings, and its own spacing in the name (T2772)", () => {
  const spore = themeNamed("spore");
  if (!spore) throw new Error("spore is a platform theme");
  const wide: ThemeIR = {
    ...spore,
    name: "spore-wide",
    style: { ...spore.style, headings: { ...spore.style.headings, tracking: "wide" } },
  };
  const css = themeCss({ ...emptyUx(), theme: { ...emptyUx().theme, preset: "spore-wide" } }, [
    wide,
  ]);
  const root = (name: string) => new RegExp(`:root \\{[^}]*--${name}: ([^;]+);`).exec(css)?.[1];
  expect(root("heading-tracking")).toBe("0.05em");
  expect(root("wordmark-tracking")).toBe("normal");
});

test("a theme sets its display titles' line height apart from body text (T3530)", () => {
  const modern = themeNamed("modern");
  if (!modern) throw new Error("modern is a platform theme");
  const leading = (value: ThemeIR["style"]["headings"]["leading"]) => {
    const theme: ThemeIR = {
      ...modern,
      name: `modern-${value}`,
      style: { ...modern.style, headings: { ...modern.style.headings, leading: value } },
    };
    const css = themeCss({ ...emptyUx(), theme: { ...emptyUx().theme, preset: theme.name } }, [
      theme,
    ]);
    return /:root \{[^}]*--heading-leading: ([^;]+);/.exec(css)?.[1];
  };
  expect([leading("regular"), leading("tight")]).toEqual(["1.25", "1.1"]);
  // A title with small marked letters: tight as well, unless the headings are in capitals (å is Å).
  const marks = (headings: Partial<ThemeIR["style"]["headings"]>) => {
    const theme: ThemeIR = {
      ...modern,
      name: "modern-marks",
      style: {
        ...modern.style,
        headings: { ...modern.style.headings, tracking: "wide", ...headings },
      },
    };
    const css = themeCss({ ...emptyUx(), theme: { ...emptyUx().theme, preset: theme.name } }, [
      theme,
    ]);
    return /:root \{[^}]*--heading-leading-marks: ([^;]+);/.exec(css)?.[1];
  };
  expect(marks({ leading: "tight" })).toBe("1.1");
  expect(marks({ leading: "tight", case: "upper" })).toBe("1.25");
  expect(marks({ leading: "regular" })).toBe("1.25");
});

test("the public header's name is larger in a narrow or low face, never in a wide one, and never wider than the widest (T3839)", () => {
  // Instrument Serif's hairlines take one step more than its size alone says (T4057).
  expect(nameScale("Instrument Serif", false)).toBe(1.58);
  expect(nameScale("Zilla Slab", false)).toBe(1.14);
  for (const wide of ["Inter", "Bungee", "JetBrains Mono", "a face of the owner's"])
    expect(nameScale(wide, false)).toBe(1);
  const widest = Math.max(...FONTS.map((font) => FONT_ADVANCE[font][1]));
  for (const font of FONTS)
    for (const upper of [false, true])
      expect(nameScale(font, upper) * FONT_ADVANCE[font][upper ? 0 : 1]).toBeLessThanOrEqual(
        Math.max(widest, FONT_ADVANCE[font][0]),
      );
  const css = (fonts: string, headings = "") =>
    themeCss({ ...emptyUx(), theme: { ...emptyUx().theme, preset: "own" as never } }, [
      parseTheme({
        path: "themes/own.yml",
        text: `smithableTheme: 0.1\nname: own\nfonts: { ${fonts} }\n${headings}light: { primary: "#2f5d50", background: "#f7f3ec", foreground: "#1f2420" }\ndark: { primary: "#9fcbb8", background: "#171a18", foreground: "#ebe7df" }\n`,
      }).theme as ThemeIR,
    ]);
  expect(css("body: Inter, heading: Instrument Serif")).toContain("--wordmark-scale: 1.58;");
  // The name's own face decides; capitals are large in any face; a wide face writes nothing.
  for (const wide of [
    css("body: Inter, heading: Instrument Serif, brand: Bungee"),
    css("body: Inter, heading: Instrument Serif", "headings: { case: upper, tracking: normal }\n"),
    css("body: Inter"),
  ])
    expect(wide).not.toContain("wordmark-scale");
});

test("the brand face sets the app's name, its variable, rule and download written only when a theme names it", () => {
  const theme = (name: string, fonts: string) =>
    parseTheme({
      path: `themes/${name}.yml`,
      text: `smithableTheme: 0.1\nname: ${name}\nfonts: { ${fonts} }\nlight: { primary: "#2f5d50", background: "#f7f3ec", foreground: "#1f2420" }\ndark: { primary: "#9fcbb8", background: "#171a18", foreground: "#ebe7df" }\n`,
    }).theme as ThemeIR;
  const themes = [
    theme("named", "body: Inter, heading: Fraunces, brand: Bungee"),
    theme("unsaid", "body: Inter, heading: Fraunces"),
  ];
  const css = (name: string) =>
    themeCss({ ...emptyUx(), theme: { ...emptyUx().theme, preset: name as never } }, themes);
  const named = css("named"),
    unsaid = css("unsaid");
  expect(named).toMatch(/--font-brand: "Bungee"/);
  expect(named).toContain("--font-footer-brand: var(--font-brand);");
  expect(named).toContain("--brand-font-synthesis: none;");
  expect(named).toContain(
    '[data-part="wordmark"] {\n  font-family: var(--font-brand, var(--font-heading, inherit));',
  );
  expect(named).toContain(
    '[data-part="footer-name"] {\n  font-family: var(--font-footer-brand, inherit);\n  font-synthesis-weight: var(--brand-font-synthesis, auto);\n  min-width: 0;\n  overflow-wrap: anywhere;\n}',
  );
  expect(named).toContain("@fontsource/bungee");
  expect(unsaid).not.toContain("font-brand");
  expect(unsaid).not.toContain("bungee");
});

test("the cards face sets a card's title and figures, written only when a theme names it", () => {
  const theme = (name: string, fonts: string) =>
    parseTheme({
      path: `themes/${name}.yml`,
      text: `smithableTheme: 0.1\nname: ${name}\nfonts: { ${fonts} }\nlight: { primary: "#2f5d50", background: "#f7f3ec", foreground: "#1f2420" }\ndark: { primary: "#9fcbb8", background: "#171a18", foreground: "#ebe7df" }\n`,
    }).theme as ThemeIR;
  const themes = [
    theme("carded", "body: Inter, heading: Fraunces, cards: Oswald"),
    theme("plain", "body: Inter, heading: Fraunces"),
  ];
  const css = (name: string) =>
    themeCss({ ...emptyUx(), theme: { ...emptyUx().theme, preset: name as never } }, themes);
  const carded = css("carded"),
    plain = css("plain");
  expect(carded).toMatch(/--font-cards: "Oswald Variable"/);
  expect(carded).toContain("  font-synthesis-weight: none;\n}");
  expect(carded).toContain(
    '[data-slot="card"] :is(h2, h3, .tabular-nums) {\n  font-family: var(--font-cards, var(--font-heading, inherit));',
  );
  expect(carded).toContain("@fontsource-variable/oswald");
  expect(plain).not.toContain("font-cards");
  expect(plain).not.toContain("oswald");
});

test("a role named by one theme of the app never leaks to another: each scope says its own face", () => {
  const theme = (name: string, fonts: string) =>
    parseTheme({
      path: `themes/${name}.yml`,
      text: `smithableTheme: 0.1\nname: ${name}\nfonts: { ${fonts} }\nlight: { primary: "#2f5d50", background: "#f7f3ec", foreground: "#1f2420" }\ndark: { primary: "#9fcbb8", background: "#171a18", foreground: "#ebe7df" }\n`,
    }).theme as ThemeIR;
  const themes = [
    theme("roles", "body: Inter, heading: Fraunces, brand: Bungee, cards: Oswald, labels: Inter"),
    theme("plain", "body: Inter, heading: Fraunces"),
  ];
  const css = (app: string, page: string) =>
    themeCss(
      {
        ...emptyUx(),
        theme: { ...emptyUx().theme, preset: app as never },
        pages: { home: { theme: { preset: page } } } as never,
      },
      themes,
    );
  const scope = (text: string, selector: string) =>
    text.slice(text.indexOf(`${selector} {`)).split("\n}")[0] ?? "";
  // The app names both, the page's own theme neither: the page keeps its headings' face.
  const fromApp = css("roles", "plain");
  expect(scope(fromApp, ":root")).toMatch(/--font-brand: "Bungee"/);
  expect(scope(fromApp, ":root")).toMatch(/--font-cards: "Oswald Variable"/);
  expect(scope(fromApp, ":root")).toContain("--label-font-synthesis: none;");
  expect(scope(fromApp, '[data-page="home"]')).toContain("--font-brand: var(--font-heading);");
  expect(scope(fromApp, '[data-page="home"]')).toContain("--font-footer-brand: initial;");
  expect(scope(fromApp, '[data-page="home"]')).toContain("--brand-font-synthesis: auto;");
  expect(scope(fromApp, '[data-page="home"]')).toContain("--font-cards: var(--font-heading);");
  expect(scope(fromApp, '[data-page="home"]')).toContain("--label-font-synthesis: auto;");
  // Only the landing page names them: the rest of the app keeps its headings' face.
  const fromPage = css("plain", "roles");
  expect(scope(fromPage, ":root")).toContain("--font-brand: var(--font-heading);");
  expect(scope(fromPage, ":root")).toContain("--font-cards: var(--font-heading);");
  expect(scope(fromPage, '[data-page="home"]')).toMatch(/--font-cards: "Oswald Variable"/);
  // The header's name: Fraunces sets it larger, and a page in the wide Bungee says 1, not the app's.
  expect(scope(fromPage, ":root")).toContain("--wordmark-scale: 1.04;");
  expect(scope(fromPage, '[data-page="home"]')).toContain("--wordmark-scale: 1;");
  expect(fromPage).toContain('[data-slot="card"] :is(h2, h3, .tabular-nums) {');
  expect(fromPage).toContain('[data-part="wordmark"] {\n  font-family: var(--font-brand');
});

test("display headings leave room for fi and scale down Bungee capitals", () => {
  const base = themeNamed("spore");
  if (!base) throw new Error("spore is a platform theme");
  const heading = (headingFont: "Bungee" | "Inter" | "Bodoni Moda" | "Bricolage Grotesque") => {
    const theme: ThemeIR = { ...base, name: "sample", style: { ...base.style, headingFont } };
    const css = themeCss({ ...emptyUx(), theme: { ...emptyUx().theme, preset: "sample" } }, [
      theme,
    ]);
    return {
      scale: Number(/--heading-scale: ([^;]+);/.exec(css)?.[1]),
      tracking: /--heading-tracking: ([^;]+);/.exec(css)?.[1],
    };
  };
  expect(heading("Bungee").scale).toBeCloseTo(heading("Inter").scale * 0.8);
  expect(heading("Bodoni Moda").tracking).toBe("0.035em");
  expect(heading("Bricolage Grotesque").tracking).toBe("0.015em");
});

function checkAskColors(preset: string, themes: ThemeIR[] = []) {
  const css = themeCss({ ...emptyUx(), theme: { ...emptyUx().theme, preset } }, themes);
  for (const [mode, selector] of [":root", ':root[data-appearance="dark"]'].entries()) {
    const scope = css.split(`${selector} {`)[1]?.split("}")[0] ?? "";
    const token = (key: string) => hexOf(new RegExp(`--${key}: ([^;]+);`).exec(scope)?.[1] ?? "");
    const bg = token("background");
    const originals = mode ? ["#ff92bd", "#ffb570", "#c8a9ff"] : ["#a5205b", "#b34a04", "#6744bc"];
    for (const [index, key] of ["main", "upper", "lower", "rim", "rim-end"].entries()) {
      const color = token(`ask-${key}`);
      expect(contrast(color, bg), `${preset} ${selector} ${key}`).toBeGreaterThanOrEqual(3);
      const original = [...originals, token("primary")][index];
      if (original && contrast(original, bg) >= 3) expect(color).toBe(original);
    }
    const lighter = (key: string) => contrast(token(key), "#000000") > contrast(bg, "#000000");
    expect(lighter("ask-rim-end")).toBe(lighter("ask-rim"));
    // The circle takes the stars' colours now and then: each mix on the way keeps the contrast, as
    // all lie on one side of the page, or the circle stays still (T3824).
    const colors = ["main", "upper", "lower", "rim", "rim-end"].map((key) => token(`ask-${key}`));
    const still = !scope.includes("--ask-play: ask-colours;");
    if (still) expect(scope).toContain("--ask-play: none;");
    expect(
      new Set(["main", "upper", "lower", "rim"].map((key) => lighter(`ask-${key}`))).size,
    ).toBe(still ? 2 : 1);
    if (still) {
      expect(themes.length, `${preset} is built in and should play`).toBeGreaterThan(0);
      continue;
    }
    for (const a of colors)
      for (const b of colors)
        for (const share of [0.25, 0.5, 0.75])
          expect(contrast(linearMix(a, b, share), bg), `${preset} ${a} ${b}`).toBeGreaterThan(2.98);
  }
}

/** Two colours mixed in linear light, as CSS does in srgb-linear. */
function linearMix(a: string, b: string, share: number) {
  const part = (color: string, at: number) => {
    const v = Number.parseInt(color.slice(at, at + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const hex = [1, 3, 5].map((at) => {
    const v = part(a, at) * (1 - share) + part(b, at) * share;
    const s = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
    return Math.round(s * 255)
      .toString(16)
      .padStart(2, "0");
  });
  return `#${hex.join("")}`;
}

test("Ask's panel reads in both modes of every built-in theme: header text on the header, the question's bubble", () => {
  for (const preset of themeNames()) {
    const css = themeCss({ ...emptyUx(), theme: { ...emptyUx().theme, preset } });
    for (const selector of [":root", ':root[data-appearance="dark"]']) {
      const scope = css.split(`${selector} {`)[1]?.split("}")[0] ?? "";
      const token = (key: string) => hexOf(new RegExp(`--${key}: ([^;]+);`).exec(scope)?.[1] ?? "");
      // The header is the theme's primary with its own foreground (styles.css: --chat-header).
      expect(
        contrast(token("primary-foreground"), token("primary")),
        `${preset} ${selector} header`,
      ).toBeGreaterThanOrEqual(4.5);
      // The question's bubble: the primary mixed 14% into the card, with the card's text.
      const bubble = linearMix(token("card"), token("primary"), 0.14);
      expect(
        contrast(token("card-foreground"), bubble),
        `${preset} ${selector} bubble`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  }
});

test("every built-in theme keeps all three Ask stars and the gradient rim visible", () => {
  for (const preset of themeNames()) checkAskColors(preset);
});

test("Ask colours adjust to a custom mid-tone page in both modes", () => {
  const { theme } = parseTheme({
    path: "themes/middle.yml",
    text: `smithableTheme: 0.1
name: middle
light: { primary: "#888888", background: "#898989", foreground: "#000000" }
dark: { primary: "#646464", background: "#636363", foreground: "#ffffff" }
`,
  });
  if (!theme) throw new Error("Missing custom theme");
  checkAskColors("middle", [theme]);
});

test("a theme whose circle and stars lie on both sides of the page keeps the circle still", () => {
  const { theme } = parseTheme({
    path: "themes/split.yml",
    text: `smithableTheme: 0.1
name: split
light: { primary: "#ffffff", background: "#767676", foreground: "#000000" }
dark: { primary: "#ffffff", background: "#101010", foreground: "#ffffff" }
`,
  });
  if (!theme) throw new Error("Missing custom theme");
  checkAskColors("split", [theme]);
  const css = themeCss({ ...emptyUx(), theme: { ...emptyUx().theme, preset: "split" } }, [theme]);
  // The light mode alone: the dark one says that it plays, or it would inherit the none.
  expect(css.match(/--ask-play: [^;]+;/g)).toEqual([
    "--ask-play: none;",
    "--ask-play: ask-colours;",
  ]);
});

test("Ask's circle takes the stars' colours only where motion is welcome, and only when told to", () => {
  const css = TEMPLATES["src/styles.css"] ?? "";
  const uses = css.split("\n").filter((line) => line.includes("ask-colours"));
  expect(uses.map((line) => line.trim())).toEqual(["@keyframes ask-colours {"]);
  expect(css.split("var(--ask-play)")).toHaveLength(2);
  const before = css.slice(0, css.indexOf("animation: var(--ask-play)"));
  const media = before.slice(before.lastIndexOf("@media"));
  expect(media).toMatch(
    /^@media \(prefers-reduced-motion: no-preference\) \{\s+\[data-kit="ask-launch"\]\[data-colours\] \{[^}]*$/,
  );
});

test("titles take the theme's weight from one rule, and a face of one weight is not drawn bold", () => {
  const styles = TEMPLATES["src/styles.css"];
  expect(styles).toMatch(
    /\n {2}h1,\n {2}h2,\n {2}h3 \{[^}]*font-weight: var\(--heading-weight, 700\);\s*font-synthesis-weight: none;/,
  );
  // A large title with a weight of its own would leave the theme's; a small one (base and under) says semibold.
  const own = Object.entries(TEMPLATES).flatMap(([path, source]) =>
    [...source.matchAll(/<h[1-3]\b[^>]*className="([^"]*)"/g)]
      .map(([, classes]) => classes as string)
      .filter((c) => /\btext-(lg|\d?xl)\b/.test(c) && /\bfont-(bold|semibold|medium)\b/.test(c))
      .map((c) => `${path}: ${c}`),
  );
  expect(own).toEqual([]);
});

test("a box on a page is the kit's Card, so it follows surfaces.cards", () => {
  // A dialog, a menu and a panel over the page keep a border of their own, whatever the cards are.
  const over = /\b(backdrop:|absolute|fixed)/;
  const drawn = Object.entries(TEMPLATES).flatMap(([path, source]) =>
    [...source.matchAll(/"([^"\n]*\bbg-card\b[^"\n]*)"/g)]
      .map(([, classes]) => classes as string)
      .filter((c) => /\brounded-(lg|xl)\b/.test(c) && /(^|\s)border(\s|$)/.test(c) && !over.test(c))
      .map((c) => `${path}: ${c}`),
  );
  expect(drawn).toEqual([]);
});

test("motion none: no picture grows under the pointer, and a film does not fade in", () => {
  const css = (motion: "none" | "subtle" | "lively") =>
    themeCss({ ...emptyUx(), theme: { ...emptyUx().theme, motion } });
  expect(css("none")).toContain("--picture-grow: 1;");
  expect(css("subtle")).toContain("--picture-grow: 1.04;");
  expect(css("lively")).toContain("--picture-grow: 1.04;");
  expect(TEMPLATES["src/styles.css"]).toContain("scale: var(--picture-grow, 1);");
  expect(TEMPLATES["src/kit/LandingGallery.tsx"]).toContain(
    "motion-safe:hover:scale-(--picture-grow)",
  );
  expect(TEMPLATES["src/kit/Film.tsx"]).toContain("transition-opacity duration-(--motion-slow)");
});

// A filter chip and a free time are only found by their edge, so it is a field's (H778): 3 to 1
// against the page and a card.
test("the edge of a filter chip and a free time is clear in every built-in theme", () => {
  for (const [file, classes] of [
    ["src/kit/Filters.tsx", "rounded-full border border-input px-3 py-1"],
    ["src/kit/LandingRecordCards.tsx", "rounded-full border border-input px-4"],
    ["src/kit/Slots.tsx", "shrink-0 rounded-md border border-input px-3"],
    ["src/kit/Slots.tsx", "min-w-20 rounded-md border border-input px-3"],
  ] as const)
    expect(TEMPLATES[file], file).toContain(classes);
  for (const preset of themeNames()) {
    const css = themeCss({ ...emptyUx(), theme: { ...emptyUx().theme, preset } });
    for (const selector of [":root", ':root[data-appearance="dark"]']) {
      const scope = css.split(`${selector} {`)[1]?.split("}")[0] ?? "";
      const token = (key: string) => hexOf(new RegExp(`--${key}: ([^;]+);`).exec(scope)?.[1] ?? "");
      for (const ground of ["background", "card"])
        expect(
          contrast(token("input"), token(ground)),
          `${preset} ${selector} on ${ground}`,
        ).toBeGreaterThanOrEqual(3);
    }
  }
});

/** The variables of each mode's block for the app's own theme, light then dark. */
function modes(css: string): ((name: string) => string)[] {
  const blocks = [...css.matchAll(/^:root(?:\[data-appearance="dark"\])? \{\n([^}]*)\}/gm)].slice(
    0,
    2,
  );
  expect(blocks).toHaveLength(2);
  return blocks.map((block) => {
    const all = [...(block[1] as string).matchAll(/--([\w-]+): ([^;]+);/g)];
    const vars = new Map(all.map((m) => [m[1] as string, m[2] as string]));
    // The dark block says only what differs; a missing variable would pass any comparison.
    const root = [...(blocks[0] as RegExpMatchArray)[1]!.matchAll(/--([\w-]+): ([^;]+);/g)];
    return (name: string) => {
      const value = vars.get(name) ?? root.find((m) => m[1] === name)?.[2];
      if (value === undefined) throw new Error(`no --${name}`);
      return value;
    };
  });
}

/** A "color-mix(in oklch, var(--x), black|white n%)" as the browser paints it. */
function hovered(get: (name: string) => string, value: string): string {
  const found = /color-mix\(in oklch, var\(--([\w-]+)\), (black|white) (\d+)%\)/.exec(value);
  if (!found) throw new Error(`not a hover mix: ${value}`);
  const [, name, toward, share] = found;
  const [l, c, h] = rgbToOklch(hexToRgb(hexOf(get(name as string))));
  const n = Number(share) / 100;
  return gamutMap([l * (1 - n) + (toward === "white" ? n : 0), c * (1 - n), h]);
}

test("a button under the pointer, a hovered row and the glint keep text readable", () => {
  const looks = themeNames().map((name) => ({
    ...emptyUx(),
    theme: { ...emptyUx().theme, preset: name },
  }));
  // A brand color too light for white text.
  looks.push({ ...emptyUx(), theme: { ...emptyUx().theme, primary: "#fde047" } });
  const low: string[] = [];
  const primaries = new Set<string>();
  let flipped = 0;
  for (const ux of looks) {
    for (const [i, get] of modes(themeCss(ux)).entries()) {
      const hex = (name: string) => hexOf(get(name));
      const at = `${ux.theme.primary ?? ux.theme.preset} ${i ? "dark" : "light"}`;
      primaries.add(hex("primary"));
      for (const button of ["primary", "destructive"]) {
        const text = hex(`${button}-foreground`);
        const got = contrast(text, hovered(get, get(`${button}-hover`)));
        if (got < Math.min(4.5, contrast(text, hex(button)))) low.push(`${at} ${button} hover`);
        if (get(`${button}-hover`).includes(i ? "black" : "white")) flipped++;
      }
      // The quieter text of a hovered row: the muted color, or the text's where that would fail.
      const veil = i ? 0.1 : 0.07;
      for (const surface of ["card", "background", "muted"]) {
        const veiled = over(hex("foreground"), hex(surface), veil);
        const got = contrast(hex("muted-on-hover"), veiled);
        if (got < Math.min(4.5, contrast(hex("foreground"), veiled))) low.push(`${at} ${surface}`);
      }
      // The glint is white: only under a label darker than its button, on the page and its bands.
      const dark = (label: string, button: string) =>
        contrast(hex(label), "#000000") < contrast(hex(button), "#000000");
      for (const [glint, label, button] of [
        ["button-glint", "primary-foreground", "primary"],
        ["inverse-glint", "foreground", "background"],
        ["primary-band-glint", "primary", "primary-foreground"],
      ] as const)
        expect(get(glint) !== "transparent", `${at} ${glint}`).toBe(dark(label, button));
    }
  }
  expect(looks.length).toBe(themeNames().length + 1);
  expect(primaries.size).toBeGreaterThan(40);
  expect(flipped).toBeGreaterThan(20);
  expect(low).toEqual([]);
});

test("the muted text's rule reaches every kind of element that is hovered as a row", () => {
  const css = TEMPLATES["src/styles.css"] as string;
  const [, list = ""] =
    /:is\(([^)]*)\)\.hover\\:bg-hover:hover \{\s*--muted-foreground/.exec(css) ?? [];
  const reached = list.split(", ");
  // A table's row, a list's item, and the Card as its component marks itself.
  const [, slot] =
    /data-slot="(card)"/.exec(TEMPLATES["src/components/ui/card.tsx"] as string) ?? [];
  expect(reached).toEqual(["tr", "li", `[data-slot="${slot}"]`]);
  // Every kit element that shows the veil and holds text of its own is one of them.
  const hosts = Object.entries(TEMPLATES)
    .filter(([path]) => /src\/kit\/(ModelTable|Articles|Landing)\.tsx$/.test(path))
    .flatMap(([, code]) =>
      [...(code as string).matchAll(/<(\w+)\b[^<]*?hover:bg-hover/g)].map((m) => m[1]),
    );
  expect(hosts).toContain("Card");
  // A link is a chip with no quieter text.
  expect(hosts.filter((tag) => !["Card", "li", "AppLink"].includes(tag as string))).toEqual([]);
});
