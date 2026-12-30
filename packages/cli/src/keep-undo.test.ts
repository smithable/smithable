import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateApp } from "@smithable/adapter-tanstack";
import { YamlEditor } from "@smithable/core";
import { afterEach, expect, test, vi } from "vitest";
import { ensureRepository } from "./git.js";
import { op, runOperation } from "./op.js";
import { webpSize } from "./picture-style.js";
import { libraryBase } from "./pictures.js";
import { redo } from "./redo.js";
import { releaseReview } from "./release-review.js";
import { writesWebp } from "./test-ffmpeg.js";
import { captureIo } from "./test-io.js";
import { undo } from "./undo.js";
import { loadSpec } from "./validate.js";
import { VERSION } from "./version.js";

vi.mock("./generate.js", () => ({ generate: vi.fn(async () => 0) }));
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

test.each(["bowling-lanes", "bowling alley"])(
  "setSectionPicture places a library picture selected by %s with its credit and an undo",
  async (selector) => {
    const dir = mkdtempSync(join(tmpdir(), "smithable-section-library-"));
    roots.push(dir);
    writeFileSync(join(dir, ".gitignore"), "data/\n");
    writeFileSync(
      join(dir, "smithable.yml"),
      "smithable: 0.1\napp: { name: Club }\npages:\n  home: { route: /, landing: { hero: {} } }\n",
    );
    ensureRepository(dir);
    const bytes = Buffer.from("fixture library photo");
    const hash = createHash("sha256").update(bytes).digest("hex");
    const url = `${libraryBase()}/hero/bowling.webp`;
    const entry = {
      id: "bowling-lanes",
      subject: "bowling alley",
      kind: "hero",
      tags: ["bowling"],
      url,
      sha256: hash,
      generated: false,
      alt: "Empty lanes with bowling pins",
      credit: {
        author: "Fixture",
        page: "https://example.invalid/photo",
        licence: "CC0",
        fetched: "2026-01-01",
      },
    };
    const fetch = vi.fn(async (request: Parameters<typeof globalThis.fetch>[0]) => {
      if (request === `${libraryBase()}/latest.json`) return Response.json({ version: "fixture" });
      if (request === `${libraryBase()}/versions/fixture.json`)
        return Response.json({ version: "fixture", styles: [], entries: [entry] });
      if (request === url) return new Response(bytes);
      throw new Error(`Unexpected fixture request: ${request}`);
    });
    const io = captureIo();
    expect(
      await op(dir, io, "setSectionPicture", ["home", "hero", `library:${selector}`], {
        yes: true,
        fetch,
      }),
      io.stderr,
    ).toBe(0);
    const file = `section-${hash}.webp`;
    const path = join(dir, "public", "images", file);
    expect(readFileSync(path)).toEqual(bytes);
    expect(readFileSync(join(dir, "smithable.content.yml"), "utf8")).toContain("generated: false");
    expect(readFileSync(join(dir, "public", "images", "CREDITS.md"), "utf8")).toContain(
      "Fixture, CC0",
    );
    expect(await undo(dir, captureIo(), undefined, { yes: true })).toBe(0);
    expect(existsSync(path)).toBe(false);
    const again = captureIo();
    expect(await redo(dir, again), again.stderr).toBe(0);
    expect(readFileSync(path)).toEqual(bytes);
    expect(fetch).toHaveBeenCalledTimes(3);
  },
);

