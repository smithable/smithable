// The ways a logo is made. Each takes a brief and gives layers, or nothing when it does not suit
// the name. A recipe's `fit` says how good this one is, 0 to 1; the caller ranks by it.

import {
  blend,
  bounds,
  type Glyph,
  heightOf,
  type Layer,
  letters,
  outline,
  type Paint,
  type Palette,
  symbol,
} from "./draw.ts";
import {
  type Box,
  box,
  type Cmd,
  dice,
  ellipse,
  map,
  move,
  type Path,
  type Point,
  rect,
  silhouette,
  skyline,
  subpaths,
  sweep,
  turn,
} from "./geometry.ts";
import { FONTS, type Subject, type Tone, type Treatment } from "./subjects.ts";

export interface Brief {
  name: string;
  initials: string;
  subject?: Subject;
  symbol?: string;
  tone: Tone;
  font: string;
  palette: Palette;
  random: () => number;
}
export interface Draft {
  layers: Layer[];
  fit: number;
  note: string;
}
export type Recipe = (b: Brief) => Draft | undefined;

const pick = <T>(b: Brief, list: readonly T[]): T =>
  list[Math.floor(b.random() * list.length)] as T;
const between = (b: Brief, from: number, to: number) => from + (to - from) * b.random();
const words = (name: string) => name.trim().split(/\s+/);
const LETTERING_ONLY = new Set(["script"]);

/** A path in a box, as large as it fits, centred. */
function fit(path: Path, to: Box): Path {
  const b = box(path);
  const k = Math.min((to.x1 - to.x0) / (b.x1 - b.x0), (to.y1 - to.y0) / (b.y1 - b.y0));
  return move(
    path,
    (to.x0 + to.x1) / 2 - ((b.x0 + b.x1) / 2) * k,
    (to.y0 + to.y1) / 2 - ((b.y0 + b.y1) / 2) * k,
    k,
  );
}
const around = (cx: number, cy: number, w: number, h = w): Box => ({
  x0: cx - w / 2,
  x1: cx + w / 2,
  y0: cy - h / 2,
  y1: cy + h / 2,
});
const shift = (layers: Layer[], dx: number, dy: number, k = 1): Layer[] =>
  layers.map((l) => ({
    ...l,
    path: move(l.path, dx, dy, k),
    ...(l.grow ? { grow: l.grow * k } : {}),
    ...(l.clip ? { clip: move(l.clip, dx, dy, k) } : {}),
    ...(l.cut
      ? { cut: l.cut.map((c) => ({ path: move(c.path, dx, dy, k), gap: (c.gap ?? 0) * k })) }
      : {}),
    ...(typeof l.fill === "object"
      ? { fill: { ...l.fill, y0: l.fill.y0 * k + dy, y1: l.fill.y1 * k + dy } }
      : {}),
  }));

/** Symbols whose holes are an animal's face or the like: a second colour under them reads well. */
const TWO_TONE = new Set([
  "fox",
  "owl",
  "bear",
  "cat",
  "dog",
  "cow",
  "rabbit",
  "lighthouse",
  "basketball",
  "tennis-ball",
  "cookie",
  "orange",
  "vinyl-record",
  "pizza",
  "popsicle",
  "ice-cream",
  "hamburger",
  "storefront",
  "soccer-ball",
]);
const drawn = (id: string, path: Path, fill: Paint = "main"): Layer[] => [
  ...(TWO_TONE.has(id) && fill === "main"
    ? [{ path: silhouette(path), fill: "accent" as const }]
    : []),
  { path, fill },
];

// --- the name as a block ------------------------------------------------------------------------

/**
 * The name on one line, or a longer one of several words on two set to one width: the first words
 * large, the last small and spaced, as most trade names are signed.
 */
function nameBlock(
  b: Brief,
  opts: { oneLine?: boolean; centred?: boolean; fill?: Paint; second?: Paint } = {},
): Layer[] | undefined {
  const { fill = "ink", second = "main" } = opts;
  const all = words(b.name);
  if (
    opts.oneLine ||
    all.length < 2 ||
    b.name.length < 9 ||
    b.tone === "script" ||
    /[&+]/.test(b.name)
  ) {
    const g = letters(b.font, b.name, b.tone === "script" ? 0 : -8);
    return g && [{ path: outline(g), fill }];
  }
  const last = all.at(-1) as string;
  const top = letters(b.font, all.slice(0, -1).join(" "), -8);
  if (!top) return undefined;
  const t = box(outline(top));
  const width = t.x1 - t.x0;
  // Small capitals beneath, spaced out to the first line's width, but never wider than reads.
  const size = Math.min(0.42, (0.9 * width) / Math.max(1, last.length * 760));
  const plain = letters(b.font, last.toUpperCase());
  if (!plain || plain.length < 2) return undefined;
  const p = box(outline(plain));
  const room = (width / size - (p.x1 - p.x0)) / (plain.length - 1);
  const spaced = letters(b.font, last.toUpperCase(), Math.min(room, 420)) as Glyph[];
  const s = box(outline(spaced));
  const deep = Math.max(0, t.y1);
  const y = deep + 110 - s.y0 * size;
  const x =
    room > 420 && opts.centred
      ? (t.x0 + t.x1) / 2 - ((s.x0 + s.x1) / 2) * size
      : t.x0 - s.x0 * size;
  return [
    { path: outline(top), fill },
    { path: move(outline(spaced), x, y, size), fill: second },
  ];
}

// --- a symbol in the lettering ------------------------------------------------------------------

