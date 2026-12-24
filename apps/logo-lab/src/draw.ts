// Layers of paths, their colours on a light and a dark ground, and the SVG they make.
import { assets } from "./assets.gen.ts";
import { type Box, box, join, move, type Path, parse, write } from "./geometry.ts";

export type Role = "ink" | "main" | "accent" | "on";
export type Paint = Role | { from: string; mid?: string; to: string; y0: number; y1: number };
export interface Layer {
  path: Path;
  fill: Paint;
  /** The outline drawn this much wider, with round corners. */
  grow?: number;
  /** Shapes taken out of the layer, each with a gap around it. */
  cut?: { path: Path; gap?: number }[];
  /** Only what lies inside this shape is drawn. */
  clip?: Path;
}
export type Mode = "light" | "dark";
export type Palette = readonly [string, string, string];

const rgb = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
const hex = (c: number[]) =>
  `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
export const blend = (a: string, b: string, t: number) =>
  hex(rgb(a).map((v, i) => v + ((rgb(b)[i] as number) - v) * t));
function luminance(c: string) {
  const [r, g, b] = rgb(c).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}
export const GROUND: Record<Mode, string> = { light: "#ffffff", dark: "#101b2a" };

/** A role's colour, moved towards black or white until it stands out from the ground. */
export function colour(role: Role, palette: Palette, mode: Mode): string {
  const ground = GROUND[mode];
  const reach = (c: string, least: number) => {
    let out = c;
    for (let i = 0; i < 20 && contrast(out, ground) < least; i++)
      out = blend(out, mode === "light" ? "#000000" : "#ffffff", 0.08);
    return out;
  };
  if (role === "ink") return mode === "light" ? palette[0] : "#f5f2ec";
  // A brand in black turns white on a dark ground; a colour is lightened.
  const [least, most] = [Math.min(...rgb(palette[1])), Math.max(...rgb(palette[1]))];
  const main = mode === "dark" && most < 60 && most - least < 20 ? "#f5f2ec" : reach(palette[1], 3);
  if (role === "main") return main;
  if (role === "accent") return reach(palette[2], 1.5);
  return contrast("#ffffff", main) >= 2.9 ? "#ffffff" : palette[0];
}

// --- lettering ---------------------------------------------------------------------------------

export interface Font {
  glyphs: Record<string, [number, string]>;
  kern: Record<string, number>;
  space: number;
}
const fonts: Record<string, Font> = assets.fonts;
const once = new Map<string, Path>();
function outlineOf(key: string, d: string): Path {
  const path = once.get(key) ?? parse(d);
  once.set(key, path);
  return path;
}
export const symbol = (id: string): Path => outlineOf(id, assets.symbols[id] as string);

export interface Glyph {
  ch: string;
  path: Path;
  box: Box;
  x: number;
  advance: number;
}
/** The text's letters on a baseline at 0, a thousand units to the em; undefined when the face lacks one. */
export function letters(font: string, text: string, tracking = 0): Glyph[] | undefined {
  const f = fonts[font] as Font;
  const out: Glyph[] = [];
  let x = 0;
  let before = "";
  for (const ch of text) {
    if (ch === " ") {
      x += f.space + tracking;
      before = "";
      continue;
    }
    const g = f.glyphs[ch];
    if (!g) return undefined;
    x += f.kern[before + ch] ?? 0;
    const path = move(outlineOf(`${font} ${ch}`, g[1]), x, 0);
    out.push({ ch, path, box: box(path), x, advance: g[0] });
    x += g[0] + tracking;
    before = ch;
  }
  return out;
}
export const outline = (glyphs: Glyph[]): Path => glyphs.flatMap((g) => g.path);
export const heightOf = (font: string, ch: string) => -(letters(font, ch)?.[0]?.box.y0 ?? -700);

// --- the file ----------------------------------------------------------------------------------

export function bounds(layers: Layer[]): Box {
  return join(
    layers.map((l) => {
      const b = box(l.path);
      const c = l.clip ? box(l.clip) : b;
      const g = l.grow ?? 0;
      return {
        x0: Math.max(b.x0, c.x0) - g,
        y0: Math.max(b.y0, c.y0) - g,
        x1: Math.min(b.x1, c.x1) + g,
        y1: Math.min(b.y1, c.y1) + g,
      };
    }),
  );
}

const plain = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export interface Frame {
  title: string;
  palette: Palette;
  mode: Mode;
  /** Makes the ids of one file differ from another's on the same page. */
  id: string;
  /** Square for a mark; else as wide as it is. */
  square?: boolean;
  pad?: number;
}
export function svg(layers: Layer[], { title, palette, mode, id, square, pad = 0 }: Frame): string {
  const b = bounds(layers);
  let [w, h] = [b.x1 - b.x0 + 2 * pad, b.y1 - b.y0 + 2 * pad];
  let [x, y] = [b.x0 - pad, b.y0 - pad];
  if (square) {
    const side = Math.max(w, h);
    x -= (side - w) / 2;
    y -= (side - h) / 2;
    w = h = side;
  }
  const defs: string[] = [];
  const body = layers.map((l, i) => {
    let fill: string;
    if (typeof l.fill === "string") fill = colour(l.fill, palette, mode);
    else {
      const { from, mid, to, y0, y1 } = l.fill;
      const stops = [from, ...(mid ? [mid] : []), to];
      defs.push(
        `<linearGradient id="${id}g${i}" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${Math.round(y0)}" y2="${Math.round(y1)}">${stops
          .map((s, n) => `<stop offset="${n / (stops.length - 1)}" stop-color="${s}"/>`)
          .join("")}</linearGradient>`,
      );
      fill = `url(#${id}g${i})`;
    }
    const extra: string[] = [];
    if (l.grow) extra.push(`stroke="${fill}" stroke-width="${l.grow * 2}" stroke-linejoin="round"`);
    if (l.clip) {
      defs.push(
        `<clipPath id="${id}c${i}"><path clip-rule="evenodd" d="${write(l.clip)}"/></clipPath>`,
      );
      extra.push(`clip-path="url(#${id}c${i})"`);
    }
    if (l.cut?.length) {
      const holes = l.cut.map(
        (c) =>
          `<path d="${write(c.path)}"${c.gap ? ` stroke="#000" stroke-width="${c.gap * 2}" stroke-linejoin="round"` : ""}/>`,
      );
      const [mx, my, mw, mh] = [x, y, w, h].map(Math.round);
      defs.push(
        `<mask id="${id}m${i}" maskUnits="userSpaceOnUse" x="${mx}" y="${my}" width="${mw}" height="${mh}"><path fill="#fff" d="M${mx} ${my}h${mw}v${mh}h-${mw}z"/>${holes.join("")}</mask>`,
      );
      extra.push(`mask="url(#${id}m${i})"`);
    }
    return `<path fill="${fill}"${extra.length ? ` ${extra.join(" ")}` : ""} d="${write(l.path)}"/>`;
  });
  const v = [x, y, w, h].map((n) => Math.round(n)).join(" ");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${v}" role="img" aria-label="${plain(title)}"><title>${plain(title)}</title>${defs.length ? `<defs>${defs.join("")}</defs>` : ""}${body.join("")}</svg>\n`;
}