test.skipIf(!writesWebp())(
  "a library picture set by the operation gets the phone copies, once, and undo takes them (T3770)",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "smithable-library-copies-"));
    roots.push(dir);
    writeFileSync(join(dir, ".gitignore"), "data/\n");
    writeFileSync(
      join(dir, "smithable.yml"),
      "smithable: 0.1\napp: { name: School }\npages:\n  home: { route: /, landing: { hero: {} } }\n",
    );
    writeFileSync(
      join(dir, "smithable.auth.yml"),
      "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\nadmins: [a@example.test]\n",
    );
    ensureRepository(dir);
    const drawn = spawnSync("ffmpeg", [
      ...["-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=s=1536x1024", "-frames:v", "1"],
      ...["-c:v", "libwebp", "-f", "image2pipe", "pipe:1"],
    ]);
    const bytes = Buffer.from(drawn.stdout);
    expect(webpSize(bytes)?.width).toBe(1536);
    const hash = createHash("sha256").update(bytes).digest("hex");
    const url = `${libraryBase()}/hero/car.webp`;
    const entry = { id: "car", subject: "car", kind: "hero", tags: ["car"], url, sha256: hash };
    const version = {
      version: "fixture",
      styles: [],
      entries: [{ ...entry, generated: true, alt: "A car" }],
    };
    const fetch = async (request: Parameters<typeof globalThis.fetch>[0]) =>
      request === url
        ? new Response(bytes)
        : Response.json(
            request === `${libraryBase()}/latest.json` ? { version: "fixture" } : version,
          );
    const set = async () => {
      const io = captureIo();
      const args = ["home", "hero", "library:car"];
      expect(await op(dir, io, "setSectionPicture", args, { yes: true, fetch }), io.stderr).toBe(0);
    };
    await set();
    const image = () =>
      new YamlEditor(readFileSync(join(dir, "smithable.content.yml"), "utf8")).get([
        "pages",
        "home",
        "hero",
        "image",
      ]);
    const placed = {
      src: `images/section-${hash}.webp`,
      alt: "A car",
      width: 1536,
      widths: [480, 960],
      generated: true,
    };
    expect(image()).toEqual(placed);
    const files = ["", "-480", "-960"].map((w) =>
      join(dir, "public", "images", `section-${hash}${w}.webp`),
    );
    expect(readFileSync(files[0] as string)).toEqual(bytes);
    expect(files.map((file) => webpSize(readFileSync(file))?.width)).toEqual([1536, 480, 960]);
    // The page offers them.
    const { ir, auth, content } = loadSpec(dir, captureIo());
    if (!ir || !auth) throw new Error("fixture spec invalid");
    const pages = generateApp(ir, {
      smithableVersion: VERSION,
      auth,
      ...(content ? { content } : {}),
    })
      .filter((file) => file.path.startsWith("src/"))
      .map((file) => file.content)
      .join("\n");
    for (const width of ["", "-480", "-960"])
      expect(pages).toContain(`/images/section-${hash}${width}.webp`);
    expect(await undo(dir, captureIo(), undefined, { yes: true })).toBe(0);
    expect(files.filter((file) => existsSync(file))).toEqual([]);
    expect(await redo(dir, captureIo())).toBe(0);
    expect(image()).toEqual(placed);
    expect(files.map((file) => webpSize(readFileSync(file))?.width)).toEqual([1536, 480, 960]);
    // Set again where the copies are there: the same picture, nothing refused.
    await set();
    await op(dir, captureIo(), "setSectionPicture", ["home", "hero"], { yes: true });
    expect(files.filter((file) => existsSync(file))).toEqual(files);
    await set();
    expect(image()).toEqual(placed);
    // Undo takes back the change alone: the files were there before it.
    expect(await undo(dir, captureIo(), undefined, { yes: true })).toBe(0);
    expect(image()).toBeUndefined();
    expect(files.filter((file) => existsSync(file))).toEqual(files);
    // A file of another content under a copy's name is neither offered nor written over.
    writeFileSync(files[1] as string, "another file");
    ensureRepository(dir);
    spawnSync("git", ["-C", dir, "commit", "-qam", "another file"]);
    await set();
    expect(image()).toEqual({ ...placed, widths: [960] });
    expect(readFileSync(files[1] as string, "utf8")).toBe("another file");
    // The sizes are the host's to say: a person's or a model's are refused, whatever stands beside.
    for (const from of [undefined, "model"] as const) {
      const io = captureIo();
      const given = { page: "home", section: "hero", src: placed.src, alt: "A car" };
      const sizes = { generated: false, rendition: { width: 4000, widths: [100] } };
      const flags = { yes: true, ...(from ? { from } : {}) };
      expect(await runOperation(dir, io, "setSectionPicture", { ...given, ...sizes }, flags)).toBe(
        2,
      );
      expect(io.stderr).toContain("from the host's own record only");
    }
    expect(image()).toEqual({ ...placed, widths: [960] });
  },
);

