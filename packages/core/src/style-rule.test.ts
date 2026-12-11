import { describe, expect, it } from "vitest";
import {
  checkStyleRule,
  STYLE_BLOCK_END,
  STYLE_BLOCK_START,
  STYLE_BOUNDS,
  STYLE_RULE_MAX,
  type StyleRule,
  serializeStyleRule,
  styleRuleId,
  styleRuleIds,
  withoutStyleMarkers,
  withoutStyleRule,
  withStyleRule,
} from "./style-rule.js";

const rule = (text: string): StyleRule => {
  const c = checkStyleRule(text);
  if (!c.ok) throw new Error(`${c.part}: ${c.reason}`);
  return c.rule;
};
const refused = (text: string) => {
  const c = checkStyleRule(text);
  return c.ok ? undefined : c.part;
};

describe("checkStyleRule", () => {
  it("parses a page's rule and says where it applies", () => {
    const c = checkStyleRule(
      '[data-page="home"] [data-kit="model-table"] [data-field="price"] { font-weight: bold; }',
    );
    expect(c).toMatchObject({ ok: true, where: { kind: "page", page: "home" } });
    expect(
      checkStyleRule('[data-page="home"] [data-section="hero"] { color: var(--primary) }'),
    ).toMatchObject({
      where: { kind: "section", page: "home", section: "hero" },
    });
    expect(checkStyleRule('[data-part="title"] { color: #333 }')).toMatchObject({
      where: { kind: "everywhere" },
    });
  });

  it("refuses selectors off the kit's hooks", () => {
    expect(refused(".price { color: red }")).toBe(".price");
    expect(refused("* { color: #000 }")).toBe("*");
    expect(refused('[data-part="title"]:has(a) { color: #000 }')).toBe(":has(a)");
    expect(refused('[data-tone="danger"] { color: #000 }')).toBe('[data-tone="danger"]');
    expect(refused('div[data-part="title"] { color: #000 }')).toBe('div[data-part="title"]');
  });

  it("anchors a section to its page and a page's rule to the front", () => {
    expect(refused('[data-section="hero"] { color: #000 }')).toBe("data-section");
    expect(refused('[data-kit="nav"] [data-page="home"] { color: #000 }')).toBe("data-page");
    expect(refused('[data-page="home"][data-kit="nav"] { color: #000 }')).toBe("data-page");
  });

  it("refuses what moves or hides, and what reaches outside", () => {
    for (const property of [
      "display",
      "position",
      "visibility",
      "width",
      "height",
      "overflow",
      "z-index",
      "transform",
      "content",
      "outline",
    ])
      expect(refused(`[data-part="title"] { ${property}: none }`)).toBe(property);
    expect(refused('[data-part="title"] { color: red !important }')).toBe("!important");
    expect(refused('[data-part="title"] { background: url(https://x.test/a.png) }')).toBe("url(");
    expect(refused('@import "x.css"; [data-part="title"] { color: #000 }')).toBe("@import");
    expect(refused('@supports (color: red) { [data-part="title"] { color: #000 } }')).toBe(
      "@supports",
    );
    expect(
      refused('[data-part="title"] { color: #000 } [data-part="label"] { color: #000 }'),
    ).toBeDefined();
    expect(refused('[data-part="title"] { color: #000 /* } */ }')).toBe("/*");
  });

  it("holds each value to its range and units, and never clamps", () => {
    expect(refused('[data-part="title"] { font-size: 3rem }')).toBe("font-size: 3rem");
    expect(refused('[data-part="title"] { font-size: 0.5rem }')).toBe("font-size: 0.5rem");
    expect(refused('[data-part="title"] { padding: 4rem }')).toBe("padding: 4rem");
    expect(refused('[data-part="title"] { padding: 10px }')).toBe("padding: 10px");
    expect(refused('[data-part="title"] { border-width: 9px }')).toBe("border-width: 9px");
    expect(refused('[data-part="title"] { border-radius: 3rem }')).toBe("border-radius: 3rem");
    expect(refused('[data-part="title"] { box-shadow: 0 2px 4px 9px #000 }')).toBe(
      "box-shadow: 0 2px 4px 9px #000",
    );
    expect(refused('[data-part="title"] { line-height: 24px }')).toBe("line-height: 24px");
    expect(refused('[data-part="title"] { color: var(--secret) }')).toBe("color: var(--secret)");
    expect(refused('[data-part="title"] { color: red }')).toBe("color: red");
    expect(
      rule(
        '[data-part="title"] { font-size: 2.5rem; padding: 0 3rem; border: 1px solid var(--border) }',
      ).declarations,
    ).toHaveLength(3);
    expect(
      rule(
        '[data-kit="tile"] { background: linear-gradient(to right, var(--card), var(--muted) 80%) }',
      ).declarations,
    ).toHaveLength(1);
    expect(
      rule(
        '[data-kit="tile"] { box-shadow: 0 4px 12px -2px color-mix(in oklab, var(--foreground) 20%, transparent) }',
      ).declarations,
    ).toHaveLength(1);
  });

  it("keeps type in rem, so text a part passes on is never compounded", () => {
    expect(refused('[data-kit="section"] { font-size: 1.2em }')).toBe("font-size: 1.2em");
    expect(refused('[data-kit="section"] { font-size: 120% }')).toBe("font-size: 120%");
  });

  it("keeps text readable at opacity inside the kit's most faded part", () => {
    const kitMostFaded = 0.5; // opacity-50, the kit's lowest on a visible part
    // A page's rule and a part's rule inside it, both at the floor, inside the kit's faded part.
    expect(STYLE_BOUNDS.opacity.least ** 2 * kitMostFaded).toBeGreaterThanOrEqual(0.3);
    expect(refused('[data-part="help"] { opacity: 0.7 }')).toBe("opacity: 0.7");
  });

  it("leaves most of a phone's width at the most spacing and border", () => {
    const px = 16 * STYLE_BOUNDS.spacing.most * 2 + STYLE_BOUNDS.borderWidth.most * 2;
    expect(390 - px).toBeGreaterThanOrEqual(240);
    // The largest type still fits a ten-letter word on that width (about 0.6em a letter).
    expect(10 * 0.6 * 16 * STYLE_BOUNDS.fontSize.most).toBeLessThanOrEqual(390 - px);
  });

  it("allows only the kit's breakpoints and colour schemes", () => {
    expect(
      rule('@media (max-width: 639px) { [data-part="title"] { font-size: 1rem } }').media,
    ).toBe("(max-width: 639px)");
    expect(refused('@media (max-width: 500px) { [data-part="title"] { font-size: 1rem } }')).toBe(
      "(max-width: 500px)",
    );
  });
});

