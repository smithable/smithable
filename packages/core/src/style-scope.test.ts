import { describe, expect, it } from "vitest";
import { checkStyleRule, type StyleRule } from "./style-rule.js";
import { STYLE_CONTRAST_FLOOR, scopeStyleRule, styleContrast } from "./style-scope.js";
import { builtInThemes } from "./theme.js";

const theme = builtInThemes()[0] as NonNullable<ReturnType<typeof builtInThemes>[number]>;
const rule = (text: string): StyleRule => {
  const c = checkStyleRule(text);
  if (!c.ok) throw new Error(c.reason);
  return c.rule;
};

describe("scopeStyleRule", () => {
  const text = '[data-part="title"] { font-weight: 700 }';

  it("places a rule everywhere, on the page, or in the page's section", () => {
    expect(scopeStyleRule(text, { kind: "everywhere" })).toMatchObject({
      ok: true,
      css: '[data-part="title"] {\n  font-weight: 700;\n}\n',
    });
    const page = scopeStyleRule(text, { kind: "page", page: "home" });
    expect(page).toMatchObject({ ok: true, where: { kind: "page", page: "home" } });
    expect(page.ok && page.css).toContain('[data-page="home"] [data-part="title"]');
    const section = scopeStyleRule(text, { kind: "section", page: "home", section: "hero" });
    expect(section.ok && section.css).toContain(
      '[data-page="home"] [data-section="hero"] [data-part="title"]',
    );
    expect(page.ok && section.ok && page.hash !== section.hash).toBe(true);
  });

  it("refuses a rule that names its own page, and one that no longer fits once placed", () => {
    expect(
      scopeStyleRule('[data-page="home"] [data-part="title"] { font-weight: 700 }', {
        kind: "everywhere",
      }),
    ).toMatchObject({ ok: false, reason: expect.stringContaining("asked, not written") });
    const deep = '[data-kit="a"] [data-part="b"] [data-part="c"] { font-weight: 700 }';
    expect(scopeStyleRule(deep, { kind: "section", page: "home", section: "hero" }).ok).toBe(false);
  });
});

describe("styleContrast", () => {
  it("says nothing for a rule without colours, and never says fine", () => {
    expect(styleContrast(rule('[data-part="title"] { font-weight: 700 }'), theme)).toEqual([]);
    expect(
      styleContrast(rule('[data-part="title"] { color: #000; background-color: #fff }'), theme),
    ).toEqual([]);
  });

  it("warns of low contrast in each mode, with the ratio and the floor", () => {
    const low = styleContrast(
      rule('[data-part="title"] { color: #777; background-color: #888 }'),
      theme,
    );
    expect(low.map((w) => [w.mode, w.verdict])).toEqual([
      ["light", "low"],
      ["dark", "low"],
    ]);
    expect(low[0]?.text).toContain(`${STYLE_CONTRAST_FLOOR}:1`);
  });

  it("works theme variables out per mode", () => {
    const pair = rule(
      '[data-part="title"] { color: var(--foreground); background-color: var(--background) }',
    );
    expect(styleContrast(pair, theme)).toEqual([]);
    const same = rule(
      '[data-part="title"] { color: var(--background); background-color: var(--background) }',
    );
    expect(styleContrast(same, theme).every((w) => w.verdict === "low")).toBe(true);
  });

  it("says unknown, not fine, for an inherited side, a gradient or a mix", () => {
    for (const text of [
      '[data-part="title"] { color: #000 }',
      '[data-part="title"] { color: #000; background: linear-gradient(#fff, #eee) }',
      '[data-part="title"] { color: color-mix(in oklab, #000 50%, #fff); background-color: #fff }',
    ])
      expect(styleContrast(rule(text), theme).map((w) => w.verdict)).toEqual([
        "unknown",
        "unknown",
      ]);
  });
});
