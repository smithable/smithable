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

const bytes = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const chunk = (type: string, length: number) => {
  const out = new Uint8Array(12 + length);
  new DataView(out.buffer).setUint32(0, length);
  out.set(bytes(type), 4);
  return out;
};

test("an animation is not turned into a still picture, wherever its header says it", async () => {
  browser("image/webp");
  const pad = new Uint8Array(MAX_BYTES);
  for (const [type, parts] of [
    ["image/webp", [bytes("RIFF....WEBPVP8X....\u0002"), pad]],
    ["image/png", [bytes("\u0089PNG\r\n\u001a\n"), chunk("iCCP", 100_000), chunk("acTL", 8), pad]],
    ["image/avif", [bytes("\0\0\0\u0018ftypavif\0\0\0\0mif1avis"), pad]],
  ] as const) {
    const file = new File([...parts], "a", { type });
    expect(await shrinkPicture(file)).toBe(file);
  }
  // A still png, whatever its data holds after the picture starts, is shrunk.
  const still = new File(
    [bytes("\u0089PNG\r\n\u001a\n"), chunk("IDAT", 4), bytes("acTL"), pad],
    "a.png",
    { type: "image/png" },
  );
  expect((await shrinkPicture(still)).type).toBe("image/webp");
});
