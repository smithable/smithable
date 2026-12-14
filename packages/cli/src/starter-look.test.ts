import { checkSpecFiles } from "@smithable/ai";
import { THEME_PRESETS, themeCharacters, validateSpec, validateUx } from "@smithable/core";
import { expect, test } from "vitest";
import { OFFERED_STARTERS } from "./starters.gen.js";

const gallery = themeCharacters();
test("every preset has one character in gallery order and flags concrete exclusions", () => {
  expect(gallery.map((t) => t.preset)).toEqual(THEME_PRESETS);
  expect(new Set(gallery.map((t) => t.preset)).size).toBe(gallery.length);
  for (const theme of gallery) expect(theme.character, theme.preset).toMatch(/.+\. Avoid .+/);
  expect(gallery.find((t) => t.preset === "stillwater")?.avoid).toContain("card-grid");
});

for (const [name, files] of Object.entries(OFFERED_STARTERS)) {
  test(`${name} has a known look and passes the draft checks with its actual hero content`, () => {
    expect(checkSpecFiles(files)).toEqual([]);
    const ir = validateSpec({ path: "smithable.yml", text: files["smithable.yml"] ?? "" }).ir;
    if (!ir) throw Error(`Invalid starter ${name}`);
    const ux = validateUx(
      { path: "smithable.ux.yml", text: files["smithable.ux.yml"] ?? "smithableUx: 0.1" },
      ir,
    ).ux;
    if (!ux) throw Error(`Invalid look for ${name}`);
    const presets = gallery.map((t) => t.preset);
    expect(presets).toContain(ux.theme.preset);
    for (const page of ir.pages) {
      if (page.pattern.kind !== "landing") continue;
      const look = ux.pages[page.id];
      const preset = look?.theme?.preset ?? ux.theme.preset;
      expect(presets, page.id).toContain(preset);
    }
  });
}
