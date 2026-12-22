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
