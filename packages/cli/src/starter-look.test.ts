import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { checkSpecFiles, eligiblePictures, STARTER_TEXTS } from "@smithable/ai";
import {
  THEME_PRESETS,
  themeCharacters,
  validateContent,
  validateSpec,
  validateUx,
} from "@smithable/core";
import { expect, test } from "vitest";
import {
  type LibraryVersion,
  planStyle,
  rebuildRecords,
  type VersionEntry,
} from "./picture-style.js";
import { creationStyle } from "./pictures.js";
import { OFFERED_STARTERS, STARTER_ASSETS } from "./starters.gen.js";

// Keep each set of heroes pinned to the library used to pick them. Include
// hero-capable samples and only the fields needed to identify and rank them.
function heroes(file: string) {
  const library: { version: string; entries: Omit<VersionEntry, "url" | "alt">[] } = JSON.parse(
    readFileSync(new URL(file, import.meta.url), "utf8"),
  );
  return {
    version: library.version,
    entries: library.entries.map((e) => ({ ...e, url: "", alt: "" })),
  };
}
const original = heroes("./starter-heroes.test.json");
const styled = heroes("./styled-heroes.test.json");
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
        const kind = hero.image?.kind;
        const style =
          kind === "photograph" ? "photographs" : kind === "ai-drawn" ? "ink-wash" : undefined;
        const library = style ? styled : original;
        // A split hero's picture is framed, half the page wide: a sample's width is enough there.
        const index = library.entries
          .filter(style ? (e) => e.style === style : creationStyle)
          .map((e) => (layout === "split" && e.kind === "sample" ? { ...e, kind: "hero" } : e));
        const label = `${name}/${page.id} ${src} (library ${library.version})`;
        const bytes = STARTER_ASSETS[name]?.[`public/${src}`];
        if (!bytes) throw Error(`Missing ${label}`);
        const digest = createHash("sha256").update(Buffer.from(bytes, "base64")).digest("hex");
        const entry = index.find((e) => e.sha256 === digest);
        if (!entry) throw Error(`No library hero matches ${label}`);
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

test("Booking packages the illustrated gallery separately from record pictures", () => {
  const files = OFFERED_STARTERS.booking;
  const assets = STARTER_ASSETS.booking;
  if (!files || !assets) throw Error("Missing Booking starter");
  const ir = validateSpec({ path: "smithable.yml", text: files["smithable.yml"] ?? "" }).ir;
  if (!ir) throw Error("Invalid Booking starter");
  const content = validateContent(
    { path: "smithable.content.yml", text: files["smithable.content.yml"] ?? "" },
    ir,
  ).content;
  const pages = content?.pages;
  const hero = pages?.home?.sections?.hero?.image;
  expect(hero).toMatchObject({ src: "images/hero.webp", generated: true, kind: "ai-drawn" });
  expect(pages?.about?.sections?.story?.image).toEqual(hero);
  const items = pages?.home?.sections?.gallery?.items;
  expect(items).toHaveLength(3);
  const samples = [0, 1, 2].map((n) => assets[`public/images/samples/${n}.webp`]);
  for (const sample of samples) expect(sample).toBeTruthy();
  for (const { image } of items ?? []) {
    expect(image).toMatchObject({ generated: true, kind: "ai-drawn" });
    if (!image || typeof image !== "object" || !("src" in image))
      throw Error("Missing gallery image");
    const bytes = assets[`public/${image.src}`];
    expect(bytes).toBeTruthy();
    expect(samples).not.toContain(bytes);
  }
});

// Freeze the published entries for the refreshed starter assets and the ink-wash burger.
const pictureMatches: {
  version: string;
  entries: Omit<VersionEntry, "url" | "alt" | "tags">[];
  expected: Record<string, Record<string, string>>;
} = JSON.parse(
  readFileSync(new URL("./starter-picture-matches.test.json", import.meta.url), "utf8"),
);
const pictureLibrary: LibraryVersion = {
  version: pictureMatches.version,
  styles: [],
  entries: pictureMatches.entries.map((entry) => ({ ...entry, url: "", alt: "", tags: [] })),
};

for (const [starter, expected] of Object.entries(pictureMatches.expected)) {
  test(`${starter} reconstructs the restored starter picture records`, (context) => {
    const dir = mkdtempSync(join(tmpdir(), "starter-picture-matches-"));
    context.onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const assets = STARTER_ASSETS[starter];
    if (!assets) throw Error(`Missing ${starter} starter assets`);
    for (const [file, bytes] of Object.entries(assets)) {
      if (!file.startsWith("public/images/")) continue;
      const target = join(dir, file);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, Buffer.from(bytes, "base64"));
    }
    const records = rebuildRecords(dir, pictureLibrary, true);
    for (const [file, id] of Object.entries(expected)) {
      expect(records[file], `${starter}/${file}`).toMatchObject({
        entry: id,
        version: pictureLibrary.version,
      });
    }
    if (starter === "kiosk") {
      const file = "samples/food-burger.webp";
      const recordPath = join(dir, "public/images/pictures.json");
      writeFileSync(recordPath, JSON.stringify(records));
      const plan = planStyle(dir, pictureLibrary, "ink-wash");
      expect(plan.writes.find((write) => write.file === file)?.entry.id).toBe("food-burger-ink");

      const edited = Buffer.from("A customer's replacement");
      const editedPath = join(dir, "public/images", file);
      writeFileSync(editedPath, edited);
      const afterEdit = planStyle(dir, pictureLibrary, "ink-wash");
      expect(afterEdit.kept).toContain(file);
      expect(afterEdit.writes.find((write) => write.file === file)).toBeUndefined();
      expect(readFileSync(editedPath)).toEqual(edited);
    }
  });
}
