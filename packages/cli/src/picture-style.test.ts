import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import {
  badgeExplained,
  type LibraryVersion,
  librarySlots,
  offeredStyles,
  placedRealistic,
  placeStyle,
  readRecords,
  rebuildRecords,
  sha256,
  type VersionEntry,
} from "./picture-style.js";
import type { Fetch } from "./pictures.js";

const bytes = (text: string) => new TextEncoder().encode(text);
const files: Record<string, Uint8Array> = {};
const entry = (
  id: string,
  kind: string,
  style: string | undefined,
  subject: string | undefined,
  extra: Partial<VersionEntry> = {},
): VersionEntry => {
  const content = bytes(`picture ${id}`);
  const hash = sha256(content);
  files[hash] = content;
  return {
    id,
    kind,
    url: `https://docs.smithable.ai/images/files/${hash}.webp`,
    alt: `The ${id}`,
    tags: [],
    sha256: hash,
    ...(style ? { style, generated: style !== "photographs" } : {}),
    ...(subject ? { subject } : {}),
    ...extra,
  };
};

const version: LibraryVersion = {
  version: "2026-11-18.1",
  styles: [
    { id: "lifelike", generated: true, words: { en: { name: "Lifelike", line: "" } } },
    { id: "pastel", generated: true, words: { en: { name: "Pastel", line: "" } } },
    { id: "ink-wash", generated: true, words: { en: { name: "Ink wash", line: "" } } },
  ],
  entries: [
    entry("cafe-hero", "hero", "lifelike", "cafe"),
    entry("cafe-hero-pastel", "hero", "pastel", "cafe"),
    entry("cafe-hero-ink", "hero", "ink-wash", "cafe"),
    entry("bicycle", "sample", "lifelike", "bicycle"),
    entry("bicycle-pastel", "sample", "pastel", "bicycle"),
    entry("lamp", "sample", "lifelike", "lamp"),
    entry("lamp-pastel", "sample", "pastel", "lamp"),
    // Ink wash has no lamp: it cannot dress an app with one.
    entry("mark", "logo", undefined, undefined),
  ],
};

const byId = (id: string) => version.entries.find((e) => e.id === id) as VersionEntry;
const fileOf = (id: string) => files[byId(id).sha256] as Uint8Array;

const library = (calls: string[] = []): Fetch =>
  (async (url: string | URL | Request) => {
    const address = String(url);
    calls.push(address);
    if (address.endsWith("/latest.json"))
      return Response.json({ version: version.version, index: `versions/${version.version}.json` });
    if (address.endsWith(`/versions/${version.version}.json`)) return Response.json(version);
    const hash = address.match(/files\/([a-f0-9]{64})\.webp$/)?.[1];
    const content = hash && files[hash];
    return content ? new Response(content) : new Response("", { status: 404 });
  }) as Fetch;

const offline: Fetch = (async () => {
  throw new TypeError("fetch failed");
}) as Fetch;

/** An app as one made before the record: its library pictures, by name, and no hashes said. */
function oldApp(): string {
  const dir = mkdtempSync(join(tmpdir(), "picture-style-"));
  const images = join(dir, "public", "images");
  mkdirSync(join(images, "samples"), { recursive: true });
  writeFileSync(join(images, "hero.webp"), fileOf("cafe-hero"));
  writeFileSync(join(images, "logo.webp"), fileOf("mark"));
  writeFileSync(join(images, "samples", "0.webp"), fileOf("bicycle"));
  writeFileSync(join(images, "samples", "1.webp"), fileOf("lamp"));
  writeFileSync(
    join(images, "pictures.json"),
    JSON.stringify({
      "samples/0.webp": { generated: true },
      "samples/1.webp": { generated: true },
    }),
  );
  writeFileSync(
    join(dir, "smithable.content.yml"),
    "smithableContent: 0.1\npages:\n  home:\n    hero:\n      title: Café\n      image: { src: images/hero.webp, alt: The cafe-hero, generated: true }\n",
  );
  return dir;
}

