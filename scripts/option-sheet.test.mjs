import { expect, test } from "vitest";
import { projectFiles } from "../packages/cli/dist/op-files.js";
import {
  applyOperations,
  DISPLAY_FONTS,
  FONTS,
  THEME_PRESETS,
} from "../packages/core/dist/index.js";
import { bookingOptions } from "./booking-options.mjs";
import { cases, checkCases } from "./option-sheet.mjs";

test("the option sheet has exactly one case per registered look and font", () => {
  checkCases(cases);
});

test("booking choices follow the registries and only include readable body fonts", () => {
  const options = bookingOptions();
  expect(options.themes).toEqual([...THEME_PRESETS]);
  expect(options.fonts.body).toEqual(FONTS.filter((font) => !DISPLAY_FONTS.includes(font)));
  expect(options.fonts.heading).toEqual(FONTS);
  const values = {
    header: options.header.look,
    field: options.sections.flatMap(({ options }) => options.field ?? []),
    cards: options.sections.flatMap(({ options }) => options.cards ?? []),
  };
  for (const { slot, name } of cases) {
    if (slot !== "font") expect(values[slot]).toContain(name);
  }
  expect(options.pictures.shipped.length).toBeGreaterThan(0);
  expect(options.pictures.heroes).toEqual([]);
});

test("booking options follow section moves and pick up new library entries offline", () => {
  const files = projectFiles("examples/booking", []);
  const moved = applyOperations(files, [
    { op: "moveSection", args: { page: "home", section: "faq", before: "classes" } },
  ]);
  if (!moved.ok) throw new Error(moved.message);
  const options = bookingOptions(moved.files, [
    { id: "local-yoga", kind: "hero", tags: ["yoga", "booking"] },
    { id: "local-mark", kind: "logo", tags: ["yoga"] },
  ]);
  const names = options.sections.map(({ name }) => name);
  expect(names.indexOf("faq")).toBe(names.indexOf("classes") - 1);
  expect(options.pictures.heroes).toEqual(["local-yoga"]);
});
