import { validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import type { Spec } from "../engine";
import type { Selection } from "../preview";
import { selectedButton } from "./SelectedButton";

test("the Builder shows the part a button leads to, and offers each page's parts", () => {
  const { ir } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Studio }
pages:
  home:
    route: /
    landing:
      hero: { button: { section: visit } }
      visit: { contact: }
      footer:
`,
  });
  const picked = { concept: "text:pages.home.hero.button", label: "Get started" } as Selection;
  const button = selectedButton(picked, { ir } as Spec);
  expect(button?.target).toBe("home#visit");
  // Not the hero it sits in, and not the footer.
  expect(button?.destinations).toEqual([
    ["home", "Home"],
    ["home#visit", "Home: Visit"],
  ]);
});

test("the hero a button sits in is offered only when the button leads to it", () => {
  const { ir } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Studio }
pages:
  home:
    route: /
    landing:
      hero: { button: { page: about, section: hero } }
      footer:
  about:
    route: /about
    landing:
      hero:
      footer:
`,
  });
  const picked = { concept: "text:pages.home.hero.button", label: "Get started" } as Selection;
  const values = selectedButton(picked, { ir } as Spec)?.destinations.map(([value]) => value);
  expect(values).toEqual(["home", "about", "about#hero"]);
});
