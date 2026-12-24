// Path arithmetic for the logos: absolute M, L, C and Z only, y downwards. Pure.

export type Cmd = readonly ["M" | "L" | "C" | "Z", ...number[]];
export type Path = readonly Cmd[];
export type Point = readonly [number, number];
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function parse(d: string): Path {
  return [...d.matchAll(/([MLCZ])([^MLCZ]*)/g)].map(
    ([, c, rest]) =>
      [c, ...((rest as string).match(/-?\d*\.?\d+/g) ?? []).map(Number)] as unknown as Cmd,
  );
}

const num = (v: number) => String(Math.round(v * 10) / 10 || 0);
export const write = (path: Path) =>
  path.map(([c, ...n]) => c + (n as number[]).map(num).join(" ")).join("");

export function map(path: Path, f: (x: number, y: number) => Point): Path {
  return path.map(([c, ...n]) => {
    const out: number[] = [];
    for (let i = 0; i < n.length; i += 2) out.push(...f(n[i] as number, n[i + 1] as number));
    return [c, ...out] as unknown as Cmd;
  });
}
export const move = (path: Path, dx: number, dy: number, k = 1, ky = k) =>
  map(path, (x, y) => [x * k + dx, y * ky + dy]);
export function turn(path: Path, degrees: number, cx = 0, cy = 0): Path {
  const a = (degrees * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  return map(path, (x, y) => [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c]);
}

const mix = (a: Point, b: Point, t: number): Point => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
];

function splitCubic(p: readonly [Point, Point, Point, Point], t: number) {
  const [a, b, c] = [mix(p[0], p[1], t), mix(p[1], p[2], t), mix(p[2], p[3], t)];
  const [d, e] = [mix(a, b, t), mix(b, c, t)];
  const m = mix(d, e, t);
  return [
    [p[0], a, d, m],
    [m, e, c, p[3]],
  ] as const;
}

/** Every segment as cubics no longer than `step`, so a bend of the page bends the lines too. */
export function dice(path: Path, step: number): Path {
  const out: Cmd[] = [];
  let at: Point = [0, 0];
  let start: Point = at;
  const cubic = (q: readonly [Point, Point, Point, Point]) => {
    const parts = Math.max(1, Math.ceil(Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1]) / step));
    let rest = q;
    for (let i = parts; i > 1; i--) {
      const [head, tail] = splitCubic(rest, 1 / i);
      out.push(["C", ...head[1], ...head[2], ...head[3]]);
      rest = tail;
    }
    out.push(["C", ...rest[1], ...rest[2], ...rest[3]]);
  };
  const line = (to: Point) => {
    if (Math.hypot(to[0] - at[0], to[1] - at[1]) > 0.01)
      cubic([at, mix(at, to, 1 / 3), mix(at, to, 2 / 3), to]);
  };
  for (const [c, ...n] of path) {
    if (c === "Z") {
      line(start);
      out.push(["Z"]);
      at = start;
      continue;
    }
    const to: Point = [n.at(-2) as number, n.at(-1) as number];
    if (c === "M") {
      out.push(["M", ...to]);
      start = to;
    } else if (c === "L") line(to);
    else cubic([at, [n[0] as number, n[1] as number], [n[2] as number, n[3] as number], to]);
    at = to;
  }
  return out;
}

/** The outline as polygons. */
export function flatten(path: Path, parts = 8): Point[][] {
  const out: Point[][] = [];
  let ring: Point[] = [];
  let at: Point = [0, 0];
  for (const [c, ...n] of path) {
    if (c === "Z") continue;
    const to: Point = [n.at(-2) as number, n.at(-1) as number];
    if (c === "M") {
      ring = [to];
      out.push(ring);
    } else if (c === "L") ring.push(to);
    else {
      const [b1, b2]: Point[] = [
        [n[0] as number, n[1] as number],
        [n[2] as number, n[3] as number],
      ] as Point[];
      for (let i = 1; i <= parts; i++) {
        const t = i / parts;
        const u = 1 - t;
        const f = (k: 0 | 1) =>
          u ** 3 * at[k] +
          3 * u * u * t * (b1 as Point)[k] +
          3 * u * t * t * (b2 as Point)[k] +
          t ** 3 * to[k];
        ring.push([f(0), f(1)]);
      }
    }
    at = to;
  }
  return out.filter((r) => r.length > 2);
}

const boxes = new WeakMap<Path, Box>();
export function box(path: Path): Box {
  const known = boxes.get(path);
  if (known) return known;
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const ring of flatten(path))
    for (const [x, y] of ring) {
      b.x0 = Math.min(b.x0, x);
      b.x1 = Math.max(b.x1, x);
      b.y0 = Math.min(b.y0, y);
      b.y1 = Math.max(b.y1, y);
    }
  boxes.set(path, b);
  return b;
}
export const join = (boxes: Box[]): Box => ({
  x0: Math.min(...boxes.map((b) => b.x0)),
  y0: Math.min(...boxes.map((b) => b.y0)),
  x1: Math.max(...boxes.map((b) => b.x1)),
  y1: Math.max(...boxes.map((b) => b.y1)),
});

