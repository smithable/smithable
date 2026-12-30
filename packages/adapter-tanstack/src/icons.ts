// The app's raster icons for a home screen (an iPhone takes no SVG there): its tile as PNG, made
// here by a small encoder of the engine's own, so no image library goes into the engine or the
// app. Two colours, 1 bit a pixel, deflate's stored blocks: the same input gives the same bytes.
import { HEADER } from "./shared.js";

/** The sizes made, by path: Apple's touch icon and the two a manifest names. */
export const ICON_SIZES = {
  "/apple-touch-icon.png": 180,
  "/icon-192.png": 192,
  "/icon-512.png": 512,
} as const;

// A 5x7 bitmap of A to Z and 0 to 9, a row a number, its high bit the left column.
const FONT: Record<string, number[]> = {
  A: [14, 17, 17, 31, 17, 17, 17],
  B: [30, 17, 17, 30, 17, 17, 30],
  C: [14, 17, 16, 16, 16, 17, 14],
  D: [30, 17, 17, 17, 17, 17, 30],
  E: [31, 16, 16, 30, 16, 16, 31],
  F: [31, 16, 16, 30, 16, 16, 16],
  G: [14, 17, 16, 23, 17, 17, 15],
  H: [17, 17, 17, 31, 17, 17, 17],
  I: [14, 4, 4, 4, 4, 4, 14],
  J: [7, 2, 2, 2, 2, 18, 12],
  K: [17, 18, 20, 24, 20, 18, 17],
  L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17],
  N: [17, 17, 25, 21, 19, 17, 17],
  O: [14, 17, 17, 17, 17, 17, 14],
  P: [30, 17, 17, 30, 16, 16, 16],
  Q: [14, 17, 17, 17, 21, 18, 13],
  R: [30, 17, 17, 30, 20, 18, 17],
  S: [15, 16, 16, 14, 1, 1, 30],
  T: [31, 4, 4, 4, 4, 4, 4],
  U: [17, 17, 17, 17, 17, 17, 14],
  V: [17, 17, 17, 17, 17, 10, 4],
  W: [17, 17, 17, 21, 21, 21, 10],
  X: [17, 17, 10, 4, 10, 17, 17],
  Y: [17, 17, 17, 10, 4, 4, 4],
  Z: [31, 1, 2, 4, 8, 16, 31],
  0: [14, 17, 19, 21, 25, 17, 14],
  1: [4, 12, 4, 4, 4, 4, 14],
  2: [14, 17, 1, 2, 4, 8, 31],
  3: [31, 2, 4, 2, 1, 17, 14],
  4: [2, 6, 10, 18, 31, 2, 2],
  5: [31, 16, 30, 1, 1, 17, 14],
  6: [6, 8, 16, 30, 17, 17, 14],
  7: [31, 1, 2, 4, 8, 8, 8],
  8: [14, 17, 17, 14, 17, 17, 14],
  9: [14, 17, 17, 15, 1, 2, 12],
};

/** The initials the bitmap can draw, or none: marks dropped first, anything else the plain tile. */
export function drawable(letters: string): string {
  const plain = letters.normalize("NFD").replace(/\p{M}/gu, "").toUpperCase();
  return [...plain].every((c) => FONT[c]) ? plain : "";
}

/** The tile's pixels, 1 where the letters are: a full square, the phone rounds it. */
export function tilePixels(size: number, letters: string): Uint8Array {
  const pixels = new Uint8Array(size * size);
  const glyphs = [...letters].map((c) => FONT[c] as number[]);
  if (!glyphs.length) return pixels;
  const columns = glyphs.length * 6 - 1;
  const scale = Math.floor((size * (glyphs.length > 1 ? 0.6 : 0.5)) / Math.max(columns, 7));
  const left = Math.floor((size - columns * scale) / 2);
  const top = Math.floor((size - 7 * scale) / 2);
  for (const [g, rows] of glyphs.entries())
    for (const [y, bits] of rows.entries())
      for (let x = 0; x < 5; x++) {
        if (!(bits & (16 >> x))) continue;
        for (let dy = 0; dy < scale; dy++) {
          const row = (top + y * scale + dy) * size + left;
          pixels.fill(1, row + (g * 6 + x) * scale, row + (g * 6 + x + 1) * scale);
        }
      }
  return pixels;
}

/**
 * The same letters as an Android vector's path, centred in a square of `size`, at most `width`
 * wide; a rounded square for initials the bitmap cannot draw.
 */
