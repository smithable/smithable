import { expect, it } from "vitest";
import { kitSummary } from "./kit-summary.js";

it("says what the kit does by itself in its own words, the menu that stays in view among them", () => {
  const lines = kitSummary();
  expect(lines.find((l) => l.startsWith("AppShell: "))).toMatch(/menu stays in view/);
  expect(lines.every((l) => /^\w+: .+\.$/.test(l) && !l.includes(".md"))).toBe(true);
  // The landing page's parts have one line together, which says where they are.
  expect(lines.filter((l) => /^(Landing|RecordView)/.test(l))).toEqual([
    "Landing: a landing page's layout and sections (src/kit/Landing*.tsx).",
  ]);
  // Smith reads it on every turn: a short line a file (5,000 until PictureDialog, T930; 5,200
  // until PayLink, T1012; 5,300 until ContactFrame, T1950; 5,400 until ShowWindow, T3087; 5,500
  // until SoundInput, T5064; 5,600 until ConfirmDialog, T5166; 5,700 until SkipLink, T5580;
  // 5,800 until HeroPlace, T6453; 5,900 until NameDialog, T7163; 6,000 until OpeningSign, T7202).
  expect(lines.join("\n").length).toBeLessThan(6200);
});
