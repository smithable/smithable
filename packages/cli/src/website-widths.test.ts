import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { webpSize } from "./picture-style.js";
import { childOptions } from "./secrets.js";
import { tempDir } from "./test-dir.js";
import { writesWebp } from "./test-ffmpeg.js";
import { parseAssetManifest, type WebsiteAsset } from "./website-assets.js";
import { digest } from "./website-input.js";
import { websiteWidths } from "./website-widths.js";

vi.mock("node:child_process", async (original) => {
  const real = await original<typeof import("node:child_process")>();
  return { ...real, spawn: vi.fn(real.spawn) };
});
vi.mock("./secrets.js", async (original) => {
  const real = await original<typeof import("./secrets.js")>();
  return { ...real, childOptions: vi.fn(real.childOptions) };
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.mocked(spawn).mockClear();
});

function photo(bytes: Buffer) {
  const sha256 = digest(bytes);
  const file = `originals/${sha256}.png`;
  const asset: WebsiteAsset = {
    path: `images/${file}`,
    sha256,
    role: "hero",
    source: {
      kind: "original",
      authorizationId: "permission",
      url: "https://studio.example/banner.png",
    },
    concept: false,
    factualPhotoReview: true,
  };
  return { assets: [asset], pictures: [{ file, bytes, alt: "Banner" }] };
}
test("without FFmpeg an accepted photo larger than the copy cap keeps its review record", async () => {
  const bytes = Buffer.alloc(512 * 1024 + 1);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  const { pictures, assets } = photo(bytes);
  const out = vi.fn();
  vi.stubEnv("PATH", "/missing-ffmpeg");
  expect((await websiteWidths(pictures, assets, out)).size).toBe(0);
  expect({ pictures, assets }).toEqual(photo(bytes));
  expect(out).toHaveBeenCalledWith(
    "Could not resize 1 website picture(s). Kept the original files.\n",
  );
});
test("an FFmpeg without the WebP encoder, or none, counts as one that cannot make copies", () => {
  const dir = tempDir("ffmpeg-stand-in-");
  const says = (encoder: string) => {
    writeFileSync(join(dir, "ffmpeg"), `#!/bin/sh\necho ' V....D ${encoder}  an encoder'\n`);
    chmodSync(join(dir, "ffmpeg"), 0o755);
    return writesWebp(dir);
  };
  expect(says("png")).toBe(false);
  expect(says("libwebp_anim")).toBe(false);
  expect(says("libwebp")).toBe(true);
  expect(writesWebp("/missing-ffmpeg")).toBe(false);
});
test("a width copy needs a matching reviewed parent", () => {
  const { assets } = photo(Buffer.from("photo"));
  const orphan = { ...assets[0], path: assets[0]?.path.replace(".png", "-480.webp") };
  expect(() => parseAssetManifest({ version: 1, assets: [orphan] })).toThrow(
    "matching reviewed source",
  );
});
test.skipIf(!writesWebp())(
  "an invented raster has capped WebP copies with individual digests",
  async () => {
    const source = spawnSync(
      "ffmpeg",
      [
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        // Detailed, so that its copies are larger than what FFmpeg holds back before a pipe.
        "testsrc2=s=1800x900,noise=alls=10:allf=t",
        "-frames:v",
        "1",
        "-c:v",
        "png",
        "-threads",
        "1",
        "-f",
        "image2pipe",
        "pipe:1",
      ],
      { maxBuffer: 2 ** 24 },
    );
    const { pictures, assets } = photo(source.stdout);
    const sizes = await websiteWidths(pictures, assets, () => {});
    expect(sizes.get(assets[0]?.path ?? "")).toEqual({ width: 1600, widths: [480, 960] });
    expect(parseAssetManifest({ version: 1, assets }).assets).toHaveLength(3);
    expect(pictures.map((p) => webpSize(p.bytes)?.width)).toEqual([1600, 480, 960]);
    expect(pictures[0]?.bytes.length).toBeGreaterThan(40 * 1024);
    for (const [i, p] of pictures.entries()) {
      expect(assets[i]?.sha256).toBe(digest(p.bytes));
      expect(p.bytes.length).toBeLessThanOrEqual(512 * 1024);
      // It decodes whole, and says its own length, without which no browser shows it.
      const decoded = spawnSync(
        "ffmpeg",
        [
          "-v",
          "error",
          "-f",
          "image2pipe",
          "-c:v",
          "webp",
          "-i",
          "pipe:0",
          "-f",
          "rawvideo",
          "-pix_fmt",
          "gray",
          "pipe:1",
        ],
        { input: p.bytes, maxBuffer: 2 ** 24 },
      );
      const width = webpSize(p.bytes)?.width ?? 0;
      expect(decoded.stdout.length, String(decoded.stderr)).toBe((width * width) / 2);
      expect(Buffer.from(p.bytes).readUInt32LE(4) + 8).toBe(p.bytes.length);
    }
  },
);

