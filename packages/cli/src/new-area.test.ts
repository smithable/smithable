import { areaChoices, validateSpec, validateUx } from "@smithable/core";
import { expect, test } from "vitest";
import { withArea } from "./new.js";
import { OFFERED_STARTERS } from "./starters.gen.js";

const product = OFFERED_STARTERS.product as Record<string, string>;
const booking = OFFERED_STARTERS.booking as Record<string, string>;
const theme = (files: Record<string, string>) => {
  const ir = validateSpec({ path: "smithable.yml", text: files["smithable.yml"] ?? "" }).ir;
  if (!ir) throw new Error("invalid spec");
  return validateUx({ path: "smithable.ux.yml", text: files["smithable.ux.yml"] ?? "" }, ir).ux
    ?.theme;
};

test("without an area or a seed a starter's look stays as it is", () => {
  expect(withArea(product)).toBe(product);
  // A seed alone reorders only a starter's own area; this one says none.
  const said: string[] = [];
  expect(withArea(product, undefined, 1, (line) => said.push(line))).toBe(product);
  expect(said).toEqual(["The seed was not used: this starter has no theme area.\n"]);
});

test("an area given: its first look in the picker's order, and the area written", () => {
  for (const seed of [undefined, 0, 1, 4]) {
    const made = theme(withArea(booking, "trades", seed));
    const [first] = areaChoices("trades", seed);
    expect(made?.area).toBe("trades");
    expect({ preset: made?.preset, font: made?.font }).toEqual({
      preset: first.preset,
      font: first.font,
    });
  }
  // The same inputs, the same app.
  expect(withArea(booking, "food", 3)).toEqual(withArea(booking, "food", 3));
});

test("a look the starter's pages cannot take leaves its own, with the area, and says so", () => {
  const said: string[] = [];
  const made = theme(withArea(product, "trades", undefined, (line) => said.push(line)));
  expect(made).toMatchObject({ preset: "editorial", font: "Inter", area: "trades" });
  expect(said).toEqual([
    "The nordic look could not be applied: setTheme would make smithable.ux.yml invalid. The starter keeps its own.\n",
  ]);
});

test("a body face the files already set is kept; a seed turns a starter's own area", () => {
  const own = withArea(booking, "trades");
  const font = (own["smithable.ux.yml"] ?? "").split("Instrument Sans").join("Inter");
  const set = { ...own, "smithable.ux.yml": font };
  expect(theme(withArea(set, "trades", 1))?.font).toBe("Inter");
  expect(theme(withArea(own, undefined, 1))?.preset).toBe(areaChoices("trades", 1)[0].preset);
});