/** Symbols that read as a letter, and how surely. */
const READS: Record<string, Record<string, number>> = {
  sun: { o: 0.8 },
  flower: { o: 0.85 },
  "soccer-ball": { o: 1 },
  basketball: { o: 1 },
  "tennis-ball": { o: 1 },
  "vinyl-record": { o: 1 },
  cookie: { o: 0.95 },
  compass: { o: 1 },
  clock: { o: 1 },
  lifebuoy: { o: 1 },
  gear: { o: 0.95 },
  "globe-hemisphere-west": { o: 0.95 },
  globe: { o: 0.95 },
  "coffee-bean": { o: 0.9 },
  orange: { o: 0.95 },
  egg: { o: 0.8 },
  owl: { o: 0.85 },
  fox: { o: 0.8, v: 0.75 },
  bear: { o: 0.9 },
  cat: { o: 0.85 },
  dog: { o: 0.7 },
  eye: { o: 0.7 },
  snowflake: { o: 1 },
  "check-circle": { o: 0.95 },
  target: { o: 0.95 },
  "chat-circle": { o: 0.85, q: 0.95 },
  drop: { o: 0.7 },
  spiral: { o: 0.9 },
  yarn: { o: 0.95 },
  tent: { A: 0.8 },
  mountains: { A: 0.6, M: 0.8 },
  "tree-evergreen": { A: 0.85, i: 0.6, l: 0.6 },
  sailboat: { A: 0.75 },
  house: { A: 0.55 },
  lighthouse: { I: 0.6, i: 0.6, l: 0.6 },
  barberpole: { I: 1, i: 0.9, l: 0.9 },
  popsicle: { I: 0.8, i: 0.8, l: 0.8 },
  "tree-palm": { T: 0.75, Y: 0.8 },
  martini: { Y: 0.95 },
  wine: { Y: 0.85 },
  "flower-tulip": { Y: 0.85 },
  plant: { Y: 0.8, y: 0.6 },
  cactus: { Y: 0.7 },
  pizza: { V: 0.85 },
  "ice-cream": { V: 0.7 },
  heart: { V: 0.6, o: 0.65 },
  crown: { W: 0.8, M: 0.7 },
  swan: { S: 0.7, s: 0.7 },
  lightning: { S: 0.8, s: 0.7, z: 0.8, Z: 0.85 },
  moon: { C: 0.85, c: 0.8 },
  scissors: { X: 0.75, x: 0.75 },
  barbell: { H: 0.8 },
  lamp: { T: 0.8 },
  magnet: { U: 0.6 },
  tooth: { M: 0.6 },
  balloon: { o: 0.7 },
  camera: { o: 0.6 },
  bone: { I: 0.5 },
};
const reading = (id: string, ch: string) => {
  const r = READS[id] ?? {};
  // A capital reads as its small letter does only for the round and the pointed ones.
  return (
    r[ch] ??
    (/[OVSCXZQ]/.test(ch) ? r[ch.toLowerCase()] : undefined) ??
    (/[vscxzo]/.test(ch) ? r[ch.toUpperCase()] : undefined) ??
    0
  );
};

/** One letter of the name is the symbol. */
export const swap: Recipe = (b) => {
  if (!b.symbol || LETTERING_ONLY.has(b.tone) || b.name.length < 4) return;
  const g = letters(b.font, b.name, 0);
  if (!g) return;
  const best = g
    .map((l, i) => ({
      i,
      v: reading(b.symbol as string, l.ch) - (i === 0 ? 0.2 : 0) + b.random() * 0.04,
    }))
    .sort((x, y) => y.v - x.v)[0];
  if (!best || best.v < 0.5) return;
  const at = g[best.i] as Glyph;
  const tall = /[iIlAMTYVWHZUX]/.test(at.ch);
  const cap = heightOf(b.font, "H");
  const top = at.ch === "i" || at.ch === "l" ? -cap * 1.06 : at.box.y0;
  const over = tall ? 0 : (at.box.y1 - at.box.y0) * 0.05;
  const target = { y0: top - over, y1: Math.max(at.box.y1, 0) + over };
  const s = symbol(b.symbol);
  const sb = box(s);
  const k = (target.y1 - target.y0) / (sb.y1 - sb.y0);
  const w = (sb.x1 - sb.x0) * k;
  const side = 0.06 * cap;
  const placed = move(s, at.x + side - sb.x0 * k, target.y0 - sb.y0 * k, k);
  // The neighbours keep the distance they had to the letter's own sides.
  const after = at.x + side * 2 + w - (at.x + at.advance);
  const rest = g.flatMap((l, i) =>
    i === best.i ? [] : i > best.i ? move(l.path, after, 0) : l.path,
  );
  const wide = w / (at.box.x1 - at.box.x0);
  return {
    layers: [{ path: rest, fill: "ink" }, ...drawn(b.symbol, placed)],
    fit: Math.min(1, best.v) * (wide > (/[iIl]/.test(at.ch) ? 4 : 1.9) ? 0.8 : 1),
    note: `${b.symbol} for the letter ${at.ch}`,
  };
};

