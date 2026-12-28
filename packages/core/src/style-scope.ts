// Where a proposed style rule applies, and what can be said of its contrast before it is applied
// (docs/design/smith-style-rules.md, "Where it applies" and "Before it is applied").
import { contrast, hexOf } from "./color.js";
import {
  checkStyleRule,
  type StyleRefusal,
  type StyleRule,
  type StyleWhere,
  serializeStyleRule,
  styleRuleHash,
  styleRuleId,
} from "./style-rule.js";
import type { ThemeIR } from "./theme.js";

/** A rule placed where the person chose, checked, with what Apply carries. */
export type ScopedStyleRule = {
  ok: true;
  rule: StyleRule;
  where: StyleWhere;
  css: string;
  hash: string;
  id: string;
};

/**
 * Places a rule written for any page (kit hooks only, no page or section) where the person chose:
 * everywhere as it is, or inside the page, or inside the section on that page. The result is
 * checked again by the serialiser (scope, hooks, values), as a rule typed by hand is.
 */
export function scopeStyleRule(text: string, where: StyleWhere): ScopedStyleRule | StyleRefusal {
  const checked = checkStyleRule(text);
  if (!checked.ok) return checked;
  if (checked.where.kind !== "everywhere")
    return {
      ok: false,
      part: checked.where.page,
      reason: "the rule names its own page or section; where it applies is asked, not written",
    };
  const prefix =
    where.kind === "everywhere"
      ? []
      : where.kind === "page"
        ? [[{ hook: "page" as const, value: where.page }]]
        : [
            [{ hook: "page" as const, value: where.page }],
            [{ hook: "section" as const, value: where.section }],
          ];
  const placed: StyleRule = { ...checked.rule, selector: [...prefix, ...checked.rule.selector] };
  let css: string;
  try {
    css = serializeStyleRule(placed);
  } catch {
    return { ok: false, part: text, reason: "the rule does not fit where it was asked to apply" };
  }
  return {
    ok: true,
    rule: placed,
    where,
    css,
    hash: styleRuleHash(placed),
    id: styleRuleId(placed),
  };
}

/** The floor the theme check holds text to (theme-fit.ts, the parser's contrast errors). */
export const STYLE_CONTRAST_FLOOR = 4.5;

export type StyleContrast = {
  mode: "light" | "dark";
  verdict: "low" | "unknown";
  text: string;
};

/** A plain colour of the rule as hex in a mode, or undefined when it cannot be worked out. */
function plain(value: string, tokens: Record<string, string>): string | undefined {
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(value);
  if (short)
    return `#${short
      .slice(1)
      .map((d) => `${d}${d}`)
      .join("")}`.toLowerCase();
  if (/^#[0-9a-f]{6}$/i.test(value)) return value.toLowerCase();
  const v = /^var\(--([a-z0-9-]+)\)$/.exec(value);
  const token = v ? tokens[v[1] as string] : undefined;
  return token ? hexOf(token) : undefined;
}

/**
 * The rule's contrast in light and dark: a line for each mode where its text colour on its
 * background falls under the floor, and one saying unknown where it cannot be worked out (a
 * gradient, a colour with alpha, a colour mix, or a background or text colour the part only
 * inherits). A rule that sets neither colour says nothing. Fine is never said.
 */
export function styleContrast(rule: StyleRule, theme: ThemeIR): StyleContrast[] {
  const value = (p: string) => rule.declarations.find((d) => d.property === p)?.value;
  const color = value("color");
  const background = value("background-color") ?? value("background");
  if (color === undefined && background === undefined) return [];
  const modes = theme.modes === "both" ? (["light", "dark"] as const) : [theme.modes];
  return modes.flatMap((mode): StyleContrast[] => {
    const tokens = theme[mode] as Record<string, string>;
    const fg = color === undefined ? undefined : plain(color, tokens);
    const bg = background === undefined ? undefined : plain(background, tokens);
    if (!fg || !bg)
      return [
        {
          mode,
          verdict: "unknown",
          text: `Contrast in ${mode} mode is unknown: ${
            color === undefined || background === undefined
              ? "the rule sets only one of text and background, the other is inherited"
              : "a colour here is a gradient, a mix or see-through"
          }.`,
        },
      ];
    const ratio = contrast(fg, bg);
    return ratio < STYLE_CONTRAST_FLOOR
      ? [
          {
            mode,
            verdict: "low",
            text: `Low contrast in ${mode} mode: ${ratio.toFixed(1)}:1, text needs ${STYLE_CONTRAST_FLOOR}:1 to read.`,
          },
        ]
      : [];
  });
}