export function tilePath(letters: string, size: number, width: number): string {
  const glyphs = [...drawable(letters)].map((c) => FONT[c] as number[]);
  const at = (n: number) => String(Number(n.toFixed(3)));
  if (!glyphs.length) {
    const r = width / 5;
    const side = at(width - 2 * r);
    const arc = (x: number, y: number) => `a${at(r)},${at(r)} 0 0 1 ${at(x)},${at(y)}`;
    return `M${at((size - width) / 2 + r)},${at((size - width) / 2)}h${side}${arc(r, r)}v${side}${arc(-r, r)}h-${side}${arc(-r, -r)}v-${side}${arc(r, -r)}z`;
  }
  const columns = glyphs.length * 6 - 1;
  const cell = width / Math.max(columns, 7);
  const left = (size - columns * cell) / 2;
  const top = (size - 7 * cell) / 2;
  // A rectangle for each run of a row, a little into the next row so no seam shows between them.
  return glyphs
    .flatMap((rows, g) =>
      rows.flatMap((bits, y) =>
        [...bits.toString(2).padStart(5, "0").matchAll(/1+/g)].map((run) => {
          const w = at(run[0].length * cell);
          return `M${at(left + (g * 6 + run.index) * cell)},${at(top + y * cell)}h${w}v${at(cell * 1.05)}h-${w}z`;
        }),
      ),
    )
    .join("");
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (bytes: number[]) =>
  (bytes.reduce((c, b) => (CRC[(c ^ b) & 255] as number) ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>>
  0;
const u32 = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const chunk = (type: string, data: number[]) => {
  const body = [...type].map((c) => c.charCodeAt(0)).concat(data);
  return [...u32(data.length), ...body, ...u32(crc32(body))];
};

/** Bytes in zlib's wrapping, as deflate's stored blocks (no compression, nothing to get wrong). */
function zlibStored(raw: number[]): number[] {
  const out = [0x78, 0x01];
  for (let at = 0; at < raw.length || at === 0; at += 65535) {
    const block = raw.slice(at, at + 65535);
    const last = at + 65535 >= raw.length ? 1 : 0;
    out.push(
      last,
      block.length & 255,
      block.length >>> 8,
      ~block.length & 255,
      (~block.length >>> 8) & 255,
    );
    for (const b of block) out.push(b);
  }
  let a = 1;
  let b = 0;
  for (const byte of raw) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  return out.concat(u32(((b << 16) | a) >>> 0));
}

const rgb = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));

/** A PNG of two colours (palette entry 0 the ground, 1 the letters), 1 bit a pixel. */
export function png(size: number, pixels: Uint8Array, ground: string, ink: string): Uint8Array {
  const raw: number[] = [];
  const stride = Math.ceil(size / 8);
  for (let y = 0; y < size; y++) {
    raw.push(0);
    for (let x = 0; x < stride; x++) {
      let byte = 0;
      for (let bit = 0; bit < 8; bit++)
        if (x * 8 + bit < size && pixels[y * size + x * 8 + bit]) byte |= 128 >> bit;
      raw.push(byte);
    }
  }
  return Uint8Array.from([
    137,
    80,
    78,
    71,
    13,
    10,
    26,
    10,
    ...chunk("IHDR", [...u32(size), ...u32(size), 1, 3, 0, 0, 0]),
    ...chunk("PLTE", [...rgb(ground), ...rgb(ink)]),
    ...chunk("IDAT", zlibStored(raw)),
    ...chunk("IEND", []),
  ]);
}

// Browsers and Node both have it; the package's settings know neither's names.
declare const btoa: (text: string) => string;

const base64 = (bytes: Uint8Array) => {
  let text = "";
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text);
};

// The last module made: a change that keeps the colours and initials draws nothing again.
let last: { key: string; text: string } | undefined;

/** The generated module: each icon as base64, and the answer its route gives. */
export function iconsModule(ground: string, ink: string, initials: string): string {
  const key = `${ground} ${ink} ${initials}`;
  if (last?.key === key) return last.text;
  const letters = drawable(initials);
  const icons = Object.fromEntries(
    Object.entries(ICON_SIZES).map(([path, size]) => [
      path,
      base64(png(size, tilePixels(size, letters), ground, ink)),
    ]),
  );
  const text = `${HEADER}// The app's tile as PNG for a home screen (notifications.md §4), answered by its routes.
const ICONS: Record<string, string> = ${JSON.stringify(icons, null, 2)};

/** The icon at this path, kept a week by the browser. */
export const iconResponse = (path: string) =>
  new Response(Uint8Array.from(atob(ICONS[path] ?? ""), (c) => c.charCodeAt(0)), {
    headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=604800" },
  });
`;
  last = { key, text };
  return text;
}

/** The route answering one icon's path. */
export const iconRoute = (
  path: string,
): string => `${HEADER}import { createFileRoute } from "@tanstack/react-router";
import { iconResponse } from "#/generated/icons.png";

export const Route = createFileRoute("${path}")({
  server: { handlers: { GET: () => iconResponse("${path}") } },
});
`;