const DOTS = new Set([
  "leafplain",
  "drop",
  "flameplain",
  "heart",
  "star",
  "star-four",
  "sun",
  "flower",
  "moon",
  "lightning",
  "crown",
  "sparkle",
  "snowflake",
  "bird",
  "egg",
  "paw-print",
  "music-note",
]);
/** The dot of an i or a j is the symbol. */
export const dot: Recipe = (b) => {
  if (!b.symbol || !DOTS.has(b.symbol) || !/[ij]/.test(b.name)) return;
  const g = letters(b.font, b.name, 0);
  const at = g?.find((l) => /[ij]/.test(l.ch));
  if (!g || !at) return;
  const parts = subpaths(at.path).sort((p, q) => box(p).y1 - box(q).y1);
  const spot = parts[0] && box(parts[0]);
  if (parts.length < 2 || !spot || spot.y1 > -heightOf(b.font, "x") * 0.9) return;
  const size = Math.max(spot.x1 - spot.x0, spot.y1 - spot.y0) * 2;
  const cy = spot.y1 - size * 0.42;
  const cx = (spot.x0 + spot.x1) / 2;
  const placed = fit(symbol(b.symbol), around(cx, cy, size));
  const near = g.some(
    (l) =>
      l !== at && l.box.x1 > cx - size / 2 && l.box.x0 < cx + size / 2 && l.box.y0 < cy + size / 2,
  );
  return {
    layers: [
      {
        path: [...g.filter((l) => l !== at).flatMap((l) => l.path), ...parts.slice(1).flat()],
        fill: "ink",
      },
      { path: placed, fill: "main" },
    ],
    fit: near ? 0.35 : 0.86,
    note: `${b.symbol} for the dot of the ${at.ch}`,
  };
};

const PERCHERS = new Set([
  "catsit",
  "hen",
  "owl",
  "bird",
  "plant",
  "swan",
  "sailboat",
  "house",
  "tree-evergreen",
  "lighthouse",
  "crown",
  "tent",
  "bicycle",
  "potted-plant",
  "flower-tulip",
  "whale",
  "person-simple-tai-chi",
  "person-simple-run",
  "tree-palm",
  "coffee",
  "cake",
  "dog",
  "car-profile",
  "truck",
  "tree",
]);
/** The symbol stands on the letters. */
export const perch: Recipe = (b) => {
  if (!b.symbol || !PERCHERS.has(b.symbol)) return;
  const g = letters(b.font, b.name, -4);
  if (!g) return;
  const path = outline(g);
  const all = box(path);
  const s = symbol(b.symbol);
  const sb = box(s);
  const cap = heightOf(b.font, "H");
  const k = (cap * 0.72) / (sb.y1 - sb.y0);
  const w = (sb.x1 - sb.x0) * k;
  const step = 12;
  const line = skyline(path, all.x0, all.x1, step);
  let best: { x: number; y: number; v: number } | undefined;
  for (let i = 0; i + w / step < line.length; i++) {
    const under = line.slice(i, i + Math.ceil(w / step));
    const foot = under.slice(Math.floor(under.length * 0.2), Math.ceil(under.length * 0.8));
    const held = foot.filter((y): y is number => y !== undefined);
    if (held.length < foot.length * 0.55) continue;
    const y = Math.min(...held);
    // Clear of a taller letter on either side.
    const sides = line.slice(Math.max(0, i - 3), i + under.length + 3);
    if (sides.some((u) => u !== undefined && u < y - 12)) continue;
    const flat = held.filter((u) => u - y < 25).length / foot.length;
    const where = (i * step + w / 2) / (all.x1 - all.x0);
    const v = flat + (y > -cap * 0.9 ? 0.25 : 0) - Math.abs(where - 0.72) * 0.5;
    if (!best || v > best.v) best = { x: all.x0 + i * step, y, v };
  }
  if (!best) return;
  const placed = move(s, best.x - sb.x0 * k, best.y + 8 - sb.y1 * k, k);
  return {
    layers: [{ path, fill: "ink" }, ...drawn(b.symbol, placed)],
    fit: Math.min(0.95, 0.35 + best.v * 0.45),
    note: `${b.symbol} on the letters`,
  };
};

// --- treatments of the letters ------------------------------------------------------------------

