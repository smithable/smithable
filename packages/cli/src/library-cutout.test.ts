// A licensed cut-out through the host (picture-providers.md §4): the service's
// record says it, the host fills it, and nothing a caller sends does. Synthetic ids and a fake
// source only; no provider, store or network.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { ensureRepository } from "./git.js";
import { hostedMediaSource, hostRecord, type MediaSource, syncMedia } from "./media-cache.js";
import { runOperation } from "./op.js";
import { redo } from "./redo.js";
import { captureIo } from "./test-io.js";
import { undo } from "./undo.js";
import { loadSpec } from "./validate.js";

vi.mock("./generate.js", () => ({ generate: vi.fn(async () => 0) }));
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const CUT = "m_aaaaaaaaaaaaaaaaaaaaaaaaaa";
const PHOTO = "m_bbbbbbbbbbbbbbbbbbbbbbbbbb";
const library = { provider: "example", style: "vessels", subject: "pottery" };
let asked = 0;
const source: MediaSource = {
  record: async () => undefined,
  fetch: async () => undefined,
  sizes: async (asset) => {
    asked++;
    if (asset === CUT) return { width: 1600, widths: [480], library: { ...library, cutout: true } };
    return asset === PHOTO ? { width: 1600, widths: [480], library } : undefined;
  },
};

function project(extra = "") {
  const dir = mkdtempSync(join(tmpdir(), "smithable-cutout-"));
  roots.push(dir);
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Pots }\npages:\n  home:\n    route: /\n    landing:\n      hero: {}\n",
  );
  writeFileSync(
    join(dir, "smithable.content.yml"),
    "smithableContent: 0.1\npages:\n  home:\n    hero:\n      title: Pots\n      image: { src: images/hero.webp, alt: A shelf }\n",
  );
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  if (extra) writeFileSync(join(dir, "smithable.ux.yml"), extra);
  mkdirSync(join(dir, ".smithable"), { recursive: true });
  writeFileSync(join(dir, ".smithable/files.json"), '{"files":{}}\n');
  ensureRepository(dir);
  return dir;
}
const content = (dir: string) => readFileSync(join(dir, "smithable.content.yml"), "utf8");

/** What Studio's /api/op does with a person's stored choice. */
async function asStudio(dir: string, args: Record<string, unknown>, name = "setSectionPicture") {
  const io = captureIo();
  const filled = await hostRecord(name, args, source);
  const code = await runOperation(dir, io, name, args, {
    yes: true,
    reportLater: true,
    ...(filled ? { from: "host" as const } : {}),
  });
  return { code, io };
}
const choose = (asset: string, more: Record<string, unknown> = {}) => ({
  page: "home",
  section: "hero",
  asset,
  alt: "A blue jug",
  was: "images/hero.webp",
  ...more,
});

test("the record's cut-out is placed, undone and redone whole, with no second Keep", async () => {
  const dir = project();
  const before = content(dir);
  const placed = await asStudio(dir, choose(CUT));
  expect(placed.code, placed.io.stderr).toBe(0);
  expect(content(dir)).toMatch(/cutout: true/);
  expect(content(dir)).toMatch(/widths: \[480\]/);
  const asks = asked;
  expect(await undo(dir, captureIo(), undefined, { yes: true })).toBe(0);
  expect(content(dir)).toBe(before);
  const again = captureIo();
  expect(await redo(dir, again, { media: source }), again.stderr).toBe(0);
  expect(content(dir)).toMatch(/cutout: true/);
  // Redo reads the service's record again (a read, never a Keep).
  expect(asked).toBe(asks + 1);
  // An ordinary photo in its place clears the marker; undo brings the cut-out back.
  const photo = await asStudio(dir, choose(PHOTO, { was: CUT }));
  expect(photo.code, photo.io.stderr).toBe(0);
  expect(content(dir)).not.toMatch(/cutout/);
  expect(await undo(dir, captureIo(), undefined, { yes: true })).toBe(0);
  expect(content(dir)).toMatch(/cutout: true/);
  // A record the service no longer gives is not put back from the change's own words.
  expect(await undo(dir, captureIo(), undefined, { yes: true })).toBe(0);
  const gone = captureIo();
  expect(await redo(dir, gone, { media: { ...source, sizes: async () => undefined } })).not.toBe(0);
  expect(content(dir)).not.toMatch(/cutout|asset/);
});