/** What the stand-in does with a picture: nothing said is a copy at each width asked for. */
type Plan = {
  name: string;
  /** Milliseconds before it answers; with "never" it is there until it is killed (or 20 s, so that a failing test leaves none). */
  wait?: number | "never";
  /** Answers at once for a wider copy, and waits from this width down. */
  from?: number;
  /** Writes more than a copy may have, and stays. */
  flood?: "stdout" | "stderr";
  /** Answers and ends without reading its input. */
  early?: boolean;
  /** The length its files say, when not their own. */
  says?: number;
  bytes?: number;
};
const STAND_IN = `#!${process.execPath}
const { appendFileSync, readFileSync } = require("node:fs");
const log = (what) => appendFileSync(__dirname + "/log", what + " " + process.pid + "\\n");
process.on("SIGTERM", () => {});
log("start");
const width = Number(/min\\((\\d+),iw/.exec(process.argv.join(" "))[1]);
const copy = (name) => {
  const b = Buffer.alloc(30);
  b.write("RIFF", 0);
  b.write("WEBPVP8X", 8);
  b.writeUIntLE(width - 1, 24, 3);
  const file = Buffer.concat([b, Buffer.from(name + " " + width)]);
  file.writeUInt32LE((plan.says ?? file.length) - 8, 4);
  return file;
};
const answer = (name) => process.stdout.write(copy(name), () => { log("end"); process.exit(0); });
const first = Buffer.alloc(1000);
const n = require("node:fs").readSync(0, first);
const plan = JSON.parse(first.subarray(8, n).toString().split("\\n")[0]);
if (plan.early) answer(plan.name);
else {
  readFileSync(0);
  if (plan.flood) process[plan.flood].write(Buffer.concat([copy(plan.name), Buffer.alloc(600 * 1024)]));
  if (width > plan.from) answer(plan.name);
  else if (plan.flood || plan.wait === "never") setTimeout(process.exit, 20_000, 1);
  else setTimeout(answer, plan.wait ?? 0, plan.name);
}
`;