test("an older app's record is rebuilt by the files' hashes, not their names", () => {
  const dir = oldApp();
  // The owner's own picture under a library name: no hash matches, so no record.
  writeFileSync(join(dir, "public", "images", "samples", "1.webp"), bytes("my own lamp"));
  const records = rebuildRecords(dir, version);
  expect(records["hero.webp"]).toMatchObject({
    entry: "cafe-hero",
    role: "hero",
    style: "lifelike",
  });
  expect(records["logo.webp"]).toMatchObject({ entry: "mark", role: "logo" });
  expect(records["samples/0.webp"]).toMatchObject({ entry: "bicycle", role: "sample" });
  expect(records["samples/1.webp"]).toEqual({ generated: true });
});

test("T1877 the wizard's slots: placed section pictures by subject, and licensed ones with the way back", () => {
  const dir = oldApp();
  const ASSET = "m_01hz8k3q4r5s6t7v8w9x0y1z2a";
  const content = [
    "smithableContent: 0.1",
    "pages:",
    "  home:",
    "    hero:",
    "      image: { src: images/hero.webp, alt: A cafe }",
    "    gallery:",
    "      items:",
    "        - image: { src: images/samples/0.webp, alt: A bicycle }",
    `        - image: { asset: ${ASSET}, alt: A cafe, kind: photograph, library: { provider: a-source, style: studio, subject: Cafe } }`,
    "        - image: { src: images/samples/1.webp, alt: My own lamp }",
    "",
  ].join("\n");
  // The owner changed the lamp: theirs, no slot.
  writeFileSync(join(dir, "public", "images", "samples", "1.webp"), bytes("my own lamp"));
  expect(librarySlots(dir, version, content)).toEqual([
    {
      page: "home",
      section: "hero",
      file: "hero.webp",
      alt: "The cafe-hero",
      subject: "cafe",
      was: "images/hero.webp",
    },
    {
      page: "home",
      section: "gallery",
      item: 0,
      file: "samples/0.webp",
      alt: "The bicycle",
      subject: "bicycle",
      was: "images/samples/0.webp",
    },
    // A licensed picture stays a slot; its way back is the file of its subject.
    {
      page: "home",
      section: "gallery",
      item: 1,
      file: "hero.webp",
      alt: "The cafe-hero",
      subject: "Cafe",
      style: "studio",
      was: ASSET,
    },
  ]);
  // With the hero file edited too, the licensed slot has no way back, and the hero is the owner's.
  writeFileSync(join(dir, "public", "images", "hero.webp"), bytes("my own cafe"));
  expect(librarySlots(dir, version, content).map((s) => [s.section, s.item, s.file])).toEqual([
    ["gallery", 0, "samples/0.webp"],
    ["gallery", 1, undefined],
  ]);
});

test("a licensed cut-out is no photo slot: a style leaves the hero's foreground as it is", () => {
  const dir = oldApp();
  const ASSET = "m_01hz8k3q4r5s6t7v8w9x0y1z2a";
  const content = [
    "smithableContent: 0.1",
    "pages:",
    "  home:",
    "    hero:",
    `      image: { asset: ${ASSET}, alt: A cafe jug, kind: photograph, library: { provider: a-source, style: studio, subject: Cafe, cutout: true } }`,
    "    gallery:",
    "      items:",
    `        - image: { asset: ${ASSET}, alt: A cafe, kind: photograph, library: { provider: a-source, style: studio, subject: Cafe } }`,
    "",
  ].join("\n");
  expect(librarySlots(dir, version, content).map((s) => [s.section, s.item])).toEqual([
    ["gallery", 0],
  ]);
});

test("a style is offered only when it has a picture for every library picture the app holds", () => {
  const dir = oldApp();
  expect(offeredStyles(dir, version).map((s) => s.id)).toEqual(["lifelike", "pastel"]);
});