/** One tongue of flame, its foot on (x, y), bent to one side at the tip. */
function tongue(x: number, y: number, w: number, h: number, lean: number): Path {
  const tip: Point = [x + lean * w, y - h];
  const side = lean < 0 ? -1 : 1;
  // Drawn for a tip that bends right, and mirrored: a full belly, a waist, a hooked tip.
  const at = (u: number, v: number): Point => [x + side * u * w, y - v * h];
  const top: Point = [tip[0], tip[1]];
  return [
    ["M", ...at(-0.5, 0)],
    ["C", ...at(-0.62, 0.34), ...at(-0.02, 0.52), ...at(-0.12, 0.8)],
    ["C", ...at(0.02, 0.76), ...at(Math.abs(lean) * 0.8, 0.84), ...top],
    ["C", ...at(Math.abs(lean) * 1.1 + 0.04, 0.66), ...at(0.62, 0.42), ...at(0.5, 0)],
    [
      "C",
      ...(at(0.44, 0).slice(0, 1) as [number]),
      y + w * 0.42,
      ...(at(-0.44, 0).slice(0, 1) as [number]),
      y + w * 0.42,
      ...at(-0.5, 0),
    ],
    ["Z"],
  ];
}
/** The letters burn: tongues rise behind their tops, and the letters stay dark and whole. */
export const aflame: Recipe = (b) => {
  const g = letters(b.font, b.name, 14);
  if (!g) return;
  const path = outline(g);
  const all = box(path);
  const cap = heightOf(b.font, "H");
  const step = 10;
  const line = skyline(path, all.x0, all.x1, step);
  const outer: Cmd[] = [];
  const inner: Cmd[] = [];
  const wind = b.random() < 0.5 ? -1 : 1;
  // Each letter's top burns by itself, tallest in the middle of it.
  for (const l of g) {
    const [from, to] = [
      Math.floor((l.box.x0 - all.x0) / step),
      Math.ceil((l.box.x1 - all.x0) / step),
    ];
    const wide = (to - from) * step;
    const n = Math.max(1, Math.round(wide / between(b, 120, 190)));
    const w = (wide / n) * 1.12;
    for (let i = 0; i < n; i++) {
      const mid = l.box.x0 + (wide * (i + 0.5)) / n;
      const x = Math.min(l.box.x1 - w / 2, Math.max(l.box.x0 + w / 2, mid));
      const near = line
        .slice(
          Math.max(0, Math.round((x - w * 0.3 - all.x0) / step)),
          Math.round((x + w * 0.3 - all.x0) / step),
        )
        .filter((v): v is number => v !== undefined);
      if (!near.length) continue;
      const y = Math.max(...near);
      if (y > -cap * 0.35) continue;
      const crown = 1 - Math.abs((i + 0.5) / n - 0.5);
      const h = cap * between(b, 0.4, 1) * (n === 1 ? 0.9 : 0.5 + crown * 0.6);
      const lean = wind * between(b, 0.12, 0.42);
      outer.push(...tongue(x, y + 14, w, h, lean));
      if (i % 2 === 0) inner.push(...tongue(x, y + 10, w * 0.46, h * 0.55, lean));
    }
  }
  const top = box(outer.length ? outer : path).y0;
  const heat = {
    from: "#ffcf33",
    mid: "#ff9a1f",
    to: "#f4511e",
    y0: top + cap * 0.2,
    y1: -cap * 0.4,
  };
  const sparks = Array.from({ length: 5 }, () => {
    const r = between(b, 9, 20);
    const sx = between(b, all.x0 + 60, all.x1 - 60);
    return move(turn(symbol("flameplain"), 0), sx, top + between(b, 0, cap * 0.35), r / 90);
  }).flat();
  return {
    layers: [
      { path: outer, fill: heat },
      {
        path: inner,
        fill: { from: "#fff1a8", to: "#ffb11f", y0: top + cap * 0.3, y1: -cap * 0.8 },
      },
      { path, fill: { from: "#d3221c", to: "#7a0c14", y0: all.y0, y1: all.y1 } },
      { path: sparks, fill: { from: "#ffb81f", to: "#f4511e", y0: top, y1: -cap } },
    ],
    fit: 0.93,
    note: "letters aflame",
  };
};

/** Faces with room in the stroke for something to run down. */
const STOUT = new Set([
  "titan-one",
  "luckiest-guy",
  "bowlby-one",
  "bungee",
  "lilita-one",
  "archivo-black",
  "unbounded",
  "fredoka",
  "baloo-2",
  "rubik",
  "alfa-slab-one",
]);
/** Something poured over the letters' tops: icing, paint or snow. */
function pour(
  b: Brief,
  path: Path,
  depth: () => number,
  spread: [number, number],
  lift: number,
): Path {
  const all = box(path);
  const step = 6;
  const line = skyline(path, all.x0 - step, all.x1 + step, step);
  const out: Cmd[] = [];
  let run: Point[] = [];
  const flush = () => {
    const [first, last] = [run[0], run.at(-1)];
    if (first && last && run.length > 8) {
      const width = last[0] - first[0];
      const lobes = Math.max(1, Math.round(width / between(b, ...spread)));
      const w = width / lobes;
      const under: Cmd[] = [];
      const yAt = (px: number) =>
        (
          run[Math.min(run.length - 1, Math.max(0, Math.round((px - first[0]) / step)))] as Point
        )[1];
      for (let i = lobes - 1; i >= 0; i--) {
        const [r, l] = [first[0] + (i + 1) * w, first[0] + i * w];
        const c = (l + r) / 2;
        const low = yAt(c) + depth();
        const neck = (yAt(l) + 34) as number;
        under.push(
          ["C", r, low - w * 0.1, r - w * 0.08, low + w * 0.28, c, low + w * 0.28],
          [
            "C",
            l + w * 0.08,
            low + w * 0.28,
            l + w * 0.1,
            low - w * 0.1,
            l + (i ? w * 0.1 : 0),
            neck,
          ],
        );
        if (i) under.push(["C", l + w * 0.04, neck - 14, l - w * 0.04, neck - 14, l, neck]);
      }
      out.push(["M", first[0], first[1] + 34]);
      out.push([
        "C",
        first[0] - lift * 0.7,
        first[1],
        first[0],
        first[1] - lift,
        first[0] + lift,
        first[1] - lift,
      ]);
      for (const [px, py] of run)
        if (px > first[0] + lift && px < last[0] - lift) out.push(["L", px, py - lift]);
      out.push(
        ["L", last[0] - lift, last[1] - lift],
        ["C", last[0], last[1] - lift, last[0] + lift * 0.7, last[1], last[0], last[1] + 34],
      );
      out.push(...under, ["Z"]);
    }
    run = [];
  };
  line.forEach((y, i) => {
    const x = all.x0 - step + (i + 0.5) * step;
    const before = run.at(-1);
    if (y === undefined || (before && Math.abs(before[1] - y) > 40)) flush();
    if (y !== undefined) run.push([x, y]);
  });
  flush();
  return out;
}
export const drip: Recipe = (b) => {
  if (!STOUT.has(b.font)) return;
  const g = letters(b.font, b.name, 10);
  if (!g) return;
  const path = outline(g);
  const cap = heightOf(b.font, "H");
  const over = pour(
    b,
    path,
    () => cap * (b.random() < 0.35 ? between(b, 0.28, 0.42) : between(b, 0.1, 0.18)),
    [84, 120],
    22,
  );
  return {
    layers: [
      { path, fill: "main" },
      { path: over, fill: "accent" },
    ],
    fit: 0.84,
    note: "poured over the letters",
  };
};
export const frost: Recipe = (b) => {
  const g = letters(b.font, b.name, 14);
  if (!g) return;
  const path = outline(g);
  const cap = heightOf(b.font, "H");
  const over = pour(b, path, () => cap * between(b, 0.04, 0.14), [55, 80], 34);
  const all = box(path);
  return {
    layers: [
      { path, fill: { from: "#2b9fe0", to: "#0f3f78", y0: all.y0, y1: all.y1 } },
      { path: over, fill: { from: "#d9f1ff", to: "#bfe3f8", y0: all.y0, y1: all.y0 + 200 } },
    ],
    fit: 0.86,
    note: "snow on the letters",
  };
};

