import { spawn } from "node:child_process";
import { setImmediate as turn } from "node:timers/promises";
import { imageAt } from "@smithable/core";
import { webpSize } from "./picture-style.js";
import type { PlacedPicture } from "./pictures.js";
import { childOptions } from "./secrets.js";
import type { WebsiteAsset } from "./website-assets.js";
import { digest, rasterType } from "./website-input.js";

/** The most one picture of an import may be, in bytes. */
export const PICTURE_CAP = 512 * 1024;
const cap = PICTURE_CAP;
const SIZES = [1600, 960, 480];
/** FFmpeg processes at once, each on one thread. */
const AT_ONCE = 2;
const ATTEMPT_MS = 5000;
/**
 * For all the pictures of one import: as long as reading the site may take. An import brings at
 * most 20 originals, so some 60 attempts; two at a time, that leaves each two seconds on average.
 */
const TOTAL_MS = 60_000;

/**
 * One FFmpeg run: what it wrote, or nothing when it failed, passed a limit or `end` stopped it.
 * Settles only once the child has ended. A missing FFmpeg ends the rest too: no run would find it.
 */
function ffmpeg(args: string[], input: Uint8Array, ms: number, end: AbortController) {
  return new Promise<Buffer | undefined>((resolve) => {
    if (end.signal.aborted) return resolve(undefined);
    const child = spawn("ffmpeg", args, { ...childOptions() });
    child.on("error", (error: NodeJS.ErrnoException) => {
      if (child.pid !== undefined) return; // It did start: "close" settles it.
      if (error.code === "ENOENT") end.abort();
      resolve(undefined);
    });
    // Not started: "error" follows, and there may be no streams.
    if (child.pid === undefined) return;
    let stopped = false;
    const stop = () => {
      stopped = true;
      child.kill("SIGKILL");
      // "close" then waits for the child alone, not for whoever else holds its output open.
      for (const stream of [child.stdin, child.stdout, child.stderr]) stream.destroy();
    };
    const timer = setTimeout(stop, ms);
    end.signal.addEventListener("abort", stop, { once: true });
    const chunks: Buffer[] = [];
    let written = 0,
      complaints = 0;
    child.stdout.on("data", (chunk: Buffer) => {
      written += chunk.length;
      if (written > cap) stop();
      else chunks.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      complaints += chunk.length;
      if (complaints > cap) stop();
    });
    child.on("close", (status) => {
      clearTimeout(timer);
      end.signal.removeEventListener("abort", stop);
      // A child that ended before it was given the whole picture made no copy of it.
      const made = status === 0 && !stopped && child.stdin.writableFinished;
      resolve(made ? Buffer.concat(chunks) : undefined);
    });
    // A failed read would otherwise end the whole process, with the other child still running.
    child.stdout.on("error", stop);
    child.stderr.on("error", stop);
    // EPIPE, when the child has already ended: "close" judges it.
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

// Decode only the expected still image format, one frame from stdin. In particular,
// no untrusted URL, file name or input option goes on the command line.
async function resize(input: Uint8Array, width: number, ms: number, end: AbortController) {
  const type = rasterType(input);
  if (!type || input.length < 32) return;
  const decoder = type === "image/jpeg" ? "mjpeg" : type.slice(6);
  const bytes = await ffmpeg(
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
      // The encoder's own file. FFmpeg's webp format fills in the size last, which a pipe refuses.
      "-f",
      "image2pipe",
      "pipe:1",
    ],
    input,
    ms,
    end,
  );
  const size = bytes && webpSize(bytes);
  if (!size || size.width < 100 || size.width > width) return;
  // A file that says another length than it has is shown by no browser.
  if (bytes.readUInt32LE(4) + 8 !== bytes.length) return;
  return { bytes, width: size.width };
}

type Version = { bytes: Buffer; width: number };

/** One picture's narrower copies, narrowest first; its own file stays as it is. None without FFmpeg. */
export async function narrowerCopies(bytes: Uint8Array, width: number): Promise<Version[]> {
  const end = new AbortController();
  const copies: Version[] = [];
  for (const size of SIZES) {
    if (size >= width) continue;
    const copy = await resize(bytes, size, ATTEMPT_MS, end);
    if (copy && copy.width < width && !copies.some((c) => c.width === copy.width))
      copies.unshift(copy);
  }
  return copies;
}

/**
 * Each photo's versions, widest first, in the photos' order whichever is done first. A photo still
 * unfinished when the time is up has none, so it keeps its original file.
 */
async function render(photos: PlacedPicture[], limits: { attempt: number; total: number }) {
  const end = new AbortController();
  const timer = setTimeout(() => end.abort(), limits.total);
  const done: Version[][] = photos.map(() => []);
  const waiting = photos.entries();
  const work = async () => {
    for (const [i, photo] of waiting) {
      const versions: Version[] = [];
      for (const size of SIZES) {
        if (versions[0] && versions[0].width <= size) continue;
        const copy = await resize(photo.bytes, size, limits.attempt, end);
        if (!copy && end.signal.aborted) return;
        if (copy && !versions.some((v) => v.width === copy.width)) versions.push(copy);
      }
      done[i] = versions;
    }
  };
  const workers = Array.from({ length: AT_ONCE }, async (_, n) => {
    try {
      // The first run tells whether FFmpeg is there, before another one starts.
      if (n > 0) await turn();
      await work();
    } catch (error) {
      end.abort();
      throw error;
    }
  });
  // An error is thrown only once the other children have ended too.
  const results = await Promise.allSettled(workers);
  clearTimeout(timer);
  for (const result of results) if (result.status === "rejected") throw result.reason;
  return done;
}

/** Keep width copies beside their main file, each separately hashed for publication review. */
export async function websiteWidths(
  pictures: PlacedPicture[],
  assets: WebsiteAsset[],
  out: (message: string) => void,
  limits = { attempt: ATTEMPT_MS, total: TOTAL_MS },
) {
  const sizes = new Map<string, { width: number; widths: number[] }>();
  let missed = 0,
    originalBytes = 0,
    phoneBytes = 0;
  const copies: WebsiteAsset[] = [];
  const photos = assets
    .filter((a) => a.source.kind !== "placeholder" && a.role !== "logo" && a.role !== "icon")
    .map((asset) => {
      const photo = pictures.find((p) => `images/${p.file}` === asset.path);
      if (!photo) throw new Error("Missing website picture");
      return { asset, photo };
    });
  const rendered = await render(
    photos.map((p) => p.photo),
    limits,
  );
  // One after the other from here: which name is taken, and the cap, depend on the order.
  for (const [i, { asset, photo }] of photos.entries()) {
    const [main, ...others] = rendered[i] ?? [];
    if (!main) {
      missed++;
      continue;
    }
    const hash = digest(main.bytes);
    const path = `images/${asset.source.kind === "library" ? "library" : "originals"}/${hash}.webp`;
    // Two distinct sources may encode identically. Keep their review identities separate.
    if (assets.some((other) => other !== asset && other.path === path)) {
      missed++;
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
  if (missed) out(`Could not resize ${missed} website picture(s). Kept the original files.\n`);
  assets.push(...copies);
  return sizes;
}