test("explicit Ink wash placement records the tint, reuses the same treatment and restores the original", async () => {
  const dir = oldApp();
  const images = join(dir, "public", "images");
  const original = Buffer.from(
    "UklGRlAAAABXRUJQVlA4TEQAAAAvCcABEB8gECByREsSY0dAQrwx2U85ICQgTpnsnAmagKDg/+jiA2SfgoI2kpS7Z351a3JNPoqI6H8CHvBrzbWmfGQhCw==",
    "base64",
  );
  const source = sha256(original);
  const hero = {
    ...byId("cafe-hero-ink"),
    sha256: source,
    url: `https://docs.smithable.ai/images/files/${source}.webp`,
  };
  const indexed = {
    ...version,
    styles: version.styles.map((style) =>
      style.id === "ink-wash" ? { ...style, washHue: 300 } : style,
    ),
    entries: version.entries.map((entry) => (entry.id === hero.id ? hero : entry)),
  };
  const fetcher: Fetch = async () => new Response(original);
  const colours = { primary: "#006d66", foreground: "#232323", background: "#f8f6ef" };
  // A matching original works offline. The two samples have become the owner's pictures.
  writeFileSync(join(images, "hero.webp"), original);
  writeFileSync(join(images, "samples", "0.webp"), bytes("my bicycle"));
  writeFileSync(join(images, "samples", "1.webp"), bytes("my lamp"));
  const placed = await placeStyle(dir, "ink-wash", offline, indexed, colours);
  if (typeof placed === "string") throw new Error(placed);
  expect(placed.files).toHaveLength(1);
  expect(placed.kept).toEqual(["samples/0.webp", "samples/1.webp"]);
  for (const file of placed.files) writeFileSync(join(dir, file.path), file.bytes);
  for (const file of placed.texts) writeFileSync(join(dir, file.path), file.text);
  const record = readRecords(dir)["hero.webp"];
  expect(record).toMatchObject({ source, colours, rule: "ink-wash-b90" });
  expect(record?.sha256).toBe(sha256(readFileSync(join(images, "hero.webp"))));
  expect(record?.sha256).not.toBe(source);
  expect(await placeStyle(dir, "ink-wash", offline, indexed, colours)).toMatchObject({ files: [] });
  const grey = { ...colours, primary: "#292524" };
  const restored = await placeStyle(dir, "ink-wash", fetcher, indexed, grey);
  if (typeof restored === "string") throw new Error(restored);
  expect(restored).toMatchObject({
    asDrawn: expect.stringContaining("greyscale"),
    files: [{ path: "public/images/hero.webp", bytes: new Uint8Array(original) }],
  });
  const restoredRecords = restored.texts.find(
    (file) => file.path === "public/images/pictures.json",
  );
  expect(JSON.parse(restoredRecords?.text ?? "{}")["hero.webp"]).toMatchObject({
    source,
    colours: grey,
    rule: "none",
  });
  expect(await placeStyle(dir, "pastel", offline, indexed, colours)).toContain(
    "no Ink wash tint rule",
  );
});

test("a style's pictures are fetched, checked and written with their record; the mark stays", async () => {
  const dir = oldApp();
  const placed = await placeStyle(dir, "pastel", library());
  if (typeof placed === "string") throw new Error(placed);
  expect(placed.files.map((f) => f.path).sort()).toEqual([
    "public/images/hero.webp",
    "public/images/samples/0.webp",
    "public/images/samples/1.webp",
  ]);
  expect(placed.files.find((f) => f.path.endsWith("hero.webp"))?.bytes).toEqual(
    fileOf("cafe-hero-pastel"),
  );
  const record = JSON.parse(
    placed.texts.find((t) => t.path.endsWith("pictures.json"))?.text ?? "{}",
  );
  expect(record["hero.webp"]).toEqual({
    generated: true,
    version: "2026-11-18.1",
    entry: "cafe-hero-pastel",
    style: "pastel",
    sha256: byId("cafe-hero-pastel").sha256,
    role: "hero",
  });
  expect(record["logo.webp"]).toMatchObject({ entry: "mark" });
  // The hero's words follow its picture.
  expect(placed.texts.find((t) => t.path === "smithable.content.yml")?.text).toContain(
    "alt: The cafe-hero-pastel",
  );
});

