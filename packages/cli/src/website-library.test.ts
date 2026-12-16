import { mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { generateApp } from "@smithable/adapter-tanstack";
import { YamlEditor } from "@smithable/core";
import { afterEach, expect, test, vi } from "vitest";
import { cardFiles } from "./card.js";
import { extractImageContexts } from "./image-context.js";
import { templateKitRevision } from "./maintenance.js";
import type { VersionEntry } from "./picture-style.js";
import { taggedContent } from "./picture-style.js";
import { type PlacedPicture, placePictures } from "./pictures.js";
import { extractSiteFacts } from "./site-facts.js";
import { parseSitePersonalMap, projectSitePersonal } from "./site-personal.js";
import { STARTER_ASSETS, STARTERS } from "./starters.gen.js";
import { tempDir } from "./test-dir.js";
import { loadSpec } from "./validate.js";
import { VERSION } from "./version.js";
import { writeAssetManifest } from "./website-assets.js";
import type { WebsiteContext } from "./website-context.js";
import {
  replaceWebsitePersonalArtifacts,
  replaceWebsitePersonalFiles,
  websitePictures,
} from "./website-generation.js";
import { digest } from "./website-input.js";
import { libraryWords, saysLibraryWords } from "./website-library.js";

afterEach(() => vi.unstubAllGlobals());

const url = "https://school.example/";
const bytes = Buffer.from(
  (STARTER_ASSETS.booking as Record<string, string>)["public/images/hero.webp"] ?? "",
  "base64",
);
const alt = "A red car on an open road beside the sea";
const entry: VersionEntry = {
  id: "sea-road-p",
  kind: "hero",
  url: `https://docs.smithable.ai/images/files/${digest(bytes)}.webp`,
  alt,
  tags: ["hero", "road", "car", "driving", "sea"],
  style: "photographs",
  sha256: digest(bytes),
  generated: false,
  credit: {
    page: "https://photos.example/car",
    author: "Pat Example",
    licence: "CC0 1.0",
    fetched: "2026-11-18",
  },
};
const PICTURES = "public/images/pictures.json";
const CREDITS = "public/images/CREDITS.md";
const CONTENT = "smithable.content.yml";

/** A site whose picture label names a person, as this build knows it. */
function site(label = "Anna Road"): WebsiteContext {
  const html =
    `<script type="application/ld+json">${JSON.stringify({ "@type": "LocalBusiness", name: "Corner Driving School", url })}</script>` +
    `<img src="/1.jpg" alt="${label}"><p>Learn with us.</p>`;
  const input = {
    facts: extractSiteFacts(html, url),
    images: extractImageContexts(html, url, "p1"),
    sourceCorpus: {
      version: 1 as const,
      pages: [{ id: "p1", text: "Learn with us.", sha256: digest(Buffer.from("Learn with us.")) }],
    },
    pages: [{ id: "p1", url, html }],
  };
  return {
    input: { ...input, originals: [], facts: { ...input.facts, fields: [], navigation: [] } },
    description: "driving car road",
    heroSubject: "driving car road",
    images: [],
    interpretations: [],
    contentMode: "sample",
    personal: { version: 1, counts: { name: 1, email: 0, phone: 0, address: 0, identity: 0 } },
    personalMap: projectSitePersonal(input).personalMap,
  } as unknown as WebsiteContext;
}

function lastCheck(dir: string, context: WebsiteContext): string {
  try {
    replaceWebsitePersonalArtifacts(dir, context, true);
    return "passes";
  } catch (error) {
    return (error as Error).message;
  }
}

interface Change {
  context?: WebsiteContext;
  /** The library's entry, and the bytes it serves. */
  entry?: VersionEntry;
  served?: Buffer;
  spec?: (editor: YamlEditor) => void;
  /** Between the build's placing of pictures and the compiler. */
  content?: (editor: YamlEditor) => void;
  /** The context of the last check, when not the build's own. */
  checkedAs?: (context: WebsiteContext) => WebsiteContext;
}
/** The booking starter with a hero, a gallery and a mediaText, built around the library's picture. */
async function build(change: Change = {}) {
  const one = change.entry ?? entry;
  vi.stubGlobal("fetch", async (address: string | URL) => {
    const path = String(address);
    if (path.endsWith("latest.json")) return Response.json({ version: "2026-11-20.2" });
    if (path.endsWith(".json"))
      return Response.json({ version: "2026-11-20.2", styles: [], entries: [one] });
    return new Response(new Uint8Array(change.served ?? bytes));
  });
  const context = change.context ?? site();
  const dir = tempDir("website-library-");
  const write = (files: Record<string, string>) => {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), text);
    }
  };
  const load = () => {
    const spec = loadSpec(dir, { out() {}, err() {} });
    if (!spec.ir || !spec.auth) throw new Error("starter spec invalid");
    return { ...spec, ir: spec.ir, auth: spec.auth };
  };
  const starter = { ...(STARTERS.booking as Record<string, string>) };
  const spec = starter["smithable.yml"] ?? "";
  starter["smithable.yml"] = spec.replace(
    /^ {6}gallery:$/m,
    "      gallery:\n      view:\n        mediaText:",
  );
  expect(starter["smithable.yml"]).not.toBe(spec);
  const draft = new YamlEditor(starter[CONTENT] ?? "");
  draft.add(["pages", "home"], "view", { title: "Our lessons", text: "We start on quiet roads." });
  starter[CONTENT] = draft.text;
  const named = new YamlEditor(starter["smithable.yml"] ?? "");
  change.spec?.(named);
  starter["smithable.yml"] = named.text;
  let files = replaceWebsitePersonalFiles(starter, context);
  write(files);
  const io = { out() {}, err() {} };
  const placed = await websitePictures({ context, files, ir: load().ir, io });
  files = replaceWebsitePersonalFiles(files, context);
  const editor = new YamlEditor(files[CONTENT] ?? "");
  change.content?.(editor);
  write({ ...files, [CONTENT]: editor.text });
  placePictures(dir, {}, placed.pictures);
  writeAssetManifest(dir, placed.assets);
  const { ir, auth, content, ux } = load();
  const app = generateApp(ir, {
    smithableVersion: VERSION,
    kitRevision: templateKitRevision,
    auth,
    cardFiles: cardFiles(dir, content ?? {}),
    ...(content ? { content: taggedContent(dir, content) } : {}),
    ...(ux ? { ux } : {}),
  });
  write(Object.fromEntries(app.map((file) => [file.path, file.content])));
  const result = lastCheck(dir, change.checkedAs?.(context) ?? context);
  const home = new YamlEditor(files[CONTENT] ?? "").get(["pages", "home"]) as {
    hero: { image: { src: string; alt: string } };
    gallery: { items: { image: { src: string; alt: string } }[] };
    view: { image: { src: string; alt: string } };
  };
  return {
    result,
    dir,
    context,
    images: [home.hero.image, home.gallery.items[0]?.image, home.view.image],
  };
}
const STOPS = "source contact details";
test("a library picture's own words pass beside a person Road, and stay as the library wrote them (T3692)", async () => {
  const { result, images, dir } = await build();
  expect(result).toBe("passes");
  expect(images.map((image) => image?.alt)).toEqual([alt, alt, alt]);
  // The starter's own gallery, a list whose items begin with their picture, gave way to it (T3704).
  const text = readFileSync(join(dir, CONTENT), "utf8");
  expect(text).not.toContain("images/gallery/");
  expect(new YamlEditor(text).get(["pages", "home", "gallery"])).toMatchObject({
    title: "Inside the studio",
    items: [{ image: { alt }, caption: "Concept image" }],
  });
  const written = JSON.parse(readFileSync(join(dir, PICTURES), "utf8")) as Record<string, object>;
  for (const record of Object.values(written))
    expect(record).toMatchObject({ alt, entry: entry.id, sha256: entry.sha256 });
  expect(readFileSync(join(dir, CREDITS), "utf8")).toContain("Pat Example");
}, 60_000);