export function subpaths(path: Path): Path[] {
  const out: Cmd[][] = [];
  for (const cmd of path) {
    if (cmd[0] === "M") out.push([]);
    out.at(-1)?.push(cmd);
  }
  return out;
}
const inside = ([x, y]: Point, ring: Point[]) => {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [[xi, yi], [xj, yj]] = [ring[i] as Point, ring[j] as Point];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
};
/** The outline without its holes: what lies under a symbol to colour the holes. */
export function silhouette(path: Path): Path {
  const parts = subpaths(path).map((p) => ({ p, ring: flatten(p)[0] ?? [] }));
  return parts
    .filter(
      ({ ring }) =>
        ring[0] && !parts.some((o) => o.ring !== ring && inside(ring[0] as Point, o.ring)),
    )
    .flatMap(({ p }) => p);
}

/** Holes wound against what they are cut from, so a path fills the same by either rule. */
export function wind(path: Path): Path {
  const parts = subpaths(path).map((p) => ({ p, ring: flatten(p)[0] ?? [] }));
  return parts.flatMap(({ p, ring }) => {
    if (!ring[0]) return [];
    const depth = parts.filter((o) => o.ring !== ring && inside(ring[0] as Point, o.ring)).length;
    let area = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
      area +=
        (ring[j] as Point)[0] * (ring[i] as Point)[1] -
        (ring[i] as Point)[0] * (ring[j] as Point)[1];
    return area > 0 === (depth % 2 === 0) ? p : reverse(p);
  });
}
function reverse(path: Path): Path {
  const at = path.filter((c) => c[0] !== "Z").map((c) => c.slice(-2) as unknown as Point);
  const out: Cmd[] = [["M", ...(at.at(-1) as Point)]];
  for (let i = at.length - 1; i > 0; i--) {
    const [c, ...n] = path[i] as Cmd;
    const to = at[i - 1] as Point;
    if (c === "C")
      out.push(["C", n[2] as number, n[3] as number, n[0] as number, n[1] as number, ...to]);
    else out.push(["L", ...to]);
  }
  return [...out, ["Z"]];
}

/** The highest ink in each column of a width `step`; undefined where there is none. */
export function skyline(path: Path, x0: number, x1: number, step: number): (number | undefined)[] {
  const rings = flatten(path, 12);
  const out: (number | undefined)[] = [];
  for (let x = x0 + step / 2; x < x1; x += step) {
    let top: number | undefined;
    for (const ring of rings)
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [a, b] = [ring[j] as Point, ring[i] as Point];
        if (a[0] > x === b[0] > x) continue;
        const y = a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]);
        if (top === undefined || y < top) top = y;
      }
    out.push(top);
  }
  return out;
}

/** The body a shape sweeps when it moves by (dx, dy): the side of a block letter. */
export function sweep(path: Path, dx: number, dy: number): Path {
  const out: Cmd[] = [];
  for (const ring of flatten(path, 5))
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [a, b] = [ring[j] as Point, ring[i] as Point];
      // One winding for every quad, or two that overlap would cancel.
      const quad: Point[] = [a, b, [b[0] + dx, b[1] + dy], [a[0] + dx, a[1] + dy]];
      if ((b[0] - a[0]) * dy - (b[1] - a[1]) * dx < 0) quad.reverse();
      out.push(["M", ...(quad[0] as Point)], ...quad.slice(1).map((p) => ["L", ...p] as Cmd), [
        "Z",
      ]);
    }
  return out;
}

const K = 0.5523;
export const ellipse = (cx: number, cy: number, rx: number, ry = rx): Path => [
  ["M", cx - rx, cy],
  ["C", cx - rx, cy - ry * K, cx - rx * K, cy - ry, cx, cy - ry],
  ["C", cx + rx * K, cy - ry, cx + rx, cy - ry * K, cx + rx, cy],
  ["C", cx + rx, cy + ry * K, cx + rx * K, cy + ry, cx, cy + ry],
  ["C", cx - rx * K, cy + ry, cx - rx, cy + ry * K, cx - rx, cy],
  ["Z"],
];
export function rect(b: Box, r = 0): Path {
  const { x0, y0, x1, y1 } = b;
  const q = Math.min(r, (x1 - x0) / 2, (y1 - y0) / 2);
  if (q <= 0) return [["M", x0, y0], ["L", x1, y0], ["L", x1, y1], ["L", x0, y1], ["Z"]];
  const k = q * (1 - K);
  return [
    ["M", x0 + q, y0],
    ["L", x1 - q, y0],
    ["C", x1 - k, y0, x1, y0 + k, x1, y0 + q],
    ["L", x1, y1 - q],
    ["C", x1, y1 - k, x1 - k, y1, x1 - q, y1],
    ["L", x0 + q, y1],
    ["C", x0 + k, y1, x0, y1 - k, x0, y1 - q],
    ["L", x0, y0 + q],
    ["C", x0, y0 + k, x0 + k, y0, x0 + q, y0],
    ["Z"],
  ];
}
