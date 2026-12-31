import type { SpecIR } from "@smithable/core";
import { expect, test } from "vitest";
import type { StyleProposal } from "../api";
import { recordVisit } from "../preview-coverage";
import { styleBarWarnings, styleWhereText } from "./StyleBar";
import { styleRuleApplies } from "./StyleRules";

const style = (where: StyleProposal["where"], warnings: string[] = []): StyleProposal => ({
  kind: "style",
  id: "p1",
  css: '[data-kit="card"] {\n  color: #777777;\n}\n',
  selector: '[data-kit="card"]',
  hash: "h",
  where,
  revision: "r",
  warnings,
});

test("each warning is its own line, and none stops the person (T3060)", () => {
  const low = "Low contrast in light mode: #777777 on the background.";
  const unknown = "Contrast unknown in dark mode: the text's background is not known.";
  const everywhere = style({ kind: "everywhere" }, [low, unknown]);
  const desktop = recordVisit(new Map(), { page: "home", width: "desktop" }, "h");
  const twoWidths = recordVisit(desktop, { page: "home", width: "phone" }, "h");
  // Shown on home only, at one width, reaching nothing there: every warning says so.
  expect(styleBarWarnings(everywhere, ["home", "shop"], desktop, 0)).toEqual([
    low,
    unknown,
    "It reaches nothing on this page.",
    "It also applies on pages not opened while this was shown: shop.",
    "Shown at: desktop.",
    "Not opened at tablet width: home.",
    "Not opened at phone width: home.",
  ]);
  // The preview could not count: said as unknown, not as nothing.
  expect(styleBarWarnings(style({ kind: "everywhere" }), ["home"], twoWidths, null)).toEqual([
    "What it reaches on this page is unknown.",
    "Shown at: desktop, phone.",
    "Not opened at tablet width: home.",
  ]);
  // A page rule reaches only its page: the other pages are not warned of.
  expect(
    styleBarWarnings(style({ kind: "page", page: "home" }), ["home", "shop"], desktop, 3),
  ).toEqual([
    "Shown at: desktop.",
    "Not opened at tablet width: home.",
    "Not opened at phone width: home.",
  ]);
});

test("where it applies, in the bar's words", () => {
  expect(styleWhereText({ kind: "everywhere" })).toBe("on every page");
  expect(styleWhereText({ kind: "section", page: "home", section: "hero" })).toBe(
    "in the section hero on the page home",
  );
});

test("an applied rule whose page or section is gone no longer applies (T3060)", () => {
  const ir = { pages: [{ id: "home", sections: [{ name: "hero" }] }] } as unknown as SpecIR;
  const rule = (scope: string) => `${scope}[data-kit="card"] { color: #777777 }`;
  expect(styleRuleApplies(rule(""), ir)).toBe(true);
  expect(styleRuleApplies(rule('[data-page="home"] '), ir)).toBe(true);
  expect(styleRuleApplies(rule('[data-page="home"] [data-section="hero"] '), ir)).toBe(true);
  expect(styleRuleApplies(rule('[data-page="shop"] '), ir)).toBe(false);
  expect(styleRuleApplies(rule('[data-page="home"] [data-section="team"] '), ir)).toBe(false);
});