test("with a saved map the same words pass, and a clean site passes too", async () => {
  const saved = site();
  saved.personalMap = parseSitePersonalMap(JSON.parse(JSON.stringify(saved.personalMap)));
  expect((await build({ context: saved })).result).toBe("passes");
  expect((await build({ context: site("Theory Test") })).result).toBe("passes");
}, 60_000);

test("only this build's own selection proves anything: what the files say does not", async () => {
  expect((await build({ checkedAs: (context) => ({ ...context }) })).result).toContain(STOPS);
}, 60_000);

test("bytes that are not the entry's prove nothing", async () => {
  // The index names another file than the one served.
  const { result, images } = await build({ entry: { ...entry, sha256: "0".repeat(64) } });
  expect(result).toContain(STOPS);
  for (const image of images) expect(image?.alt).not.toBe(alt);
}, 60_000);

test("the record, the credits and the pictures prove nothing once they are changed", async () => {
  const { dir, context, result } = await build();
  expect(result).toBe("passes");
  const path = (file: string) => join(dir, file);
  const stops = (what: string, at: string, change: () => void) => {
    const files = [PICTURES, CREDITS, ...pictures];
    const before = files.map((file) => [path(file), readFileSync(path(file))] as const);
    change();
    expect(`${what}: ${lastCheck(dir, context)}`).toContain(`${STOPS} (${at}`);
    for (const [file, was] of before) {
      rmSync(file, { force: true });
      writeFileSync(file, was);
    }
  };
  type Records = Record<string, Record<string, unknown>>;
  const written = JSON.parse(readFileSync(path(PICTURES), "utf8")) as Records;
  const pictures = Object.keys(written).map((file) => `public/images/${file}`);
  const [first = ""] = Object.keys(written);
  const save = (records: Records) =>
    writeFileSync(path(PICTURES), `${JSON.stringify(records, null, 2)}\n`);

  for (const [what, fields] of Object.entries({
    "another description": { alt: `${alt}, Anna` },
    "a reason that is no tag": { why: ["road", "Anna"] },
    "another version": { version: "2026-11-20.1" },
    "another hash": { sha256: "0".repeat(64) },
    "an extra field": { note: "Anna Road" },
  }))
    stops(what, PICTURES, () => save({ ...written, [first]: { ...written[first], ...fields } }));
  stops("another file's name", PICTURES, () =>
    save({ ...written, "other.webp": written[first] ?? {} }),
  );
  stops("an added record", PICTURES, () => save({ ...written, "x.webp": { alt: "Anna Road" } }));
  const edit = (file: string, from: string, to: string) => {
    const text = readFileSync(path(file), "utf8");
    expect(text).toContain(from);
    writeFileSync(path(file), text.replace(from, to));
  };
  stops("a key given twice", PICTURES, () =>
    edit(PICTURES, '"alt":', '"alt": "Anna Road",\n    "alt":'),
  );
  stops("an added credit", CREDITS, () => edit(CREDITS, "- ", "- x.webp: Anna Road\n- "));
  stops("a changed credit", CREDITS, () => edit(CREDITS, "Pat Example", "Anna Road"));

  stops("other bytes", "public/images/", () => {
    for (const file of pictures) writeFileSync(path(file), "another picture");
  });
  stops("no file", "public/images/", () => {
    for (const file of pictures) rmSync(path(file));
  });
  stops("a link", "public/images/", () => {
    for (const [n, file] of pictures.entries()) {
      renameSync(path(file), path(`elsewhere-${n}.webp`));
      symlinkSync(path(`elsewhere-${n}.webp`), path(file));
    }
  });
  expect(lastCheck(dir, context)).toBe("passes");
}, 120_000);

