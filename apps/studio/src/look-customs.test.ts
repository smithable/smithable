import { expect, it } from "vitest";
import { customPages, isCustom } from "./look-customs";

const ux = `
theme: { preset: warm }
pages:
  home:
    theme: { preset: playful, brand: { font: Lora } }
    field: none
    sections:
      hero: { layout: split }
      faq: {}
  pricing:
    cards: glass
  sample:
    frame: site
    columns: 2
  about: {}
  empty:
`;

it("lists the pages and sections with a choice of their own, an explicit none included", () => {
  const pages = customPages(ux);
  expect(pages.map((page) => page.id)).toEqual(["home", "pricing"]);
  const [home] = pages;
  expect(home?.customs).toEqual([
    { key: "theme.preset", value: "playful" },
    { key: "theme.brand.font", value: "Lora" },
    { key: "field", value: "none" },
  ]);
  // A section with nothing set is not custom.
  expect(home?.sections).toEqual([{ name: "hero", customs: [{ key: "layout", value: "split" }] }]);
});

it("marks only what the page says itself, never what it inherits", () => {
  const [home] = customPages(ux);
  expect(isCustom(home?.customs ?? [], "theme.brand.font")).toBe(true);
  expect(isCustom(home?.customs ?? [], "theme.brand")).toBe(true);
  expect(isCustom(home?.customs ?? [], "theme.density")).toBe(false);
});

it("is empty for an app with no pages, or a file that does not read", () => {
  expect(customPages("theme: { preset: warm }")).toEqual([]);
  expect(customPages("")).toEqual([]);
  expect(customPages(": : :")).toEqual([]);
});
