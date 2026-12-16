// After pnpm build, run node scripts/booking-options.mjs [path/to/smithable-images].
// These are candidates. Each combination still needs the operation layer's cross-file checks.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { eligiblePictures } from "../packages/ai/dist/index.js";
import { projectFiles } from "../packages/cli/dist/op-files.js";
import {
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const library = process.argv[2]
    ? JSON.parse(readFileSync(join(process.argv[2], "index.json"), "utf8"))
    : [];
  console.log(JSON.stringify(bookingOptions(undefined, library), null, 2));
}
