import { expect, test } from "vitest";
import { STARTER_CODE } from "./starters.gen.js";

test("the Product plan loads its row highlight from the stylesheet under the production content policy", () => {
  const product = STARTER_CODE.product;
  expect(product?.["src/custom/sections/ReleasePlan.tsx"]).not.toMatch(/<style\b/);
  const css = product?.["src/custom/styles.css"];
  expect(css).toContain("@keyframes release-step");
  expect(css).toContain("animation-timeline: view()");
  expect(css).toContain("prefers-reduced-motion: no-preference");
});

test("the Product starter keeps the closing heading off its button, the step text in its row, a flat footer and a clean handoff band (T4208)", () => {
  const css = STARTER_CODE.product?.["src/custom/styles.css"] ?? "";
  // The kit's entry rise is 6rem; here it is smaller than the gap, so the heading never passes the button.
  expect(css).toMatch(/\[data-section="callToAction"\]\s*\{[^}]*--enter-rise:\s*0\.75rem/);
  expect(css).toMatch(/\.release-plan\s*\{[^}]*overflow:\s*clip[^}]*--enter-rise:\s*0\.75rem/);
  // The kit's footer fade is imported after this file at the same weight: the element name must win.
  expect(css).toContain('footer[data-part="footer"]:not(.bg-muted)');
  expect(css).toMatch(
    /--chapter-fade:\s*linear-gradient\(var\(--band-surface\), var\(--band-surface\)\)/,
  );
});