test("a caller's own cut-out claim, a missing or stale prior selection, and another place are refused", async () => {
  const dir = project();
  // The caller's library is dropped by the host, and a person's own is refused outright.
  const forged = choose(PHOTO, { library: { ...library, cutout: true } });
  const dropped = await asStudio(dir, forged);
  expect(dropped.code, dropped.io.stderr).toBe(0);
  expect(content(dir)).not.toMatch(/cutout/);
  const io = captureIo();
  expect(
    await runOperation(
      dir,
      io,
      "setSectionPicture",
      { ...choose(CUT), rendition: { width: 1600 }, library: { ...library, cutout: true } },
      { yes: true, reportLater: true },
    ),
  ).not.toBe(0);
  expect(content(dir)).not.toMatch(/cutout/);
  // A cut-out is not placed without the picture the owner saw, nor against another one.
  const dir2 = project();
  const bare = choose(CUT);
  delete (bare as Record<string, unknown>).was;
  expect((await asStudio(dir2, bare)).code).not.toBe(0);
  expect((await asStudio(dir2, choose(CUT, { was: "images/other.webp" }))).code).not.toBe(0);
  expect((await asStudio(dir2, choose(CUT, { item: 0 }))).code).not.toBe(0);
  expect(content(dir2)).not.toMatch(/cutout/);
});

test("a cut-out is refused in another layout, and the layout in a project that holds one", async () => {
  const cover = project(
    "smithableUx: 0.1\npages:\n  home:\n    sections:\n      hero: { layout: cover }\n",
  );
  const refused = await asStudio(cover, choose(CUT));
  expect(refused.code).not.toBe(0);
  expect(refused.io.stderr).toMatch(/split/);
  const dir = project();
  expect((await asStudio(dir, choose(CUT))).code).toBe(0);
  const io = captureIo();
  const args = { page: "home", section: "hero", key: "layout", value: "photo" };
  expect(
    await runOperation(dir, io, "setSectionLook", args, { yes: true, reportLater: true }),
  ).not.toBe(0);
  expect(io.stderr).toMatch(/cut-out/);
  // With the picture removed first, the layout may change.
  expect((await asStudio(dir, { page: "home", section: "hero" })).code).toBe(0);
  const again = captureIo();
  expect(
    await runOperation(dir, again, "setSectionLook", args, { yes: true, reportLater: true }),
  ).toBe(0);
});

test("a project whose files put a cut-out where it cannot be does not load", async () => {
  const dir = project();
  expect((await asStudio(dir, choose(CUT))).code).toBe(0);
  const loaded = loadSpec(join(dir, "smithable.yml"), captureIo());
  expect(loaded.ir).toBeDefined();
  writeFileSync(
    join(dir, "smithable.ux.yml"),
    "smithableUx: 0.1\npages:\n  home:\n    sections:\n      hero: { layout: photo }\n",
  );
  const io = captureIo();
  expect(loadSpec(join(dir, "smithable.yml"), io).ir).toBeUndefined();
  expect(io.stderr).toMatch(/split hero/);
});

test("only a record's own true makes a cut-out of a kept picture", async () => {
  const records: Record<string, unknown> = {
    m_01hz8k3q4r5s6t7v8w9x0y1z2a: {
      kind: "image",
      width: 1600,
      widths: [],
      library: { ...library, cutout: true },
    },
    m_01hz8k3q4r5s6t7v8w9x0y1z2b: {
      kind: "image",
      width: 1600,
      widths: [],
      library: { ...library, cutout: "true" },
    },
    m_01hz8k3q4r5s6t7v8w9x0y1z2c: {
      kind: "image",
      width: 1600,
      widths: [],
      library: { ...library, cutout: false },
    },
  };
  const server = createServer((req, res) => {
    const record = records[(req.url ?? "").slice("/media/".length)];
    if (!record) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(record));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const home = mkdtempSync(join(tmpdir(), "smithable-cutout-home-"));
    roots.push(home);
    const token = join(home, "media-token");
    writeFileSync(token, "t");
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const s = hostedMediaSource({ SMITHABLE_MEDIA_URL: url }, token);
    expect((await s?.sizes?.("m_01hz8k3q4r5s6t7v8w9x0y1z2a"))?.library).toEqual({
      ...library,
      cutout: true,
    });
    expect((await s?.sizes?.("m_01hz8k3q4r5s6t7v8w9x0y1z2b"))?.library).toEqual(library);
    expect((await s?.sizes?.("m_01hz8k3q4r5s6t7v8w9x0y1z2c"))?.library).toEqual(library);
  } finally {
    server.close();
  }
});

