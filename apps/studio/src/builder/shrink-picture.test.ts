import { afterEach, expect, test, vi } from "vitest";
import { MAX_BYTES, shrinkPicture } from "./shrink-picture";

const big = (type: string) => new File([new Uint8Array(MAX_BYTES + 1)], "photo.jpg", { type });

afterEach(() => vi.unstubAllGlobals());

function browser(written: string) {
  const sizes: number[][] = [];
  vi.stubGlobal("createImageBitmap", async () => ({ width: 4000, height: 3000, close() {} }));
  vi.stubGlobal("document", {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => ({ drawImage() {} }),
      toBlob(done: (blob: Blob) => void) {
        sizes.push([this.width, this.height]);
        done(new Blob(["small"], { type: written }));
      },
    }),
  });
  return sizes;
}

test("a photo over the limit is scaled to 1600 px and sent as webp", async () => {
  const sizes = browser("image/webp");
  const sent = await shrinkPicture(big("image/jpeg"));
  expect([sent.name, sent.type, sent.size]).toEqual(["photo.webp", "image/webp", 5]);
  expect(sizes).toEqual([[1600, 1200]]);
});

test("a small photo, another kind of file and a browser without webp keep the file", async () => {
  browser("image/png");
  const small = new File(["x"], "a.png", { type: "image/png" });
  expect(await shrinkPicture(small)).toBe(small);
  const gif = big("image/gif");
  expect(await shrinkPicture(gif)).toBe(gif);
  const jpeg = big("image/jpeg");
  expect(await shrinkPicture(jpeg)).toBe(jpeg);
});

test("an animation is not turned into a still picture", async () => {
  browser("image/webp");
  for (const [type, mark] of [
    ["image/webp", "RIFF....WEBPVP8X....ANIM"],
    ["image/png", "....IHDR....acTL"],
    ["image/avif", "....ftypavis"],
  ] as const) {
    const file = new File([mark, new Uint8Array(MAX_BYTES)], "a", { type });
    expect(await shrinkPicture(file)).toBe(file);
  }
});
