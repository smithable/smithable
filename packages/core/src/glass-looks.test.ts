// Look plugins step 2 (docs/design/look-plugins.md): glass cards and the header's glass, their
// inheritance, the header's refused pairs and the contrast of text on glass.
import { expect, test } from "vitest";
import { applyOperation } from "./apply.js";
import { contrast, hexOf, over } from "./color.js";
import { barEnvelope, CARDS_LOOKS, glassOpacity, HEADER_MATERIALS } from "./look-plugins.js";
import { SECTION_LOOKS } from "./section-looks.js";
import { validateSpec } from "./spec.js";
import {
  barLowContrast,
  builtInThemes,
  cardsLowContrast,
  type ThemeIR,
  themeNamed,
  tokensOf,
  towards,
} from "./theme.js";
import { validateUx } from "./ux.js";
import { HEADER_LOOKS } from "./ux-capabilities.js";

const spec = `smithable: 0.1
app: { name: Site }
models:
  Item: { fields: { name: string! } }
pages:
  home:
    route: /
    landing:
      hero:
      features:
      faq:
      callToAction: { button: items }
      footer:
  items: { crud: Item }
`;
const ir = validateSpec({ path: "smithable.yml", text: spec }).ir;
const read = (page: string, themes?: ThemeIR[]) => {
  if (!ir) throw new Error("no ir");
  return validateUx(
    {
      path: "smithable.ux.yml",
      text: `smithableUx: 0.1\ntheme: { preset: ${themes?.[0]?.name ?? "modern"} }\npages:\n  home:\n${page}`,
    },
    ir,
    themes,
  );
};
const errors = (r: ReturnType<typeof read>) => r.diagnostics.filter((d) => d.severity === "error");

test("the cards and header looks come from the registry, as least opacities", () => {
  expect(CARDS_LOOKS).toEqual(["none", "glass-frosted", "glass-clear"]);
  expect(HEADER_MATERIALS).toEqual([
    "none",
    "translucent",
    "own-design",
    "seamless-line",
    "translucent-own",
    "flat-tint",
    "flat-contrast",
    "floating-glass",
  ]);
  expect(HEADER_LOOKS.look).toEqual(HEADER_MATERIALS);
  // Frosted is the theme's glass, at the opacity its check has always read (theme.ts).
  expect(glassOpacity("glass-frosted")).toBe(0.65);
  expect(glassOpacity("glass-clear")).toBe(0.5);
  for (const name of [...CARDS_LOOKS.slice(1), ...HEADER_MATERIALS.slice(1)]) {
    const opacity = glassOpacity(name) ?? 0;
    // The opaque bars (own design, seamless + line, flat) are 1.
    const opaque = ["own-design", "seamless-line", "flat-tint", "flat-contrast"].includes(name);
    expect(opacity > 0 && (opaque ? opacity === 1 : opacity < 1), name).toBe(true);
  }
  // Cards on the kinds that draw them; none on an FAQ or a call to action.
  for (const kind of ["hero", "features", "records", "testimonials", "pricing", "contact"])
    expect(SECTION_LOOKS[kind]?.cards, kind).toEqual(CARDS_LOOKS);
  expect(SECTION_LOOKS.faq?.cards).toBeUndefined();
  expect(SECTION_LOOKS.callToAction?.cards).toBeUndefined();
});

test("a page's cards go to each section that draws cards; a section's own wins, none stops it", () => {
  const r = read("    cards: glass-clear\n    sections: { features: { cards: glass-frosted } }\n");
  expect(errors(r)).toEqual([]);
  const looks = r.ux?.pages.home?.looks;
  expect(looks?.features?.cards).toBe("glass-frosted");
  // A split hero (the default) draws no card, nor an FAQ: the page's cards skip them, silently.
  expect(looks?.hero?.cards).toBeUndefined();
  expect(looks?.faq?.cards).toBeUndefined();
  const none = read("    cards: glass-clear\n    sections: { features: { cards: none } }\n");
  expect(none.ux?.pages.home?.looks?.features?.cards).toBe("none");
  // Not on a section that draws no cards, nor a page that is no landing page, nor an unknown look.
  expect(errors(read("    sections: { faq: { cards: glass-clear } }\n"))).toHaveLength(1);
  expect(errors(read("    cards: glass-dark\n")).map((d) => d.code)).toEqual(["invalid-value"]);
  if (!ir) throw new Error("no ir");
  const items = validateUx(
    {
      path: "smithable.ux.yml",
      text: "smithableUx: 0.1\npages:\n  items:\n    cards: glass-clear\n",
    },
    ir,
  );
  expect(items.diagnostics.map((d) => d.code)).toContain("invalid-key");
});