test("a new style takes off the hero's widths and kept: they were the old picture's (T1175)", async () => {
  const dir = oldApp();
  writeFileSync(
    join(dir, "smithable.content.yml"),
    "smithableContent: 0.1\npages:\n  home:\n    hero:\n      image: { src: images/hero.webp, alt: The cafe-hero, generated: true, kept: true, width: 1536, widths: [2400] }\n",
  );
  const placed = await placeStyle(dir, "pastel", library());
  if (typeof placed === "string") throw new Error(placed);
  const text = placed.texts.find((t) => t.path === "smithable.content.yml")?.text ?? "";
  expect(text).toContain("alt: The cafe-hero-pastel");
  expect(text).not.toContain("width");
  expect(text).not.toContain("kept");
});

test("switching styles updates both uses of a hero and leaves gallery art alone", async () => {
  const dir = oldApp();
  const file = join(dir, "smithable.content.yml");
  const hero = "{ src: images/hero.webp, alt: Class, generated: true, kind: ai-drawn }";
  const gallery =
    "{ src: images/gallery/class.webp, alt: Custom drawing, generated: true, kind: ai-drawn }";
  writeFileSync(file, `hero: ${hero}\nstory: ${hero}\ngallery: ${gallery}\n`);
  const { heroWords } = await import("./picture-style.js");
  const text = heroWords(dir, { alt: "Studio", generated: false, kind: "photograph" }) ?? "";
  expect(text.match(/kind: photograph/g)).toHaveLength(2);
  expect(text.match(/generated: false/g)).toHaveLength(2);
  expect(text).toContain(gallery);
  writeFileSync(file, text);
  const legacy = heroWords(dir, { alt: "Class", generated: true }) ?? "";
  expect(legacy).not.toContain("kind: photograph");
  expect(legacy).toContain(gallery);
});

test("a picture the owner changed stays, and is named", async () => {
  const dir = oldApp();
  const first = await placeStyle(dir, "pastel", library());
  if (typeof first === "string") throw new Error(first);
  for (const f of [...first.files]) writeFileSync(join(dir, f.path), f.bytes);
  for (const t of first.texts) writeFileSync(join(dir, t.path), t.text);
  writeFileSync(join(dir, "public", "images", "samples", "0.webp"), bytes("my bicycle"));
  const back = await placeStyle(dir, "lifelike", library());
  if (typeof back === "string") throw new Error(back);
  expect(back.kept).toEqual(["samples/0.webp"]);
  expect(back.files.map((f) => f.path).sort()).toEqual([
    "public/images/hero.webp",
    "public/images/samples/1.webp",
  ]);
});

