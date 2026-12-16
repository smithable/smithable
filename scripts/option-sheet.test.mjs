import { expect, test } from "vitest";
import { projectFiles } from "../packages/cli/dist/op-files.js";
import {
  applyOperations,
  DISPLAY_FONTS,
  FONTS,
  THEME_PRESETS,
} from "../packages/core/dist/index.js";
import { bookingOptions, bookingScore, bookingTrials } from "./booking-options.mjs";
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

test("booking trials keep the starter unchanged and exercise both full-width layouts", () => {
  const files = projectFiles("examples/booking", []);
  const original = structuredClone(files);
  const { trials, rejected } = bookingTrials(files);
  for (const item of rejected) expect(item.reason).toBeTruthy();
  expect(files).toEqual(original);
  expect(trials[0]).toMatchObject({ name: "control", steps: [] });
  expect(new Set(trials.map((t) => t.digest)).size).toBe(trials.length);
  for (const layout of ["cover", "photo"]) {
    const trial = trials.find((t) => t.name === `coastal-${layout}`);
    expect(trial.steps.at(-1)).toMatchObject({
      op: "setSectionLook",
      args: { key: "layout", value: layout },
    });
    expect(applyOperations(files, trial.steps).files).toEqual(trial.files);
  }
}, 30000);

test("booking score needs twelve distinct usable views and measures action space", () => {
  const views = ["home", "schedule", "member"].flatMap((page) =>
    [390, 1440].flatMap((width) =>
      ["dark", "light"].map((mode) => ({
        key: [page, width, mode].join("-"),
        height: 800,
        bottom: 600,
        issues: [],
      })),
    ),
  );
  expect(bookingScore(views)).toBe(25);
  expect(() => bookingScore([...views.slice(1), views[1]])).toThrow(/Incomplete/);
  expect(bookingScore(views.with(0, { ...views[0], issues: ["clipping"] }))).toBeNull();
  expect(bookingScore(views.with(0, { ...views[0], bottom: null }))).toBeNull();
});
