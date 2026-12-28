import { expect, test } from "vitest";
import { FONTS, themeNamed } from "./theme.js";
import { areaChoices, themeCharacters } from "./theme-characters.js";
import { THEME_AREAS } from "./ux/theme.js";

test("each area has two different looks, from built-in presets and faces", () => {
  for (const area of THEME_AREAS) {
    const [usual, distinctive] = areaChoices(area);
    expect(themeNamed(usual.preset), area).toBeDefined();
    expect(themeNamed(distinctive.preset), area).toBeDefined();
    for (const { font } of [usual, distinctive])
      if (font) expect(FONTS as readonly string[]).toContain(font);
    expect(usual, area).not.toEqual(distinctive);
  }
});

test("the order: the usual look first without a seed, and the same order for the same seed", () => {
  const usual = areaChoices("trades");
  expect(usual[0]).toEqual({ preset: "nordic", font: "Instrument Sans" });
  expect(areaChoices("trades", 0)).toEqual(usual);
  expect(areaChoices("trades", 1)).toEqual([usual[1], usual[0]]);
  // Identical inputs, identical first choice, wherever it is asked (a starter, the picker).
  for (const seed of [-3, 2, 7, 12.9])
    expect(areaChoices("food", seed)[0]).toEqual(areaChoices("food", seed)[0]);
  expect(areaChoices("food", -3)).toEqual(areaChoices("food", 3));
});

test("no area suggests a body face that reads poorly on a phone, and street-food is not suggested", () => {
  for (const area of THEME_AREAS)
    for (const choice of areaChoices(area)) {
      const body = choice.font ?? themeNamed(choice.preset)?.font;
      expect(["Archivo Narrow", "Source Sans 3"], `${area} ${choice.preset}`).not.toContain(body);
      expect(themeNamed(choice.preset)?.style.headingFont, area).not.toBe("Archivo Narrow");
    }
});

test("a preset's character lists the areas it is suggested for", () => {
  const nordic = themeCharacters().find((c) => c.preset === "nordic");
  expect(nordic?.areas).toEqual(["booking", "trades", "internal", "property", "product"]);
  expect(themeCharacters().find((c) => c.preset === "street-food")?.areas).toEqual([]);
});