test("an incomplete style, an unknown one, no network or a wrong hash refuses", async () => {
  const dir = oldApp();
  expect(await placeStyle(dir, "ink-wash", library())).toMatch(
    /no picture for samples\/0.webp, samples\/1.webp/,
  );
  expect(await placeStyle(dir, "neon", library())).toMatch(/no style "neon"/);
  expect(await placeStyle(dir, "pastel", offline)).toMatch(/could not be reached/);
  const tampered: Fetch = (async (url: string | URL | Request) =>
    String(url).includes("/files/")
      ? new Response(bytes("not the picture"))
      : library()(url)) as Fetch;
  expect(await placeStyle(dir, "pastel", tampered)).toMatch(/does not match the library's hash/);
  // A body larger than the cap is refused while it is read, not after: the stream is given up
  // at the first chunk past 2 MB, and the rest is never asked for (T947).
  const pulled: number[] = [];
  const endless: Fetch = (async (url: string | URL | Request) => {
    if (!String(url).includes("/files/")) return library()(url);
    const at = pulled.push(0) - 1;
    return new Response(
      new ReadableStream({
        pull: (c) => {
          pulled[at] = (pulled[at] ?? 0) + 1;
          c.enqueue(new Uint8Array(1_000_000));
        },
      }),
    );
  }) as Fetch;
  expect(await placeStyle(dir, "pastel", endless)).toMatch(/larger than the library allows/);
  expect(pulled.length).toBeGreaterThan(0);
  // Each picture: the three chunks that pass the cap, and at most one the stream read ahead.
  for (const count of pulled) expect(count).toBeLessThanOrEqual(4);
  // Nothing was written by any of them.
  expect(readFileSync(join(dir, "public", "images", "hero.webp"))).toEqual(
    Buffer.from(fileOf("cafe-hero")),
  );
  expect(readRecords(dir)["hero.webp"]).toBeUndefined();
});

test("a library without versions refuses and says so", async () => {
  const none: Fetch = (async () => new Response("", { status: 404 })) as Fetch;
  expect(await placeStyle(oldApp(), "pastel", none)).toMatch(/could not be reached/);
});

test("validate says when smithable.ux.yml names a style the placed pictures are not in", async () => {
  const { validate } = await import("./validate.js");
  const { captureIo } = await import("./test-io.js");
  const dir = oldApp();
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Cafe }\nmodels:\n  Dish: { fields: { name: string! } }\npages:\n  home: { route: /, landing: { hero: { button: dishes } } }\n  dishes: { crud: Dish }\n",
  );
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(join(dir, "smithable.ux.yml"), "smithableUx: 0.1\npictures: { style: pastel }\n");
  writeFileSync(
    join(dir, "public", "images", "pictures.json"),
    JSON.stringify(rebuildRecords(dir, version)),
  );
  const io = captureIo();
  const code = validate(dir, io);
  if (code) throw new Error(io.stderr + io.stdout);
  expect(io.stderr).toContain(
    "smithable.ux.yml says the pictures are pastel, but 3 library pictures",
  );
  expect(io.stderr).toContain("smithable op setPictureStyle pastel");
  // Once they are, nothing is said.
  writeFileSync(join(dir, "smithable.ux.yml"), "smithableUx: 0.1\npictures: { style: lifelike }\n");
  const quiet = captureIo();
  expect(validate(dir, quiet)).toBe(0);
  expect(quiet.stderr).not.toContain("says the pictures are");
});

test("a picture the owner adds after the record is never adopted, even with library bytes", async () => {
  const dir = oldApp();
  const first = await placeStyle(dir, "pastel", library());
  if (typeof first === "string") throw new Error(first);
  for (const f of first.files) writeFileSync(join(dir, f.path), f.bytes);
  for (const t of first.texts) writeFileSync(join(dir, t.path), t.text);
  writeFileSync(join(dir, "public", "images", "samples", "9.webp"), fileOf("bicycle"));
  const back = await placeStyle(dir, "lifelike", library());
  if (typeof back === "string") throw new Error(back);
  expect(back.kept).toEqual(["samples/9.webp"]);
});

test("a picture that is a link is never written through, and generation reads only images/", async () => {
  const { symlinkSync } = await import("node:fs");
  const { taggedContent } = await import("./picture-style.js");
  const dir = oldApp();
  const outside = join(dir, "outside.webp");
  writeFileSync(outside, fileOf("bicycle"));
  const sample = join(dir, "public", "images", "samples", "0.webp");
  const { rmSync } = await import("node:fs");
  rmSync(sample);
  symlinkSync(outside, sample);
  const placed = await placeStyle(dir, "pastel", library());
  if (typeof placed === "string") throw new Error(placed);
  expect(placed.files.map((f) => f.path)).not.toContain("public/images/samples/0.webp");
  const tagged = taggedContent(dir, {
    a: { src: "images/hero.webp" },
    b: { src: "images/../../etc/passwd" },
    c: { src: "images/samples/0.webp" },
  });
  expect(tagged.a.src).toMatch(/^images\/hero\.webp\?v=[a-f0-9]{16}$/);
  expect(tagged.b.src).toBe("images/../../etc/passwd");
  expect(tagged.c.src).toBe("images/samples/0.webp");
});

