import { validateSpec } from "@smithable/core";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { SpecForm } from "./SpecForm";

// T7021: the site's menu holds groups of the maker's own beside its one named key, the button.
const form = (menu: string) => {
  const spec = `smithable: 0.1
app: { name: Shop }
pages:
  home: { landing: { hero: , prices: { pricing: } } }
  about: { sections: { story: { text: } } }
siteNavigation: ${menu}
`;
  const { ir, diagnostics } = validateSpec({ path: "smithable.yml", text: spec });
  expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  return renderToStaticMarkup(
    <SpecForm files={{ spec } as never} ir={ir as never} run={(async () => true) as never} />,
  );
};

test("a group's links are named, moved and removed, a part of a page among them", () => {
  const shown = form(
    "{ learn: [about, { page: home, section: prices }], button: { page: home, section: prices } }",
  );
  for (const name of ["About", "Home: Prices"])
    expect(shown).toContain(`aria-label="Remove ${name}"`);
  expect(shown).toContain('aria-label="Remove Learn"');
  expect(shown).toContain('<option value="home.prices" selected="">Home: Prices</option>');
  expect(shown).not.toContain("[object Object]");
});

test("a plain list of links is a list to add to, as the app's own menu is", () => {
  const shown = form("[about]");
  expect(shown).toContain('aria-label="Remove About"');
  expect(shown).toContain('<option value="home.prices">Home: Prices</option>');
});