test("a header's glass: with its position, over and compact, two pairs refused", () => {
  const ok = read("    header: { look: floating-glass, position: scrolling, over: none }\n");
  expect(errors(ok)).toEqual([]);
  expect(ok.ux?.pages.home?.header?.look).toBe("floating-glass");
  expect(errors(read("    header: { look: translucent, compact: scroll }\n"))).toEqual([]);
  const scrolling = errors(read("    header: { look: translucent, position: scrolling }\n"));
  expect(scrolling.map((d) => d.message)).toEqual([
    `"look: translucent" of the header of page "home" does not go with position: scrolling, which leaves nothing under it to show through.`,
  ]);
  const compact = read("    header: { look: floating-glass, compact: scroll }\n");
  expect(errors(compact).map((d) => d.code)).toEqual(["invalid-value"]);
  expect(compact.ux?.pages.home?.header?.look).toBeUndefined();
});

test("text on glass is checked at the look's least opacity: refused with the place and the pair", () => {
  const modern = themeNamed("modern");
  if (!modern) throw new Error("no modern");
  // A white card on a near-black page: its text reads on the card, not on half of it over the page.
  const dusk: ThemeIR = {
    ...modern,
    name: "dusk",
    light: { ...modern.light, background: "#1c1c1c", card: "#ffffff", foreground: "#1c1c1c" },
  };
  const clear = errors(read("    sections: { features: { cards: glass-clear } }\n", [dusk]));
  expect(clear.map((d) => d.code)).toEqual(["glass-contrast"]);
  expect(clear[0]?.message).toBe(
    'On features (page "home"), in light mode, the muted text on its glass-clear cards would be hard to read.',
  );
  // Given by the page, refused at the page's line.
  const byPage = errors(read("    cards: glass-clear\n", [dusk]));
  expect(byPage.map((d) => d.line)).toEqual([5]);
  // A grey bar over a page that may be black: the header's glass is refused.
  const grey: ThemeIR = {
    ...modern,
    name: "grey",
    light: { ...modern.light, card: "#8a8a8a", foreground: "#1c1c1c" },
  };
  const bar = errors(read("    header: { look: translucent }\n", [grey]));
  expect(bar.map((d) => d.message)).toEqual([
    'On the header of page "home", in light mode, its text would be hard to read on the translucent bar over a dark or light page under it.',
  ]);
  // The theme's own cards, none, are never checked as glass.
  expect(errors(read("    sections: { features: { cards: none } }\n", [dusk]))).toEqual([]);
});

test("every built-in theme reads on every glass look, on the page and its soft and strong bands", () => {
  const refused: string[] = [];
  for (const theme of builtInThemes())
    for (const mode of ["light", "dark"] as const) {
      const tokens = tokensOf(theme, mode, {});
      for (const look of CARDS_LOOKS.slice(1))
        if (
          cardsLowContrast(
            tokens,
            "none",
            glassOpacity(look) ?? 1,
            theme.style.surfaces.bands === "strong",
          ).length
        )
          refused.push(`${theme.name} ${mode} ${look}`);
      for (const look of HEADER_MATERIALS.slice(1))
        if (barLowContrast(tokens, barEnvelope(look) ?? 1).length)
          refused.push(`${theme.name} ${mode} ${look}`);
    }
  // None refused: neo-brutalism's dark muted text was lifted to read on its own card (T3179).
  expect(refused).toEqual([]);
});

