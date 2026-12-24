import { expect, test } from "vitest";
import {
  drawable,
  ICON_SIZES,
  iconRoute,
  iconsModule,
  png,
  tilePath,
  tilePixels,
} from "./icons.js";

// The test runs in Node; the engine itself imports nothing of it.
const { crc32, inflateSync } = process.getBuiltinModule("node:zlib");

/** A PNG read back: its chunks checked, its pixels unpacked. */
function read(bytes: Uint8Array) {
  expect([...bytes.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  const chunks: Record<string, Uint8Array> = {};
  for (let at = 8; at < bytes.length; ) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...bytes.slice(at + 4, at + 8));
    chunks[type] = bytes.slice(at + 8, at + 8 + length);
    // Each chunk's CRC, checked by Node's own.
    expect(view.getUint32(at + 8 + length)).toBe(crc32(bytes.slice(at + 4, at + 8 + length)));
    at += 12 + length;
  }
  const size = new DataView(chunks.IHDR?.buffer as ArrayBuffer).getUint32(0);
  const raw = inflateSync(chunks.IDAT as Uint8Array);
  const stride = Math.ceil(size / 8) + 1;
  const pixels = Array.from({ length: size * size }, (_, i) => {
    const y = Math.floor(i / size);
    const x = i % size;
    return ((raw[y * stride + 1 + (x >> 3)] ?? 0) >> (7 - (x & 7))) & 1;
  });
  return { size, palette: [...(chunks.PLTE as Uint8Array)], pixels, chunks: Object.keys(chunks) };
}

test("a tile PNG reads back as its size, colours and pixels, and is the same each time", () => {
  const pixels = tilePixels(180, "AB");
  const bytes = png(180, pixels, "#112233", "#ffffff");
  const back = read(bytes);
  expect(back.chunks).toEqual(["IHDR", "PLTE", "IDAT", "IEND"]);
  expect(back.size).toBe(180);
  expect(back.palette).toEqual([0x11, 0x22, 0x33, 255, 255, 255]);
  expect(back.pixels).toEqual([...pixels]);
  expect(back.pixels.some(Boolean)).toBe(true);
  expect(png(180, tilePixels(180, "AB"), "#112233", "#ffffff")).toEqual(bytes);
});

test("the 512 icon stays small; a picture past one stored block reads back too", () => {
  const bytes = png(512, tilePixels(512, "Q"), "#000000", "#ffffff");
  expect(read(bytes).size).toBe(512);
  expect(bytes.length).toBeLessThan(34_000);
  // 1100 rows of 139 bytes: 152,900 raw, three stored blocks.
  const large = tilePixels(1100, "W8");
  expect(read(png(1100, large, "#000000", "#ffffff")).pixels).toEqual([...large]);
});

test("only A to Z and 0 to 9 are drawn, marks dropped first; anything else is the plain tile", () => {
  expect(drawable("Éa")).toBe("EA");
  expect(drawable("Ø")).toBe("");
  expect(drawable("مر")).toBe("");
  expect(tilePixels(192, "").some(Boolean)).toBe(false);
});

test("the module holds each size, and each route answers its own path", () => {
  const module = iconsModule("#112233", "#ffffff", "Ab");
  for (const path of Object.keys(ICON_SIZES)) expect(module).toContain(`"${path}"`);
  expect(module).toContain('"Content-Type": "image/png"');
  expect(iconRoute("/icon-192.png")).toContain('createFileRoute("/icon-192.png")');
});

test("the maskable icon's letters stay inside the circle a launcher may cut, 40% of the side", () => {
  for (const letters of ["W", "WM"]) {
    let far = 0;
    for (const [i, on] of tilePixels(512, letters).entries())
      if (on) far = Math.max(far, Math.hypot((i % 512) - 256, Math.floor(i / 512) - 256));
    expect(far).toBeLessThan(512 * 0.4);
  }
});

test("the tile as an Android path: a rectangle for each run of the letters, else a rounded square", () => {
  // I is one row of three, five of one, one of three.
  expect(tilePath("I", 24, 14).match(/M/g)).toHaveLength(7);
  expect(tilePath("I", 24, 14)).toMatch(/^M9,5h6v2\.1h-6z/);
  expect(tilePath("مر", 24, 20)).toMatch(/^M6,2h12a4,4 /);
});