const waveEdge = (
  x0: number,
  x1: number,
  y: number,
  rise: number,
  length: number,
  phase: number,
): Cmd[] => {
  const out: Cmd[] = [];
  let x = x0 - length * phase;
  out.push(["M", x, y]);
  while (x < x1) {
    out.push(["C", x + length * 0.36, y - rise, x + length * 0.64, y + rise, x + length, y]);
    x += length;
  }
  return out;
};
/** Water stands in the letters. */
export const waterline: Recipe = (b) => {
  if (b.tone === "elegant") return;
  const g = letters(b.font, b.name, 6);
  if (!g) return;
  const path = outline(g);
  const all = box(path);
  const cap = heightOf(b.font, "H");
  const [length, rise, phase] = [
    cap * between(b, 1.1, 1.5),
    cap * between(b, 0.2, 0.3),
    b.random(),
  ];
  const sea = (y: number): Path => {
    const edge = waveEdge(all.x0 - 20, all.x1 + 20, y, rise, length, phase);
    const end = edge.at(-1) as Cmd;
    return [
      ...edge,
      ["L", end.at(-2) as number, all.y1 + 40],
      ["L", edge[0]?.[1] as number, all.y1 + 40],
      ["Z"],
    ];
  };
  const y = -heightOf(b.font, "x") * 0.52;
  // The surface is the water's own colour, lighter: a second hue there is no water.
  const light = blend(b.palette[1], "#5fe0f0", 0.55);
  return {
    layers: [
      { path, fill: "ink", cut: [{ path: sea(y - 24) }] },
      { path, fill: { from: light, to: light, y0: 0, y1: 1 }, clip: sea(y) },
      { path, fill: "main", clip: sea(y + cap * 0.2) },
    ],
    fit: 0.88,
    note: "water in the letters",
  };
};

/** Leaning letters with the wind behind them. */
export const speed: Recipe = (b) => {
  if (!["bold", "clean", "tech", "loud"].includes(b.tone)) return;
  const g = letters(b.font, b.name, 4);
  if (!g) return;
  const lean = (p: Path) => map(p, (x, y) => [x - y * 0.21, y]);
  const path = lean(outline(g));
  const all = box(outline(g));
  const cap = heightOf(b.font, "H");
  const bar = cap * 0.13;
  const lines = [
    [0.88, 0.62],
    [0.58, 0.98],
    [0.28, 0.45],
  ].map(([v = 0, reach = 0]) => {
    const y = -cap * v;
    const long = cap * reach * between(b, 0.85, 1.15);
    return lean(rect({ x0: all.x0 - 60 - long, x1: all.x0 - 60, y0: y, y1: y + bar }, bar / 2));
  });
  return {
    layers: [
      { path, fill: "ink" },
      { path: lines[1] as Path, fill: "main" },
      { path: [...(lines[0] as Path), ...(lines[2] as Path)], fill: "accent" },
    ],
    fit: 0.82,
    note: "speed lines",
  };
};

const STANDS = new Set(["tent", "mountains", "tree-palm", "tree-evergreen", "sailboat"]);
/** The name under a low sun, with the symbol before it. */
export const sunset: Recipe = (b) => {
  const g = letters(b.font, b.name, 0);
  if (!g) return;
  const path = outline(g);
  const all = box(path);
  const cap = heightOf(b.font, "H");
  const w = all.x1 - all.x0;
  const r = Math.min(w * 0.36, cap * 1.35);
  const [cx, cy] = [(all.x0 + all.x1) / 2, all.y0 - r * 0.42];
  const bars = [0, 1, 2, 3].map((i) => {
    const y = cy + r * (0.02 + i * 0.2);
    return rect({ x0: cx - r * 1.1, x1: cx + r * 1.1, y0: y, y1: y + r * (0.035 + i * 0.018) });
  });
  const s =
    b.symbol && STANDS.has(b.symbol)
      ? fit(symbol(b.symbol), around(cx, all.y0 - r * 0.5, r * 1.05))
      : undefined;
  const sb = s && box(s);
  const stand = s && sb ? move(s, 0, all.y0 - 26 - sb.y1) : undefined;
  return {
    layers: [
      {
        path: ellipse(cx, cy, r),
        fill: { from: "#ffc53a", to: "#ee4b3a", y0: cy - r, y1: cy + r * 0.8 },
        cut: [
          ...bars.map((p) => ({ path: p })),
          { path, gap: 30 },
          ...(stand ? [{ path: stand, gap: 14 }] : []),
        ],
      },
      ...(stand ? [{ path: stand, fill: "ink" as const }] : []),
      { path, fill: "ink" },
    ],
    fit: 0.86,
    note: "a low sun behind the name",
  };
};

