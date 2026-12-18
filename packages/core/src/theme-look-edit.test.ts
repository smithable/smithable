import { expect, test } from "vitest";
import { validateSpec } from "./spec.js";
import { stageThemeSelection } from "./theme-look-edit.js";
import { FONTS } from "./theme-style.js";

const crm = Object.values(
  import.meta.glob("../../../examples/crm/smithable.yml", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
)[0] as string;
const ir = validateSpec({ path: "smithable.yml", text: crm }).ir;
if (!ir) throw new Error("invalid spec");
const project = (uxText: string) => ({ ir, uxText, themes: [] });
const font = FONTS[1] as string;

test("Look tries a font, a density and a color on as it tries a theme (T4161)", () => {
  const staged = stageThemeSelection(project("smithableUx: 0.1\n"), {
    font,
    density: "compact",
    primary: "#336699",
  });
  expect(staged.ux.theme.density).toBe("compact");
  expect(staged.ux.theme.font).toBe(font);
  expect(staged.ux.theme.primary).toBe("#336699");
  // Staged only: the text it came from is the caller's and is not touched.
  expect(staged.uxText).toContain("density: compact");
});

test("a setting tried back to the theme's own is a reset, applied before the rest", () => {
  const authored = `smithableUx: 0.1\ntheme:\n  density: compact\n  brand:\n    font: ${font}\n`;
  const staged = stageThemeSelection(project(authored), {
    density: "comfortable",
    resets: [{ key: "font" }],
  });
  expect(staged.ux.theme.density).toBe("comfortable");
  expect(staged.ux.theme.font).toBeUndefined();
  // Nothing to set, only a reset: the preset and the rest stay as they are.
  const only = stageThemeSelection(project(authored), { resets: [{ key: "density" }] });
  // Back to the theme's own: the key is gone from the text, the default is what reads.
  expect(only.uxText).not.toContain("density:");
  expect(only.ux.theme.density).toBe("comfortable");
  expect(only.ux.theme.font).toBe(font);
  // No key and no reset writes nothing.
  expect(stageThemeSelection(project(authored), {}).uxText).toBe(authored);
});
