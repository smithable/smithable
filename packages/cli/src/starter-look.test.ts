import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { checkSpecFiles, eligiblePictures, STARTER_TEXTS } from "@smithable/ai";
import {
  THEME_PRESETS,
  themeCharacters,
  validateContent,
  validateSpec,
  validateUx,
} from "@smithable/core";
import { expect, test } from "vitest";
import type { VersionEntry } from "./picture-style.js";
import { creationStyle } from "./pictures.js";
import { OFFERED_STARTERS, STARTER_ASSETS } from "./starters.gen.js";

// All heroes (including hero-capable samples) in the pinned library, with only
// the fields used for ranking and identifying the shipped bytes. No network.
const library: { version: string; entries: Omit<VersionEntry, "url" | "alt">[] } = JSON.parse(
  readFileSync(new URL("./starter-heroes.test.json", import.meta.url), "utf8"),
);
const index = library.entries.filter(creationStyle).map((e) => ({ ...e, url: "", alt: "" }));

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
    const text = files["smithable.content.yml"];
    const content = text
      ? validateContent({ path: "smithable.content.yml", text }, ir).content
      : undefined;
    const first = ir.pages.find((p) => p.pattern.kind === "landing");
    for (const page of ir.pages) {
      if (page.pattern.kind !== "landing") continue;
      const look = ux.pages[page.id];
      const preset = look?.theme?.preset ?? ux.theme.preset;
      expect(presets, page.id).toContain(preset);
      for (const section of page.pattern.sections) {
        if (section.kind !== "hero") continue;
        const layout = look?.looks?.[section.name]?.layout;
        // A stage draws the live list. A plain hero draws only text.
        if (layout === "stage" || layout === "plain") continue;
        const copy = content?.pages[page.id];
        const hero = copy?.sections?.[section.name];
        const src = hero?.image?.src;
        if (!src) {
          expect(["cover", "photo", "inset", "tiles"], page.id).not.toContain(layout);
          continue;
        }
        const label = `${name}/${page.id} ${src} (library ${library.version})`;
        const bytes = STARTER_ASSETS[name]?.[`public/${src}`];
        if (!bytes) throw Error(`Missing ${label}`);
        const digest = createHash("sha256").update(Buffer.from(bytes, "base64")).digest("hex");
        const entry = index.find((e) => e.sha256 === digest);
        if (!entry) throw Error(`No creation hero matches ${label}`);
        // Creation fills the first landing page. A secondary page describes its
        // own offering in the page title and hero subtitle, independent of the app.
        const about =
          page === first
            ? { description: STARTER_TEXTS[name]?.text ?? name, ir, content }
            : { description: [copy?.title, hero?.subtitle].join(" ") };
        const choices = eligiblePictures(index, about).heroes.good;
        expect(
          choices.map((e) => e.id),
          label,
        ).toContain(entry.id);
      }
    }
  });
}