test.each<[string, (editor: YamlEditor) => void]>([
  ["as a caption", (e) => e.set(["pages", "home", "view", "text"], alt)],
  ["changed at its own place", (e) => e.set(["pages", "home", "hero", "image", "alt"], `${alt}.`)],
  ["beside another file", (e) => e.set(["pages", "home", "hero", "image", "src"], "images/x.webp")],
  [
    "at a place the build did not fill",
    (e) =>
      e.add(
        ["pages", "about", "story"],
        "image",
        e.get(["pages", "home", "hero", "image"]) as never,
      ),
  ],
  ["in a title of the picture", (e) => e.set(["pages", "home", "hero", "title"], "Anna Road")],
])(
  "the library's words %s are checked as any text",
  async (_, content) => {
    expect((await build({ content })).result).toContain(STOPS);
  },
  60_000,
);

test("only a picture of the library's, with its words, has words of the library's", () => {
  const picture: PlacedPicture = {
    file: "library/x.webp",
    alt,
    bytes,
    entry,
    why: ["road"],
    record: { version: "2026-11-20.2", entry: entry.id },
  };
  expect(libraryWords([picture]).size).toBe(1);
  const { entry: _, ...original } = picture;
  for (const other of [
    original,
    { ...picture, alt: "Anna Road" },
    { ...picture, why: ["road", "Anna"] },
    { ...picture, bytes: Buffer.from("another file") },
    { ...picture, record: { entry: entry.id } },
  ])
    expect(libraryWords([other]).size).toBe(0);
  expect(saysLibraryWords(undefined, [], { src: "images/x.webp", alt })).toBe(false);
});

test("the owner's typed name heads a page with a picture, and stops anywhere else (T3734)", async () => {
  const typed = "Anna Road Driving";
  const named = (change: Change = {}) => {
    const context = site();
    context.authoritativeName = typed;
    return build({
      ...change,
      context,
      spec: (editor) => editor.set(["app", "name"], typed),
      content: (editor) => {
        editor.remove(["pages", "home", "hero", "title"]);
        change.content?.(editor);
      },
    });
  };
  const made = await named();
  expect(made.result).toBe("passes");
  const home = readFileSync(join(made.dir, "src/routes/index.tsx"), "utf8");
  expect(home).toContain(`title="${typed}"`);
  expect(home).toMatch(/\.webp\?v=[a-f0-9]{16}/);
  // The same page with one more use of it is no longer the compiler's own.
  writeFileSync(
    join(made.dir, "src/routes/index.tsx"),
    `${home}\nexport const who = "${typed}";\n`,
  );
  expect(lastCheck(made.dir, made.context)).toContain(
    "source contact details (src/routes/index.tsx)",
  );
  const told = await named({
    content: (editor) => editor.put(["pages", "home", "view", "text"], `${typed} teaches.`),
  });
  expect(told.result).toContain("still contains source contact details");
}, 60_000);
