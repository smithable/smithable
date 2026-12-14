import { spawnSync } from "node:child_process";
import { imageAt } from "@smithable/core";
import { webpSize } from "./picture-style.js";
import type { PlacedPicture } from "./pictures.js";
import { childOptions } from "./secrets.js";
import type { WebsiteAsset } from "./website-assets.js";
import { digest, rasterType } from "./website-input.js";

const cap = 512 * 1024;
// Decode only the expected still image format, one frame from stdin. In particular,
// no untrusted URL, file name or input option goes on the command line.
function resize(input: Uint8Array, width: number) {
  const type = rasterType(input);
  if (!type || input.length < 32) return;
  const decoder = type === "image/jpeg" ? "mjpeg" : type.slice(6);
  const rendered = spawnSync(
    "ffmpeg",
    [
      "-nostdin",
      "-loglevel",
      "error",
      "-protocol_whitelist",
      "pipe",
      "-f",
      "image2pipe",
      "-c:v",
      decoder,
      "-threads",
      "1",
      "-max_pixels",
      "24000000",
      "-i",
      "pipe:0",
      "-frames:v",
      "1",
      "-filter_threads",
      "1",
      "-vf",
      `scale='min(${width},iw)':'min(${width},ih)':force_original_aspect_ratio=decrease`,
      "-c:v",
      "libwebp",
      "-quality",
      "80",
      "-threads",
      "1",
      "-f",
      "webp",
      "pipe:1",
    ],
    { ...childOptions(), input, timeout: 5000, maxBuffer: cap },
  );
  if (rendered.status !== 0 || rendered.error || rendered.stdout.length > cap) return;
  const size = webpSize(rendered.stdout);
  if (!size || size.width < 100 || size.width > width) return;
  return { bytes: rendered.stdout, width: size.width };
}

/** Keep width copies beside their main file, each separately hashed for publication review. */
export function websiteWidths(
  pictures: PlacedPicture[],
  assets: WebsiteAsset[],
  out: (message: string) => void,
) {
  const sizes = new Map<string, { width: number; widths: number[] }>();
  let missed = 0,
    originalBytes = 0,
    phoneBytes = 0;
  const copies: WebsiteAsset[] = [];
  for (const asset of assets) {
    if (asset.source.kind === "placeholder" || asset.role === "logo" || asset.role === "icon")
      continue;
    const photo = pictures.find((p) => `images/${p.file}` === asset.path);
    if (!photo) throw new Error("Missing website picture");
    const versions: { bytes: Buffer; width: number }[] = [];
    for (const size of [1600, 960, 480]) {
      if (versions[0] && versions[0].width <= size) continue;
      const copy = resize(photo.bytes, size);
      if (copy && !versions.some((v) => v.width === copy.width)) versions.push(copy);
    }
    const [main, ...others] = versions;
    if (!main) {
      if (photo.bytes.length > cap)
        throw new Error(
          "Cannot fit a website picture under 512 KiB. Check the picture and the local FFmpeg WebP encoder.",
        );
      missed++;
      continue;
    }
    const hash = digest(main.bytes);
    const path = `images/${asset.source.kind === "library" ? "library" : "originals"}/${hash}.webp`;
    // Two distinct sources may encode identically. Keep their review identities separate.
    if (assets.some((other) => other !== asset && other.path === path)) {
      if (photo.bytes.length > cap)
        throw new Error("Duplicate website picture exceeds the size limit.");
      continue;
    }
    const before = photo.bytes.length;
    asset.sha256 = hash;
    asset.path = path;
    photo.file = path.slice(7);
    photo.bytes = main.bytes;
    const widths: number[] = [];
    for (const { bytes, width } of others.reverse()) {
      if (assets.length + copies.length >= 60) break;
      const variant = imageAt(path, width);
      pictures.push({ ...photo, file: variant.slice(7), bytes });
      copies.push({ ...asset, path: variant, sha256: digest(bytes) });
      widths.push(width);
    }
    if (widths.length) {
      sizes.set(path, { width: main.width, widths });
      originalBytes += before;
      phoneBytes += others[0]?.bytes.length ?? main.bytes.length;
    }
  }
  if (sizes.size)
    out(
      `Made phone copies for ${sizes.size} picture(s), ${phoneBytes} bytes in total (originals ${originalBytes} bytes).\n`,
    );
  if (missed)
    out(
      `Could not resize ${missed} website picture(s). Kept files within the 512 KiB cap. Check FFmpeg with WebP support.\n`,
    );
  assets.push(...copies);
  return sizes;
}