test("seeded records follow the new samples; an uploaded picture and one replaced by hand stay", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { reseedPictures } = await import("./picture-style.js");
  const dir = oldApp();
  mkdirSync(join(dir, "data", "db"), { recursive: true });
  const uploads = join(dir, "data", "uploads", "dish");
  mkdirSync(uploads, { recursive: true });
  const short = (b: Uint8Array) => sha256(b).slice(0, 24);
  const seeded = `dish/${short(fileOf("bicycle"))}.webp`;
  writeFileSync(join(dir, "data", "uploads", seeded), fileOf("bicycle"));
  const own = bytes("my upload");
  const uploaded = `dish/${short(own)}.webp`;
  writeFileSync(join(dir, "data", "uploads", uploaded), own);
  // Named as the seeded lamp, but its bytes were changed by hand.
  const handmade = `dish/${short(fileOf("lamp"))}.webp`;
  writeFileSync(join(dir, "data", "uploads", handmade), bytes("changed"));
  const db = new DatabaseSync(join(dir, "data", "db", "app.db"));
  db.exec("CREATE TABLE dish (id INTEGER PRIMARY KEY, picture TEXT)");
  const put = db.prepare("INSERT INTO dish (picture) VALUES (?)");
  for (const file of [seeded, uploaded, handmade])
    put.run(JSON.stringify({ file, alt: "x", width: 1, height: 1, generated: true }));
  db.close();
  const placed = await placeStyle(dir, "pastel", library());
  if (typeof placed === "string") throw new Error(placed);
  expect(reseedPictures(dir, placed.swaps)).toBe(1);
  const read = new DatabaseSync(join(dir, "data", "db", "app.db"), { readOnly: true });
  const rows = read.prepare("SELECT picture FROM dish ORDER BY id").all();
  read.close();
  const [a, b, c] = rows.map((r) => JSON.parse(String(r.picture)).file);
  expect(a).toBe(`dish/${short(fileOf("bicycle-pastel"))}.webp`);
  expect(readFileSync(join(dir, "data", "uploads", a))).toEqual(
    Buffer.from(fileOf("bicycle-pastel")),
  );
  // The old copy stays, for undo, which puts the database back.
  expect(readFileSync(join(dir, "data", "uploads", seeded))).toEqual(
    Buffer.from(fileOf("bicycle")),
  );
  expect(b).toBe(uploaded);
  expect(c).toBe(handmade);
});

test("a record from before hashes keeps its mark when its picture matches no entry", async () => {
  const dir = oldApp();
  writeFileSync(join(dir, "public", "images", "samples", "drawn.webp"), bytes("an image model's"));
  writeFileSync(
    join(dir, "public", "images", "pictures.json"),
    JSON.stringify({
      "samples/drawn.webp": { generated: true },
      "samples/0.webp": { generated: true },
    }),
  );
  const placed = await placeStyle(dir, "pastel", library());
  if (typeof placed === "string") throw new Error(placed);
  const record = JSON.parse(
    placed.texts.find((t) => t.path.endsWith("pictures.json"))?.text ?? "{}",
  );
  expect(record["samples/drawn.webp"]).toEqual({ generated: true });
});