test("setSectionLook sets a page's cards and a header's look, and refuses a refused pair", () => {
  const cards = applyOperation({ spec }, "setSectionLook", {
    page: "home",
    section: "page",
    key: "cards",
    value: "glass-clear",
  });
  if (!cards.ok) throw new Error(cards.message);
  expect(cards.files.ux).toContain("cards: glass-clear");
  const header = applyOperation(cards.files, "setSectionLook", {
    page: "home",
    section: "header",
    key: "look",
    value: "floating-glass",
  });
  if (!header.ok) throw new Error(header.message);
  expect(header.files.ux).toContain("look: floating-glass");
  const paired = applyOperation(header.files, "setSectionLook", {
    page: "home",
    section: "header",
    key: "compact",
    value: "scroll",
  });
  expect(paired.ok).toBe(false);
  expect(
    applyOperation({ spec }, "setSectionLook", {
      page: "home",
      section: "page",
      key: "cards",
      value: "glass-dark",
    }).ok,
  ).toBe(false);
});

test("glass is a translucent paint over what is behind, composited as the browser does", () => {
  // The card's colour at 85% over white: 15% of the white shows (not an Oklab mix).
  expect(over("#000000", "#ffffff", 0.85)).toBe("#262626");
  expect(over("#ffffff", "#000000", 0.5)).toBe("#808080");
});

test("cards only where they are drawn: one large quote and a contact without its form have none", () => {
  if (!ir) throw new Error("no ir");
  const more = validateSpec({
    path: "smithable.yml",
    text: spec.replace("      faq:\n", "      faq:\n      testimonials:\n      contact:\n"),
  }).ir;
  if (!more) throw new Error("no ir");
  const r = validateUx(
    {
      path: "smithable.ux.yml",
      text: "smithableUx: 0.1\npages:\n  home:\n    cards: glass-clear\n    sections: { testimonials: { layout: one }, hero: { cards: glass-frosted } }\n",
    },
    more,
  );
  expect(r.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const looks = r.ux?.pages.home?.looks;
  expect(looks?.features?.cards).toBe("glass-clear");
  expect(looks?.testimonials?.cards).toBeUndefined();
  expect(looks?.contact?.cards).toBeUndefined();
  // A split hero's own cards stay in the file and are left out of what is drawn and checked.
  expect(looks?.hero?.cards).toBeUndefined();
});

test("the opaque card that stands in for glass under reduced transparency is checked too", () => {
  const modern = builtInThemes().find((t) => t.name === "modern");
  if (!modern) throw new Error("no modern");
  // A grey primary band with black text: the glass over the band reads, its opaque card not.
  const tokens = {
    ...tokensOf(modern, "light", {}),
    primary: "#808080",
    "primary-foreground": "#000000",
  };
  const card = towards("#808080", "#000000", 0.08);
  expect(contrast("#000000", over(hexOf(card), "#808080", 0.5))).toBeGreaterThanOrEqual(4.5);
  expect(contrast("#000000", hexOf(card))).toBeLessThan(4.5);
  expect(cardsLowContrast(tokens, "primary", 0.5).map((r) => r.text)).toEqual(["band text"]);
});

test("each public header style is read: its own pairs and washes, refused when text would not read", () => {
  const modern = themeNamed("modern");
  if (!modern) throw new Error("no modern");
  for (const look of [
    "own-design",
    "seamless-line",
    "translucent-own",
    "flat-tint",
    "flat-contrast",
  ]) {
    expect(errors(read(`    header: { look: ${look} }\n`)), look).toEqual([]);
  }
  // The inverse bar reads the foreground's surface with the background's text; a theme whose two
  // meet is refused with the place and the style.
  const flat: ThemeIR = {
    ...modern,
    name: "flat",
    light: { ...modern.light, background: "#777777", foreground: "#808080" },
  };
  const inverse = errors(read("    header: { look: flat-contrast }\n", [flat]));
  expect(inverse.map((d) => d.code)).toEqual(["glass-contrast"]);
  // A wash of the primary and the accent is counted: a primary the text does not read on is refused.
  const loud: ThemeIR = {
    ...modern,
    name: "loud",
    light: {
      ...modern.light,
      primary: "#202020",
      accent: "#202020",
      card: "#2a2a2a",
      "card-foreground": "#3a3a3a",
    },
  };
  expect(errors(read("    header: { look: own-design }\n", [loud])).map((d) => d.code)).toEqual([
    "glass-contrast",
  ]);
  // The translucent ones keep a sticky bar; the opaque ones may scroll away.
  expect(errors(read("    header: { look: translucent-own, position: scrolling }\n"))).toHaveLength(
    1,
  );
  expect(errors(read("    header: { look: flat-tint, position: scrolling }\n"))).toEqual([]);
});
