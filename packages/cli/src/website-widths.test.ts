import { spawnSync } from "node:child_process";
import { expect, test, vi } from "vitest";
import { webpSize } from "./picture-style.js";
import { parseAssetManifest, type WebsiteAsset } from "./website-assets.js";
import { digest } from "./website-input.js";
import { websiteWidths } from "./website-widths.js";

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
test("without FFmpeg an accepted photo larger than the copy cap keeps its review record", () => {
  const bytes = Buffer.alloc(512 * 1024 + 1);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  const { pictures, assets } = photo(bytes);
  const out = vi.fn();
  vi.stubEnv("PATH", "/missing-ffmpeg");
  try {
    expect(websiteWidths(pictures, assets, out).size).toBe(0);
  } finally {
    vi.unstubAllEnvs();
  }
  expect({ pictures, assets }).toEqual(photo(bytes));
  expect(out).toHaveBeenCalledWith(
    "Could not resize 1 website picture(s). Kept the original files.\n",
  );
});
test("a width copy needs a matching reviewed parent", () => {
  const { assets } = photo(Buffer.from("photo"));
  const orphan = { ...assets[0], path: assets[0]?.path.replace(".png", "-480.webp") };
  expect(() => parseAssetManifest({ version: 1, assets: [orphan] })).toThrow(
    "matching reviewed source",
  );
});
test.skipIf(spawnSync("ffmpeg", ["-version"]).status !== 0)(
  "an invented raster has capped WebP copies with individual digests",
  () => {
    const source = spawnSync("ffmpeg", [
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=c=blue:s=1800x900",
      "-frames:v",
      "1",
      "-c:v",
      "png",
      "-threads",
      "1",
      "-f",
      "image2pipe",
      "pipe:1",
    ]);
    const { pictures, assets } = photo(source.stdout);
    const sizes = websiteWidths(pictures, assets, () => {});
    expect(sizes.get(assets[0]?.path ?? "")).toEqual({ width: 1600, widths: [480, 960] });
    expect(parseAssetManifest({ version: 1, assets }).assets).toHaveLength(3);
    expect(pictures.map((p) => webpSize(p.bytes)?.width)).toEqual([1600, 480, 960]);
    for (const [i, p] of pictures.entries()) {
      expect(assets[i]?.sha256).toBe(digest(p.bytes));
      expect(p.bytes.length).toBeLessThanOrEqual(512 * 1024);
    }
  },
);