/** Block letters on a bent line, with a side and an edge: the sign over a shop. */
export const arch: Recipe = (b) => {
  if (!["loud", "bold", "craft"].includes(b.tone) || b.name.length > 18 || b.name.length < 4)
    return;
  const text = /bungee|luckiest|anton|bowlby|alfa/.test(b.font) ? b.name.toUpperCase() : b.name;
  const g = letters(b.font, text, 10);
  if (!g) return;
  const flat = outline(g);
  const all = box(flat);
  const [cx, half] = [(all.x0 + all.x1) / 2, (all.x1 - all.x0) / 2];
  const kind = pick(b, ["arch", "rise", "bulge"] as const);
  const bend = (x: number, y: number): Point => {
    const t = (x - cx) / half;
    if (kind === "arch") return [x, y * (1 + 0.42 * (1 - t * t)) + t * t * 40];
    if (kind === "bulge") return [x, (y + 350) * (1 + 0.3 * (1 - t * t)) - 350];
    return [x, y * (1 + 0.28 * (t + 1) * 0.5) - (x - all.x0) * 0.09];
  };
  const face = map(dice(flat, 90), bend);
  const [dx, dy] = [kind === "rise" ? -60 : 0, 88];
  const side = sweep(face, dx, dy);
  const body = [...side, ...move(face, dx, dy)];
  return {
    layers: [
      { path: [...body, ...face], fill: "ink", grow: 24 },
      { path: body, fill: "accent" },
      { path: face, fill: "ink", grow: 9 },
      { path: face, fill: "main" },
    ],
    fit: (b.tone === "loud" ? 0.82 : 0.68) - (text.length <= 13 ? 0 : 0.2),
    note: `block letters, ${kind}`,
  };
};

// --- grounds and badges -------------------------------------------------------------------------

/** Letters along a circle; `below` runs them left to right under its middle. */
function ring(g: Glyph[], cx: number, cy: number, r: number, k: number, below = false): Path {
  const all = box(outline(g));
  const mid = (all.x0 + all.x1) / 2;
  return g.flatMap((l) => {
    const own = l.x + l.advance / 2;
    const a = (((own - mid) * k) / r) * (180 / Math.PI);
    return below
      ? turn(move(l.path, cx - own * k, cy + r, k), -a, cx, cy)
      : turn(move(l.path, cx - own * k, cy - r, k), a, cx, cy);
  });
}
/** A round badge: the symbol in the middle, the name around it. */
export const badge: Recipe = (b) => {
  if (!b.symbol || b.tone === "script" || b.name.length < 7 || b.name.length > 24) return;
  const all = words(b.name.toUpperCase());
  const upper = all.length > 1 ? all.slice(0, -1).join(" ") : (all[0] as string);
  const lower = all.length > 1 ? (all.at(-1) as string) : "";
  const [R, r] = [500, 340];
  // Capitals two thirds as high as the ring is wide.
  const size = 82 / heightOf(b.font, "H");
  const cap = heightOf(b.font, "H") * size;
  const base = (R - 38 + r) / 2 - cap / 2;
  const arc = (text: string, below: boolean, most: number) => {
    const g = letters(b.font, text, 110);
    if (!g) return;
    const w = box(outline(g)).x1 * size;
    const rr = below ? base + cap : base;
    if (w / rr > most) return;
    return { path: ring(g, 0, 0, rr, size, below), half: w / rr / 2 };
  };
  const top = arc(upper, false, lower ? 3.4 : 4.4);
  const bottom = lower ? arc(lower, true, 2.6) : undefined;
  if (!top || (lower && !bottom)) return;
  const star = symbol(pick(b, ["star-four", "star"]));
  const stars = (lower ? [Math.PI / 2 + (top.half - (bottom?.half ?? 0)) / 2] : [Math.PI]).flatMap(
    (a) =>
      (lower ? [a, -a] : [a - 0.24, a, a + 0.24]).flatMap((t) =>
        fit(
          star,
          around(Math.sin(t) * (base + cap / 2), -Math.cos(t) * (base + cap / 2), cap * 0.62),
        ),
      ),
  );
  const s = fit(symbol(b.symbol), around(0, 0, r * 1.18));
  const solid = b.random() < 0.6;
  const text = [...top.path, ...(bottom?.path ?? []), ...stars];
  return {
    layers: solid
      ? [
          { path: ellipse(0, 0, R), fill: "main", cut: [{ path: [...ellipse(0, 0, R - 22)] }] },
          { path: ellipse(0, 0, R - 38), fill: "main", cut: [{ path: ellipse(0, 0, r) }] },
          { path: text, fill: "on" },
          ...drawn(b.symbol, s),
        ]
      : [
          { path: ellipse(0, 0, R), fill: "ink", cut: [{ path: ellipse(0, 0, R - 16) }] },
          { path: ellipse(0, 0, r), fill: "main" },
          { path: text, fill: "ink" },
          { path: s, fill: "on" },
        ],
    fit: 0.74,
    note: "round badge",
  };
};