describe("checkStyleRule's length", () => {
  it("refuses a rule text over the cap before any other check, quickly", () => {
    const long = `[data-part="title"] { color: ${"color-mix(in oklab, ".repeat(200)}#fff 1%, #000) }`;
    const started = Date.now();
    const r = checkStyleRule(long);
    expect(r).toMatchObject({
      ok: false,
      reason: expect.stringContaining(`at most ${STYLE_RULE_MAX}`),
    });
    expect(Date.now() - started).toBeLessThan(50);
  });
});

describe("serializeStyleRule", () => {
  it("never writes see-through text, nor a variable where the shorthand takes an image", () => {
    for (const value of [
      "transparent",
      "#0000",
      "#00000000",
      "color-mix(in oklab, var(--foreground) 10%, transparent)",
    ])
      expect(refused(`[data-part="title"] { color: ${value} }`)).toBe(`color: ${value}`);
    expect(serializeStyleRule(rule('[data-kit="tile"] { background: var(--card) }'))).toContain(
      "background-color: var(--card);",
    );
    expect(refused('[data-kit="tile"] { background: var(--card); background-color: #fff }')).toBe(
      "background-color",
    );
  });

  it("refuses a rule changed after it was checked", () => {
    const r = rule('[data-part="title"] { color: #333 }');
    const tampered = (change: (x: StyleRule) => void) => {
      const copy: StyleRule = JSON.parse(JSON.stringify(r));
      change(copy);
      return () => serializeStyleRule(copy);
    };
    expect(
      tampered((x) => {
        (x.declarations[0] as { value: string }).value = "#333 } body { display: none";
      }),
    ).toThrow();
    expect(
      tampered((x) => {
        (x.declarations[0] as { property: string }).property = "display";
      }),
    ).toThrow();
    expect(
      tampered((x) => {
        (x.selector[0] as { value: string }[])[0] = { value: 'x"] *, [a="' } as never;
      }),
    ).toThrow();
    expect(
      tampered((x) => {
        x.media = "screen";
      }),
    ).toThrow();
    expect(tampered((x) => Object.assign(x, { selector: [] }))).toThrow();
    expect(tampered((x) => delete x.selector[0])).toThrow();
    expect(
      tampered((x) => Object.assign(x, { selector: [[{ hook: "section", value: "hero" }]] })),
    ).toThrow();
  });

  it("writes from the parsed rule, the shadow never on a focused control", () => {
    const r = rule(
      '[data-kit="field"]   [data-part="input"]{box-shadow: 0 1px 2px #0003;color:var(--foreground)}',
    );
    expect(serializeStyleRule(r)).toBe(
      '[data-kit="field"] [data-part="input"] {\n  color: var(--foreground);\n}\n[data-kit="field"] [data-part="input"]:not(:focus-visible) {\n  box-shadow: 0 1px 2px #0003;\n}\n',
    );
  });

  it("is the same for the same rule however it was spaced", () => {
    expect(styleRuleId(rule('[data-part="title"]{color:#333}'))).toBe(
      styleRuleId(rule('[data-part="title"] {\n color: #333;\n}')),
    );
  });
});