test("the preview shows a stored picture only when its marker is the service's record's", async () => {
  const bytes = new TextEncoder().encode("synthetic webp");
  const hash = createHash("sha256").update(bytes).digest("hex");
  const live = (cutout: boolean): MediaSource => ({
    record: async () => ({ "w1600.webp": hash }),
    fetch: async () => ({ bytes, sha256: hash }),
    sizes: async () => ({
      width: 1600,
      widths: [],
      library: { ...library, ...(cutout ? { cutout: true as const } : {}) },
    }),
  });
  const claim = (extra: string) =>
    `smithableContent: 0.1\npages:\n  home:\n    hero:\n      title: Pots\n      image: { asset: ${CUT}, alt: A jug, kind: photograph, width: 1600, library: { provider: example, style: vessels, subject: pottery${extra} } }\n`;
  const shown = (dir: string) => existsSync(join(dir, "public/media", CUT, "w1600.webp"));
  // A match, either way: fetched.
  for (const [said, truth] of [
    [", cutout: true", true],
    ["", false],
  ] as const) {
    const dir = project();
    writeFileSync(join(dir, "smithable.content.yml"), claim(said));
    const done = await syncMedia(dir, live(truth));
    expect(done.faults, said).toEqual([]);
    expect(shown(dir), said).toBe(true);
  }
  // A marker added to an ordinary photograph, or taken off a cut-out: nothing is shown, and a copy
  // cached before is taken out.
  for (const [said, truth] of [
    [", cutout: true", false],
    ["", true],
  ] as const) {
    const dir = project();
    writeFileSync(join(dir, "smithable.content.yml"), claim(said));
    mkdirSync(join(dir, "public/media", CUT), { recursive: true });
    writeFileSync(join(dir, "public/media", CUT, "w1600.webp"), bytes);
    const done = await syncMedia(dir, live(truth));
    expect(done.faults.join(), said).toMatch(/marker/);
    expect(done.missing, said).toEqual([`${CUT}/w1600.webp`]);
    expect(shown(dir), said).toBe(false);
  }
});

test("a stored picture with no library at all is compared too, mixed references and a record that cannot be read withhold it", async () => {
  const bytes = new TextEncoder().encode("synthetic webp");
  const hash = createHash("sha256").update(bytes).digest("hex");
  const live = (sizes: MediaSource["sizes"]): MediaSource => ({
    record: async () => ({ "w1600.webp": hash }),
    fetch: async () => ({ bytes, sha256: hash }),
    sizes,
  });
  const record = (cutout: boolean) => async () => ({
    width: 1600,
    widths: [],
    library: { ...library, ...(cutout ? { cutout: true as const } : {}) },
  });
  const hero = (image: string) =>
    `      image: { asset: ${CUT}, alt: A jug, width: 1600${image} }\n`;
  const page = (...pictures: string[]) =>
    `smithableContent: 0.1\npages:\n  home:\n    hero:\n      title: Pots\n${pictures.join("")}`;
  const shown = (dir: string) => existsSync(join(dir, "public/media", CUT, "w1600.webp"));
  const trial = async (text: string, sizes: MediaSource["sizes"], cached = false) => {
    const dir = project();
    writeFileSync(join(dir, "smithable.content.yml"), text);
    if (cached) {
      mkdirSync(join(dir, "public/media", CUT), { recursive: true });
      writeFileSync(join(dir, "public/media", CUT, "w1600.webp"), bytes);
    }
    const done = await syncMedia(dir, live(sizes));
    return { shown: shown(dir), faults: done.faults.length };
  };
  // The whole library left out claims "not a cut-out": a real cut-out is withheld, a photo shown.
  expect((await trial(page(hero("")), record(true))).shown).toBe(false);
  expect((await trial(page(hero("")), record(false))).shown).toBe(true);
  // Two references to one id that disagree.
  const mixed = page(
    hero(
      ", kind: photograph, library: { provider: example, style: vessels, subject: pottery, cutout: true }",
    ),
    "    about:\n      title: About\n      items:\n        - image: { asset: " +
      CUT +
      ", alt: A jug, width: 1600 }\n",
  );
  expect((await trial(mixed, record(true))).shown).toBe(false);
  // A record that cannot be read now verifies nothing: withheld, and a cached copy is taken out.
  expect((await trial(page(hero("")), async () => undefined)).shown).toBe(false);
  const cached = await trial(page(hero("")), async () => undefined, true);
  expect(cached.shown).toBe(false);
  expect(cached.faults).toBe(1);
});

test("a refused cached cut-out is gone even when a later picture's lookup throws", async () => {
  const bytes = new TextEncoder().encode("synthetic webp");
  const hash = createHash("sha256").update(bytes).digest("hex");
  const OTHER = "m_bbbbbbbbbbbbbbbbbbbbbbbbbb";
  const looked: string[] = [];
  const dir = project();
  writeFileSync(
    join(dir, "smithable.content.yml"),
    `smithableContent: 0.1\npages:\n  home:\n    hero:\n      title: Pots\n      image: { asset: ${CUT}, alt: A jug, width: 1600 }\n    about:\n      title: About\n      image: { asset: ${OTHER}, alt: A cup, width: 1600 }\n`,
  );
  mkdirSync(join(dir, "public/media", CUT), { recursive: true });
  writeFileSync(join(dir, "public/media", CUT, "w1600.webp"), bytes);
  const done = await syncMedia(dir, {
    record: async () => ({ "w1600.webp": hash }),
    fetch: async () => ({ bytes, sha256: hash }),
    sizes: async (asset) => {
      looked.push(asset);
      if (asset === OTHER) throw new Error("timeout");
      return undefined;
    },
  });
  expect(existsSync(join(dir, "public/media", CUT, "w1600.webp"))).toBe(false);
  expect(looked).toEqual([CUT, OTHER]);
  expect(done.faults.length).toBe(2);
});