/** The name on a plate, the symbol breaking its upper edge. */
export const plate: Recipe = (b) => {
  if (!b.symbol) return;
  const g = letters(b.font, b.name, b.tone === "script" ? 0 : 10);
  if (!g) return;
  const path = outline(g);
  const t = box(path);
  const cap = heightOf(b.font, "H");
  const body = {
    x0: t.x0 - cap * 0.6,
    x1: t.x1 + cap * 0.6,
    y0: -cap * 1.72,
    y1: Math.max(cap * 0.6, t.y1 + cap * 0.28),
  };
  const round = pick(b, [cap * 0.22, 9999]);
  const cx = (t.x0 + t.x1) / 2;
  const s = fit(symbol(b.symbol), around(cx, body.y0 - cap * 0.14, cap * 0.92));
  const disc = ellipse(cx, body.y0 - cap * 0.14, cap * 0.7);
  if (t.x1 - t.x0 < cap * 2.6) return;
  return {
    layers: [
      { path: rect(body, round), fill: "main", cut: [{ path: disc }] },
      ...drawn(b.symbol, s, "ink"),
      { path, fill: "on" },
    ],
    fit: 0.74,
    note: "name on a plate",
  };
};

// --- a mark beside the name ---------------------------------------------------------------------

const SHAPES: Record<string, Path> = {
  squircle: rect({ x0: 0, y0: 0, x1: 1000, y1: 1000 }, 230),
  circle: ellipse(500, 500, 500),
  leaf: [
    ["M", 0, 420],
    ["C", 0, 160, 160, 0, 420, 0],
    ["L", 1000, 0],
    ["L", 1000, 580],
    ["C", 1000, 840, 840, 1000, 580, 1000],
    ["L", 0, 1000],
    ["Z"],
  ],
  shield: [
    ["M", 60, 70],
    ["C", 240, 90, 380, 60, 500, 0],
    ["C", 620, 60, 760, 90, 940, 70],
    ["L", 940, 480],
    ["C", 940, 760, 740, 920, 500, 1000],
    ["C", 260, 920, 60, 760, 60, 480],
    ["Z"],
  ],
};
const shapeFor = (b: Brief) =>
  SHAPES[
    b.subject && ["security", "law", "dental"].includes(b.subject.id)
      ? "shield"
      : b.subject && ["plants", "eco", "forest", "farm"].includes(b.subject.id) && b.random() < 0.6
        ? "leaf"
        : pick(b, ["squircle", "circle"])
  ] as Path;

const HEAVY = [
  ...FONTS.bold,
  "outfit",
  "poppins",
  "sora",
  "titan-one",
  "alfa-slab-one",
  "abril-fatface",
  "fraunces",
  "zilla-slab",
];
/** A heavy face for one large letter: the name's own when it is heavy enough. */
const heavy = (b: Brief) =>
  HEAVY.includes(b.font)
    ? b.font
    : ({ classic: "abril-fatface", elegant: "playfair-display", craft: "alfa-slab-one" }[
        b.tone as string
      ] ?? "outfit");
const bigLetter = (b: Brief, ch: string | undefined, size = 1000): Path | undefined => {
  if (!ch) return;
  const g = letters(heavy(b), ch);
  const b0 = g?.[0]?.box;
  // An I is a bar, no mark.
  if (!g || !b0 || (b0.x1 - b0.x0) / (b0.y1 - b0.y0) < 0.4) return;
  return fit(outline(g), around(500, 500, size));
};

/** Marks, each about a thousand units square. */
const symbolTile = (b: Brief): Draft | undefined =>
  b.symbol
    ? {
        layers: [
          { path: shapeFor(b), fill: "main" },
          { path: fit(symbol(b.symbol), around(500, 500, 640)), fill: "on" },
        ],
        fit: 0.76,
        note: `${b.symbol} on a tile`,
      }
    : undefined;
const symbolBare = (b: Brief): Draft | undefined =>
  b.symbol
    ? {
        layers: drawn(b.symbol, fit(symbol(b.symbol), around(500, 500, 1000))),
        fit: 0.78,
        note: b.symbol,
      }
    : undefined;