describe("the marked block", () => {
  const title = rule('[data-part="title"] { color: var(--primary) }');
  const label = rule('[data-part="label"] { font-style: italic }');

  it("adds and removes a rule, the file's other bytes unchanged", () => {
    const own = "/* mine */\r\n.x { color: red; }"; // no last newline, CRLF: kept as they are
    const one = withStyleRule(own, title);
    if (!one.ok) throw new Error(one.reason);
    expect(one.text.startsWith(own)).toBe(true);
    const two = withStyleRule(`${one.text}.y{}\n`, label);
    if (!two.ok) throw new Error(two.reason);
    expect(styleRuleIds(two.text)).toEqual({
      ok: true,
      ids: [styleRuleId(title), styleRuleId(label)],
    });
    expect(two.text.endsWith(`${STYLE_BLOCK_END}\n.y{}\n`)).toBe(true);
    const back = withoutStyleRule(two.text, styleRuleId(label));
    expect(back).toEqual({ ok: true, text: `${one.text}.y{}\n` });
  });

  it("refuses a rule twice and an unknown id", () => {
    const one = withStyleRule("", title);
    if (!one.ok) throw new Error(one.reason);
    expect(withStyleRule(one.text, title).ok).toBe(false);
    expect(withoutStyleRule(one.text, "r000000000000").ok).toBe(false);
  });

  it("removes only the rule set its id names, refusing one changed by hand", () => {
    const one = withStyleRule("", title);
    if (!one.ok) throw new Error(one.reason);
    const two = withStyleRule(one.text, label);
    if (!two.ok) throw new Error(two.reason);
    const lost = two.text.replace(`/* smithable:rule ${styleRuleId(label)} */\n`, "");
    expect(withoutStyleRule(lost, styleRuleId(title))).toMatchObject({
      ok: false,
      reason: expect.stringContaining("by hand"),
    });
    const edited = two.text.replace("italic", "normal");
    expect(withoutStyleRule(edited, styleRuleId(label)).ok).toBe(false);
    expect(withoutStyleRule(edited, styleRuleId(title)).ok).toBe(true);
  });

  it("refuses broken markers with the line, writing nothing", () => {
    expect(withStyleRule(`a{}\n${STYLE_BLOCK_START}\n`, title)).toMatchObject({
      ok: false,
      reason: expect.stringContaining("line 3"),
    });
    expect(withStyleRule(`${STYLE_BLOCK_END}\n`, title)).toMatchObject({
      ok: false,
      reason: expect.stringContaining("line 1"),
    });
    expect(
      withStyleRule(`${STYLE_BLOCK_START}\n${STYLE_BLOCK_START}\n${STYLE_BLOCK_END}\n`, title),
    ).toMatchObject({
      ok: false,
      reason: expect.stringContaining("line 2"),
    });
    expect(withoutStyleRule(`/* smithable:rule r000000000000 */\n`, "r000000000000")).toMatchObject(
      { ok: false },
    );
  });
});

it("a detached app keeps its rules without Smithable's markers", () => {
  const added = withStyleRule("/* mine */\r\n", rule('[data-kit="card"] { color: #aa0000 }'));
  if (!added.ok) throw new Error(added.reason);
  const plain = withoutStyleMarkers(added.text);
  expect(plain).toBe('/* mine */\r\n\n[data-kit="card"] {\n  color: #aa0000;\n}\n');
  expect(plain).not.toContain("smithable");
  expect(withoutStyleMarkers("/* mine */\n")).toBe("/* mine */\n");
});
