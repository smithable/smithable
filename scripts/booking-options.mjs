// After pnpm build, run node scripts/booking-options.mjs [path/to/smithable-images].
// These are candidates. Each combination still needs the operation layer's cross-file checks.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { eligiblePictures } from "../packages/ai/dist/index.js";
import { projectFiles } from "../packages/cli/dist/op-files.js";
import {
  applyOperations,
  HEADER_LOOKS,
  SECTION_LOOKS,
  themeNames,
  validateSpec,
  YamlEditor,
} from "../packages/core/dist/index.js";
import { buildThemeSchema } from "../packages/core/dist/theme-schema.js";

const starter = fileURLToPath(new URL("../examples/booking/", import.meta.url));
const choices = (properties) =>
  Object.fromEntries(Object.entries(properties).map(([name, field]) => [name, field.enum]));

export function bookingOptions(files = projectFiles(starter, []), library = []) {
  const { ir, diagnostics } = validateSpec({ path: "smithable.yml", text: files.spec });
  assert(ir, JSON.stringify(diagnostics));
  const home = ir.pages.find((page) => page.route === "/");
  assert(home?.sections.length, "Booking needs a front page with sections");
  const content = new YamlEditor(files.content).get(["pages", home.id]);
  const schema = buildThemeSchema().properties;
  const sections = home.sections.map(({ name, kind }) => ({
    name,
    kind,
    options: Object.fromEntries(
      Object.entries(SECTION_LOOKS[kind] ?? {}).filter(([, values]) => Array.isArray(values)),
    ),
  }));
  // Keep the shipped pictures and their descriptions even without a library checkout.
  const shipped = new Map();
  for (const { name } of sections) {
    const section = content[name];
    for (const part of [section, ...(section?.items ?? [])]) {
      if (part?.image?.src) shipped.set(part.image.src, part.image);
    }
  }
  const { heroes } = eligiblePictures(library, { ir, description: content.description ?? "" });
  return {
    page: home.id,
    themes: themeNames(files.themes),
    fonts: choices(schema.fonts.properties),
    density: schema.density.enum,
    surfaces: choices(schema.surfaces.properties),
    pictures: {
      style: choices(schema.pictures.properties),
      shipped: [...shipped.values()],
      // IDs only. Reading the local index never fetches a picture.
      suggested: heroes.good.map(({ id }) => id),
      heroes: heroes.all.map(({ id }) => id),
    },
    header: HEADER_LOOKS,
    // Preserve the actual order and distinct names even for sections of the same kind.
    sections,
  };
}

export function bookingTrials(files = projectFiles(starter, [])) {
  const options = bookingOptions(files);
  const hero = options.sections.find((s) => s.kind === "hero");
  assert(hero, "Expected a booking hero");
  const preset = new YamlEditor(files.ux).get(["theme", "preset"]);
  const trials = [],
    rejected = [],
    seen = new Set();
  function add(name, steps) {
    const result = steps.length ? applyOperations(files, steps) : { ok: true, files };
    if (!result.ok) {
      rejected.push({
        name,
        steps,
        reason: result.message,
        diagnostics: result.diagnostics.map((d) => d.message),
      });
      return;
    }
    const digest = createHash("sha256")
      .update(JSON.stringify([result.files.spec, result.files.ux, result.files.content]))
      .digest("hex");
    if (seen.has(digest)) return;
    seen.add(digest);
    trials.push({ name, steps, digest, files: result.files });
  }
  add("control", []);
  const look = (key, value) => ({
    op: "setSectionLook",
    args: { page: options.page, section: hero.name, key, value },
  });
  for (const theme of new Set([preset, "coastal", "warm-service", "sage-garden"])) {
    assert(options.themes.includes(theme), `Unknown booking preset ${theme}`);
    const base = theme === preset ? [] : [{ op: "setTheme", args: { preset: theme } }];
    add(theme, base);
    for (const layout of hero.options.layout) {
      add(`${theme}-${layout}`, [...base, look("layout", layout)]);
    }
    for (const density of options.density)
      add(`${theme}-${density}`, [...base, { op: "setTheme", args: { density } }]);
    for (const field of hero.options.field.filter((x) => x !== "none")) {
      add(`${theme}-${field}`, [...base, look("layout", "plain"), look("field", field)]);
    }
  }
  return { trials, rejected };
}

// Fraction of the first screen left below each action. Never reward a missing action.
export function bookingScore(views) {
  const slots = new Set(views.map((v) => v.key));
  for (const page of ["home", "schedule", "member"])
    for (const width of [390, 1440])
      for (const mode of ["light", "dark"])
        assert(slots.has([page, width, mode].join("-")), "Incomplete booking run");
  assert.equal(views.length, 12);
  if (views.some((v) => v.issues.length || !(v.bottom > 0 && v.bottom <= v.height))) return null;
  return Number(
    ((100 * views.reduce((sum, v) => sum + 1 - v.bottom / v.height, 0)) / views.length).toFixed(2),
  );
}

/** The score of the front page alone, from its four views: schedule and member make up 8 of the 12, so a hero change shows here (T3817). */
export function bookingHomeScore(views) {
  const home = views.filter((v) => v.key.startsWith("home-"));
  assert.equal(home.length, 4, "Incomplete booking run");
  if (home.some((v) => v.issues.length || !(v.bottom > 0 && v.bottom <= v.height))) return null;
  return Number(
    ((100 * home.reduce((sum, v) => sum + 1 - v.bottom / v.height, 0)) / home.length).toFixed(2),
  );
}

/** The hero layout a trial's own UX file asks for, read from the file and never from the trial's name. */
export function heroLayout(files) {
  const { page, sections } = bookingOptions(files);
  const hero = sections.find((s) => s.kind === "hero");
  return new YamlEditor(files.ux).get(["pages", page, "sections", hero.name, "layout"]);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const library = process.argv[2]
    ? JSON.parse(readFileSync(join(process.argv[2], "index.json"), "utf8"))
    : [];
  console.log(JSON.stringify(bookingOptions(undefined, library), null, 2));
}