/** The first letter with the symbol set into its lower corner. */
const letterAndSymbol = (b: Brief): Draft | undefined => {
  const l = b.symbol && bigLetter(b, b.initials[0]);
  if (!l || !b.symbol) return;
  const lb = box(l);
  const s = fit(symbol(b.symbol), around(lb.x1 - 130, lb.y1 - 190, 470));
  return {
    layers: [
      { path: l, fill: "ink", cut: [{ path: silhouette(s), gap: 44 }] },
      ...drawn(b.symbol, s),
    ],
    fit: 0.7,
    note: `${b.initials[0]} and ${b.symbol}`,
  };
};
/** The letter cut by a slanting light. */
const facet = (b: Brief): Draft | undefined => {
  const l = bigLetter(b, b.initials[0]);
  if (!l) return;
  const at = between(b, 420, 620);
  const low: Path = [
    ["M", -200, at + 260],
    ["L", 1200, at - 260],
    ["L", 1200, 1300],
    ["L", -200, 1300],
    ["Z"],
  ];
  return {
    layers: [
      { path: l, fill: "main" },
      { path: l, fill: b.palette[1] === b.palette[0] ? "accent" : "ink", clip: low },
    ],
    fit: 0.7,
    note: "faceted letter",
  };
};
/** The letter in bars that thin downwards. */
const bars = (b: Brief): Draft | undefined => {
  const l = bigLetter(b, b.initials[0]);
  if (!l) return;
  const lb = box(l);
  const [n, h] = [7, lb.y1 - lb.y0];
  const cuts = Array.from({ length: n }, (_, i) => {
    const y = lb.y0 + (h * (i + 1)) / (n + 0.6);
    return { path: rect({ x0: -100, x1: 1100, y0: y, y1: y + 14 + i * 7 }) };
  });
  return { layers: [{ path: l, fill: "main", cut: cuts }], fit: 0.66, note: "letter in bars" };
};
/** Two initials that share a middle, in a third colour. */
const overlap = (b: Brief): Draft | undefined => {
  const [p, q] = b.initials;
  const [one, two] = [p && bigLetter(b, p, 760), q && bigLetter(b, q, 760)];
  if (!one || !two) return;
  const [ob, tb] = [box(one), box(two)];
  const left = move(one, -ob.x0, 0);
  const width = ob.x1 - ob.x0;
  const right = move(two, width * 0.74 - tb.x0, 0);
  return {
    layers: [
      { path: left, fill: "main" },
      { path: right, fill: "accent" },
      { path: right, fill: "ink", clip: left },
    ],
    fit: 0.74,
    note: "two initials overlapping",
  };
};
/** The letter large in a shape, cut by its edge. */
const bleed = (b: Brief): Draft | undefined => {
  const l = bigLetter(b, b.initials[0], 1180);
  if (!l) return;
  const shape = SHAPES[pick(b, ["squircle", "circle"])] as Path;
  const off = move(l, 90, 170);
  return {
    layers: [
      { path: shape, fill: "main" },
      { path: off, fill: "on", clip: shape },
    ],
    fit: 0.68,
    note: "letter leaving its tile",
  };
};
/** A turned shape repeated about a middle. */
const rosette = (b: Brief): Draft | undefined => {
  const n = pick(b, [5, 6, 8]);
  const kind = pick(b, ["capsule", "drop", "disc"] as const);
  const petalOf = (): Path =>
    kind === "capsule"
      ? rect({ x0: 430, x1: 570, y0: 10, y1: 400 }, 70)
      : kind === "disc"
        ? ellipse(500, 210, n > 6 ? 130 : 170)
        : [
            ["M", 500, 440],
            ["C", 330, 330, 380, 40, 500, 0],
            ["C", 620, 40, 670, 330, 500, 440],
            ["Z"],
          ];
  const petals = Array.from({ length: n }, (_, i) => turn(petalOf(), (360 / n) * i, 500, 500));
  return {
    layers: [
      { path: petals.flat(), fill: "main" },
      { path: petals[pick(b, [0, 1])] as Path, fill: "accent" },
    ],
    fit: 0.5,
    note: `rosette of ${n}`,
  };
};

const MARKS = { symbolTile, symbolBare, letterAndSymbol, facet, bars, overlap, bleed, rosette };
export type MarkName = keyof typeof MARKS;

/** A mark and the name side by side, or the mark above it. */
const lockup =
  (mark: MarkName, above = false): Recipe =>
  (b) => {
    const m = MARKS[mark](b);
    const name = nameBlock(b, { centred: above });
    if (!m || !name) return;
    const [mb, nb] = [bounds(m.layers), bounds(name)];
    const cap = heightOf(b.font, "H");
    const two = name.length > 1;
    if (above) {
      const h = cap * (two ? 1.9 : 1.7);
      const k = h / Math.max(mb.y1 - mb.y0, (mb.x1 - mb.x0) * 0.8);
      const x = (nb.x0 + nb.x1) / 2 - ((mb.x0 + mb.x1) / 2) * k;
      return {
        layers: [...shift(m.layers, x, -cap * 1.42 - mb.y1 * k, k), ...name],
        fit: m.fit - 0.02,
        note: `${m.note} above the name`,
      };
    }
    const mid = two ? (nb.y0 + nb.y1) / 2 : -cap / 2;
    const h = two ? (nb.y1 - nb.y0) * 1.02 : cap * 1.55;
    const k = h / (mb.y1 - mb.y0);
    return {
      layers: [
        ...shift(m.layers, nb.x0 - cap * 0.38 - mb.x1 * k, mid - ((mb.y0 + mb.y1) / 2) * k, k),
        ...name,
      ],
      fit: m.fit,
      note: `${m.note} beside the name`,
    };
  };

/** The recipes by name, what of a subject each needs, and whether the name stands on one line. */
export const RECIPES: Record<
  string,
  { make: Recipe; needs?: "symbol" | Treatment; without?: "symbol"; line?: true }
> = {
  swap: { line: true, make: swap, needs: "symbol" },
  dot: { line: true, make: dot, needs: "symbol" },
  perch: { line: true, make: perch, needs: "symbol" },
  aflame: { line: true, make: aflame, needs: "aflame" },
  drip: { line: true, make: drip, needs: "drip" },
  frost: { line: true, make: frost, needs: "frost" },
  waterline: { line: true, make: waterline, needs: "waterline" },
  speed: { line: true, make: speed, needs: "speed" },
  sunset: { line: true, make: sunset, needs: "sunset" },
  arch: { line: true, make: arch },
  badge: { make: badge, needs: "symbol" },
  plate: { line: true, make: plate, needs: "symbol" },
  "tile-beside": { make: lockup("symbolTile"), needs: "symbol" },
  "symbol-above": { make: lockup("symbolBare", true), needs: "symbol" },
  "symbol-beside": { make: lockup("symbolBare"), needs: "symbol" },
  "letter-symbol": { make: lockup("letterAndSymbol"), needs: "symbol" },
  facet: { make: lockup("facet") },
  bars: { make: lockup("bars") },
  overlap: { make: lockup("overlap") },
  bleed: { make: lockup("bleed") },
  rosette: { make: lockup("rosette"), without: "symbol" },
};

/** The square mark that goes with a logo: for a browser's tab and a phone's screen. */
export function markFor(b: Brief): Layer[] {
  const s = symbolTile(b);
  if (s) return s.layers;
  const l = bigLetter(b, b.initials[0], 600);
  return [
    { path: SHAPES.squircle as Path, fill: "main" },
    ...(l ? [{ path: l, fill: "on" as const }] : []),
  ];
}