test("a linked images folder or record file refuses; an app without library pictures gets no record", async () => {
  const { symlinkSync, rmSync, renameSync } = await import("node:fs");
  const linkedFile = oldApp();
  const outside = join(linkedFile, "outside.json");
  writeFileSync(outside, "{}");
  rmSync(join(linkedFile, "public", "images", "pictures.json"));
  symlinkSync(outside, join(linkedFile, "public", "images", "pictures.json"));
  expect(await placeStyle(linkedFile, "pastel", library())).toMatch(
    /public\/images\/pictures.json is a link or not a plain file/,
  );
  expect(readFileSync(outside, "utf8")).toBe("{}");
  const linkedFolder = oldApp();
  renameSync(join(linkedFolder, "public", "images"), join(linkedFolder, "elsewhere"));
  symlinkSync(join(linkedFolder, "elsewhere"), join(linkedFolder, "public", "images"));
  expect(await placeStyle(linkedFolder, "pastel", library())).toMatch(
    /public\/images is a link or not a plain folder/,
  );
  // No library pictures, no record: neither file is written, an own CREDITS.md stays.
  const bare = mkdtempSync(join(tmpdir(), "picture-style-"));
  mkdirSync(join(bare, "public", "images"), { recursive: true });
  writeFileSync(join(bare, "public", "images", "CREDITS.md"), "mine\n");
  const placed = await placeStyle(bare, "pastel", library());
  if (typeof placed === "string") throw new Error(placed);
  expect(placed.texts).toEqual([]);
});

test("the AI badge by the placed pictures' kinds: realistic ones count, drawn ones and logos do not", () => {
  const dir = mkdtempSync(join(tmpdir(), "smithable-badge-"));
  mkdirSync(join(dir, "public", "images"), { recursive: true });
  const write = (records: object) =>
    writeFileSync(join(dir, "public", "images", "pictures.json"), JSON.stringify(records));
  expect(placedRealistic(dir)).toBe(false);
  write({
    "hero.webp": { generated: true, role: "hero", kind: "ai-drawn" },
    "logo.webp": { generated: true, role: "logo" },
    "samples/0.webp": { generated: false, role: "sample", kind: "photograph" },
  });
  expect(placedRealistic(dir)).toBe(false);
  expect(badgeExplained(dir, undefined)).toContain("0 placed picture(s) badged, 1 drawn");
  // One without a kind (from before kinds) counts as looking real.
  write({ "hero.webp": { generated: true, role: "hero" } });
  expect(placedRealistic(dir)).toBe(true);
  expect(badgeExplained(dir, undefined)).toContain("1 placed picture(s) badged, 0 drawn");
  expect(badgeExplained(dir, true)).toContain("on");
  expect(badgeExplained(dir, false)).toContain("off");
});

test("a reloaded picture's words and provenance follow it, in any YAML form (T2344)", async () => {
  const { pictureWords } = await import("./picture-style.js");
  const dir = mkdtempSync(join(tmpdir(), "picture-words-"));
  try {
    writeFileSync(
      join(dir, "Dish.yml"),
      "- name: Soup\n  photo:\n    file: dish-1.webp\n    alt: A soup\n    generated: true\n    width: 800\n- name: Pie\n  photo: { file: dish-2.webp, alt: A pie }\n",
    );
    const sample = pictureWords(join(dir, "Dish.yml"), "file", "dish-1.webp", {
      alt: "A stew, photographed",
      generated: false,
    });
    expect(sample).toContain("alt: A stew, photographed");
    expect(sample).toContain("generated: false");
    expect(sample).not.toContain("width");
    expect(sample).toContain("{ file: dish-2.webp, alt: A pie }");
    const second = pictureWords(join(dir, "Dish.yml"), "file", "dish-2.webp", {
      alt: "A tart",
      generated: true,
    });
    expect(second).toMatch(/file: dish-2\.webp, alt: A tart, generated: true/);
    writeFileSync(
      join(dir, "content.yml"),
      "logo: { src: images/logo.webp, alt: A mark, generated: true }\n",
    );
    expect(
      pictureWords(join(dir, "content.yml"), "src", "images/logo.webp", {
        alt: "A drawn leaf",
        generated: false,
      }),
    ).toBe("logo: { src: images/logo.webp, alt: A drawn leaf, generated: false }\n");
    expect(pictureWords(join(dir, "content.yml"), "src", "images/hero.webp", { alt: "x" })).toBe(
      undefined,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
