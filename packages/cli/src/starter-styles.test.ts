import { expect, test } from "vitest";
import { STARTER_CODE } from "./starters.gen.js";

test("the Product plan loads its row highlight from the stylesheet under the production content policy", () => {
  const product = STARTER_CODE.product;
  expect(product?.["src/custom/sections/ReleasePlan.tsx"]).not.toMatch(/<style\b/);
  const css = product?.["src/custom/styles.css"];
  expect(css).toContain("@keyframes release-focus");
  expect(css).toContain("animation-timeline: view()");
  expect(css).toContain("prefers-reduced-motion: no-preference");
});