const content = `smithableContent: 0.1
languages: [sv]
pages:
  home:
    hero:
      image: { src: images/hero.webp, alt: A roof, generated: true }
    jobs:
      items:
        - image: { src: images/jobs/a.webp, alt: A roof, generated: true }
          caption: The first roof
        - image: { src: images/jobs/b.webp, alt: B roof, generated: true }
          caption: The second roof
`;
const swedish = `smithableContent: 0.1
pages:
  home:
    jobs:
      items:
        - caption: Det första taket
        - caption: Det andra taket
`;

test("a review's stale Remove is refused when a gallery holds its file twice (T1231)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "smithable-keep-stale-"));
  roots.push(dir);
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Roofs }\npages:\n  home:\n    route: /\n    landing:\n      hero: {}\n      jobs: { gallery:, pictures: work }\n",
  );
  writeFileSync(
    join(dir, "smithable.content.yml"),
    content.split("images/jobs/b.webp").join("images/jobs/a.webp"),
  );
  mkdirSync(join(dir, ".smithable"), { recursive: true });
  writeFileSync(join(dir, ".smithable/files.json"), '{"files":{}}\n');
  ensureRepository(dir);
  const review = releaseReview(dir);
  expect(review.revision).toMatch(/^[a-f0-9]{64}$/);
  const remove = { page: "home", section: "jobs", item: 0, was: "images/jobs/a.webp" };
  const flags = { yes: true, reportLater: true, expectedRevision: review.revision };
  // The review's click passes; the same click again, from the review read before it, would take
  // the second copy, and is refused.
  const io = captureIo();
  expect(await runOperation(dir, io, "setSectionPicture", remove, flags), io.stderr).toBe(0);
  expect(readFileSync(join(dir, "smithable.content.yml"), "utf8")).not.toContain("The first roof");
  const stale = captureIo();
  expect(await runOperation(dir, stale, "setSectionPicture", remove, flags)).toBe(1);
  expect(stale.stderr).toMatch(/changed/);
  expect(readFileSync(join(dir, "smithable.content.yml"), "utf8")).toContain("The second roof");
});

test("undo of a gallery picture's Remove brings back its caption, its translation and its keep (T1175)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "smithable-keep-undo-"));
  roots.push(dir);
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Roofs }\npages:\n  home:\n    route: /\n    landing:\n      hero: {}\n      jobs: { gallery:, pictures: work }\n",
  );
  writeFileSync(join(dir, "smithable.content.yml"), content);
  writeFileSync(join(dir, "smithable.content.sv.yml"), swedish);
  mkdirSync(join(dir, ".smithable"), { recursive: true });
  writeFileSync(join(dir, ".smithable/files.json"), '{"files":{}}\n');
  ensureRepository(dir);
  const flags = { yes: true, reportLater: true };
  const op = async (name: string, args: Record<string, unknown>) => {
    const io = captureIo();
    expect(await runOperation(dir, io, name, args, flags), io.stderr).toBe(0);
  };
  const read = (file: string) => readFileSync(join(dir, file), "utf8");
  await op("keepPicture", { page: "home", section: "jobs", item: 0, was: "images/jobs/a.webp" });
  const kept = read("smithable.content.yml");
  expect(kept).toContain("kept: true");
  await op("setSectionPicture", {
    page: "home",
    section: "jobs",
    item: 0,
    was: "images/jobs/a.webp",
  });
  expect(read("smithable.content.yml")).not.toContain("The first roof");
  expect(read("smithable.content.sv.yml")).not.toContain("Det första taket");
  expect(await undo(dir, captureIo())).toBe(0);
  expect(read("smithable.content.yml")).toBe(kept);
  expect(read("smithable.content.sv.yml")).toBe(swedish);
  expect(await undo(dir, captureIo())).toBe(0);
  expect(read("smithable.content.yml")).toBe(content);
});