describe("with a stand-in ffmpeg", () => {
  let log = "";
  function standIn() {
    const dir = tempDir();
    writeFileSync(join(dir, "ffmpeg"), STAND_IN);
    chmodSync(join(dir, "ffmpeg"), 0o755);
    vi.stubEnv("PATH", dir);
    log = join(dir, "log");
  }
  const runs = () =>
    (existsSync(log) ? readFileSync(log, "utf8") : "")
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split(" ") as [string, string]);
  /** The runs that have not ended, by asking the system. */
  const alive = () =>
    vi.mocked(spawn).mock.results.filter(({ value }) => {
      try {
        return process.kill((value as ReturnType<typeof spawn>).pid ?? 0, 0);
      } catch {
        return false;
      }
    });
  function given(...plans: Plan[]) {
    const all = plans.map((plan) => {
      const head = Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        Buffer.from(`${JSON.stringify(plan)}\n`),
      ]);
      return photo(Buffer.concat([head, Buffer.alloc((plan.bytes ?? 2000) - head.length)]));
    });
    return { pictures: all.flatMap((p) => p.pictures), assets: all.flatMap((p) => p.assets) };
  }
  async function made(plans: Plan[], limits?: { attempt: number; total: number }) {
    const { pictures, assets } = given(...plans);
    const said: string[] = [];
    const sizes = await websiteWidths(pictures, assets, (m) => said.push(m), limits);
    return { pictures, assets, sizes, said };
  }
  const kept = (n: number) =>
    `Could not resize ${n} website picture(s). Kept the original files.\n`;

  test("a timer fires while a slow picture is resized", async () => {
    standIn();
    let ticks = 0;
    const timer = setInterval(() => ticks++, 10);
    const { sizes } = await made([{ name: "slow", wait: 200 }]);
    clearInterval(timer);
    expect([...sizes.values()]).toEqual([{ width: 1600, widths: [480, 960] }]);
    expect(ticks).toBeGreaterThan(10);
  });

  test("pictures finishing in another order give the same files, hashes and order, two at a time", async () => {
    standIn();
    const names = ["a", "b", "c", "d"];
    const result = async (waits: number[]) => {
      const { pictures, assets, sizes, said } = await made(
        names.map((name, i) => ({ name, wait: waits[i] })),
      );
      return {
        files: pictures.map((p) => [p.file, digest(p.bytes)]),
        assets: assets.map((a) => [a.path, a.sha256]),
        sizes: [...sizes],
        said,
        texts: pictures.map((p) => Buffer.from(p.bytes.subarray(30)).toString()),
      };
    };
    const first = await result([200, 0, 100, 0]);
    let now = 0,
      most = 0;
    for (const [what] of runs()) {
      now += what === "start" ? 1 : -1;
      most = Math.max(most, now);
    }
    expect(most).toBe(2);
    expect(await result([0, 200, 0, 100])).toEqual(first);
    expect(first.texts).toEqual([
      ...names.map((n) => `${n} 1600`),
      ...names.flatMap((n) => [`${n} 480`, `${n} 960`]),
    ]);
    expect(first.assets.map(([, hash]) => hash)).toEqual(first.files.map(([, hash]) => hash));
  });

  test("the copies stop at sixty pictures, the first ones served first", async () => {
    standIn();
    const plans = Array.from({ length: 21 }, (_, i) => ({ name: `p${i}`, wait: i % 2 ? 0 : 20 }));
    const { assets, sizes } = await made(plans);
    expect(assets).toHaveLength(60);
    expect([...sizes.values()].map((s) => s.widths.length)).toEqual([
      ...Array.from({ length: 19 }, () => 2),
      1,
    ]);
  }, 30_000);

  test("a missing FFmpeg is looked for once", async () => {
    vi.stubEnv("PATH", "/missing-ffmpeg");
    const { said, sizes } = await made([{ name: "a" }, { name: "b" }, { name: "c" }]);
    expect(sizes.size).toBe(0);
    expect(said).toEqual([kept(3)]);
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  test.each(["stdout", "stderr"] as const)(
    "a run that writes too much to %s is stopped at once, and the next picture is made",
    async (flood) => {
      standIn();
      const before = performance.now();
      const { said, sizes, pictures } = await made([{ name: "flood", flood }, { name: "good" }]);
      expect(performance.now() - before).toBeLessThan(4000);
      expect(alive()).toEqual([]);
      expect(sizes.size).toBe(1);
      expect(said).toContain(kept(1));
      expect(pictures[0]?.file).toMatch(/\.png$/);
    },
  );

  test.each([
    ["none, as FFmpeg's webp format leaves it in a pipe", 8],
    ["more than there is", 4000],
  ])(
    "copies whose files say a wrong length, %s, are not used: the original stays as it was (T3745)",
    async (_, says) => {
      standIn();
      const { pictures: originals } = given({ name: "wrong", says });
      const { said, sizes, pictures, assets } = await made([
        { name: "wrong", says },
        { name: "good" },
      ]);
      expect(said).toContain(kept(1));
      expect(sizes.size).toBe(1);
      expect(pictures[0]).toEqual(originals[0]);
      expect(assets[0]?.sha256).toBe(digest(originals[0]?.bytes ?? new Uint8Array()));
      expect(assets[0]?.path).toBe(`images/${pictures[0]?.file}`);
      expect(assets).toHaveLength(4);
    },
  );

  test("a run that ends before it has read its picture makes no copy and breaks nothing", async () => {
    standIn();
    const early = { name: "early", early: true, bytes: 1024 * 1024 };
    const { said, pictures } = await made([early, { name: "good" }]);
    expect(said).toContain(kept(1));
    expect(pictures[0]?.file).toMatch(/\.png$/);
    expect(pictures[1]?.file).toMatch(/\.webp$/);
  });

  test("a run past its time is killed, and the next width is still tried", async () => {
    standIn();
    const { said } = await made([{ name: "stuck", wait: "never" }], {
      attempt: 300,
      total: 60_000,
    });
    expect(said).toEqual([kept(1)]);
    expect(spawn).toHaveBeenCalledTimes(3);
    expect(alive()).toEqual([]);
  });

  test("when the total time is up the unfinished pictures keep their originals", async () => {
    standIn();
    const plans: Plan[] = [
      { name: "good" },
      { name: "stuck halfway", wait: "never", from: 960 },
      { name: "stuck", wait: "never" },
      { name: "never begun" },
    ];
    const { said, sizes, pictures } = await made(plans, { attempt: 60_000, total: 3000 });
    expect(sizes.size).toBe(1);
    expect(said).toContain(kept(3));
    const originals = given(...plans).pictures;
    expect(pictures.slice(1, 4)).toEqual(originals.slice(1));
    expect(alive()).toEqual([]);
    expect(spawn).toHaveBeenCalledTimes(6);
  });

  test.each(["stdout", "stderr"] as const)(
    "a read error on %s ends that run only, and the next picture is made",
    async (name) => {
      standIn();
      const real = vi.mocked(spawn).getMockImplementation();
      vi.mocked(spawn).mockImplementationOnce((...args) => {
        const child = (real as typeof spawn)(...args);
        child[name]?.destroy(new Error("ECONNRESET"));
        return child;
      });
      const { said, sizes } = await made([{ name: "broken", wait: "never" }, { name: "good" }], {
        attempt: 1000,
        total: 60_000,
      });
      expect(sizes.size).toBe(1);
      expect(said).toContain(kept(1));
      expect(alive()).toEqual([]);
    },
  );

  test("an error leaves no run behind", async () => {
    standIn();
    const real = vi.mocked(childOptions).getMockImplementation();
    const { pictures, assets } = given({ name: "stuck", wait: "never" }, { name: "b" });
    vi.mocked(childOptions)
      .mockImplementationOnce((...args) => real?.(...args) ?? { env: process.env })
      .mockImplementationOnce(() => {
        throw new Error("No such user");
      });
    const limits = { attempt: 60_000, total: 60_000 };
    await expect(websiteWidths(pictures, assets, () => {}, limits)).rejects.toThrow("No such user");
    const child = vi.mocked(spawn).mock.results[0]?.value as ReturnType<typeof spawn>;
    expect(child.signalCode).toBe("SIGKILL");
    expect(alive()).toEqual([]);
    expect({ pictures, assets }).toEqual(given({ name: "stuck", wait: "never" }, { name: "b" }));
  });
});
