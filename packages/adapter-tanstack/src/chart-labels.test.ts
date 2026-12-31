import { type AuthIR, type SpecIR, validateAuth, validateSpec } from "@smithable/core";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { generateApp } from "./generate.js";

// A tiny JSX runtime: the kit's chart, rendered to a tree of plain elements, with no React here.
type El = { type: string; props: Record<string, unknown> };
const jsx = (type: unknown, props: Record<string, unknown>): unknown =>
  typeof type === "function" ? type(props) : { type, props };
const ids = vi.hoisted(() => ({ made: 0 }));
vi.mock("react", () => ({
  useId: () => `id${ids.made++}`,
  useEffect: () => undefined,
  useRef: () => ({ current: null }),
  useState: (initial: unknown) => [initial, () => undefined],
}));
vi.mock("react/jsx-runtime", () => ({ jsx, jsxs: jsx, Fragment: "fragment" }));
vi.mock("react/jsx-dev-runtime", () => ({ jsxDEV: jsx, Fragment: "fragment" }));
vi.mock("@tanstack/react-router", () => ({ Link: () => null }));
vi.mock("#/components/ui/card", () => ({
  Card: (props: Record<string, unknown>) => ({ type: "card", props }),
}));

// The kit's Chart.tsx, as the generated apps get it (a path the build does not follow).
const path: string = "../templates/src/kit/Chart.tsx";
const kit = (await import(path)) as {
  Chart: (props: Record<string, unknown>) => El;
  textWidth: (text: string) => number;
  axisLabels: (
    names: string[],
    x: (i: number) => number,
    space: number,
  ) => { i: number; at: number; text: string }[];
};

const barsPath: string = "../templates/src/kit/Dashboard.tsx";
const { BarChart } = (await import(barsPath)) as {
  BarChart: (props: Record<string, unknown>) => El;
};

// This year is the charts' own, whenever the tests run.
beforeEach(
  () => void vi.useFakeTimers({ now: new Date("2026-04-15T12:00:00Z"), toFake: ["Date"] }),
);
afterEach(() => void vi.useRealTimers());

/** Every element of a rendered tree with this tag, in order. */
const all = (node: unknown, type: string): El[] => {
  if (Array.isArray(node)) return node.flatMap((n) => all(n, type));
  if (!node || typeof node !== "object") return [];
  const el = node as El;
  return [...(el.type === type ? [el] : []), ...all(el.props.children, type)];
};
const text = (node: unknown): string =>
  Array.isArray(node)
    ? node.map(text).join("")
    : node && typeof node === "object"
      ? text((node as El).props.children)
      : node === null || node === undefined || node === false
        ? ""
        : String(node);

const app = { currency: "EUR" };
const W = 320;
/** The names under the drawing, or the years on the line under them: where each sits, what it says. */
const labels = (chart: El, line: "names" | "years" = "names") =>
  all(chart, "text")
    .filter((t) => Number(t.props.y) > 180 === (line === "years"))
    .map((t) => ({ at: Number(t.props.x), text: text(t.props.children) }));
/** None reaches past the drawing's edges or into the next one, at the width the kit allows. */
const apart = (shown: { at: number; text: string }[]) => {
  const spans = shown.map((l) => {
    const half = kit.textWidth(l.text) / 2;
    return [l.at - half, l.at + half] as const;
  });
  for (const [from, to] of spans) {
    expect(from).toBeGreaterThanOrEqual(0);
    expect(to).toBeLessThanOrEqual(W);
  }
  for (let i = 1; i < spans.length; i++)
    expect(spans[i]?.[0]).toBeGreaterThanOrEqual(spans[i - 1]?.[1] ?? 0);
};

const choices = Object.fromEntries(
  Array.from({ length: 12 }, (_, i) => [`v${i}`, `A very long choice label number ${i + 1}`]),
);

test("a split chart's long names are cut to their bars and never overlap; the whole names stay", () => {
  const chart = kit.Chart({
    view: "stackedBar",
    label: "Loads",
    kind: "int",
    app,
    buckets: Object.keys(choices).map((key, i) => ({ key, value: i + 1, parts: { a: i + 1 } })),
    labels: choices,
    series: ["a"],
    seriesLabels: { a: "Small" },
  });
  const shown = labels(chart);
  expect(shown.length).toBeGreaterThan(0);
  expect(shown.every((l) => l.text.endsWith("…"))).toBe(true);
  apart(shown);
  // Measured apart from the kit's estimate, by Arial's advance widths at 10px: each cut name,
  // its ellipsis included, still fits between its neighbours' centres.
  const arial: Record<string, number> = {
    A: 6.67,
    " ": 2.78,
    v: 5,
    e: 5.56,
    r: 3.33,
    y: 5,
    l: 2.22,
    o: 5.56,
    n: 5.56,
    g: 5.56,
    c: 5,
    h: 5.56,
    i: 2.22,
    a: 5.56,
    b: 5.56,
    u: 5.56,
    m: 8.33,
    "…": 10,
  };
  const drawn = (text: string) => [...text].reduce((sum, c) => sum + (arial[c] ?? 5.56), 0);
  const gap = (shown[1]?.at ?? W) - (shown[0]?.at ?? 0);
  for (const l of shown) expect(drawn(l.text)).toBeLessThanOrEqual(gap);
  expect(kit.textWidth("…")).toBe(10);
  // The whole name: on each bar's hover and in the table.
  const titles = all(chart, "title").map((t) => text(t.props.children));
  expect(titles).toContain("A very long choice label number 12, Small: 12");
  const rows = all(chart, "th").map((t) => text(t.props.children));
  expect(rows).toContain("A very long choice label number 12");
});

test("wide letters are measured as wide: twelve names of capitals W still never overlap", () => {
  const wide = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`w${i}`, "WWWW"]));
  const chart = kit.Chart({
    view: "groupedBar",
    label: "Wide",
    kind: "int",
    app,
    buckets: Object.keys(wide).map((key) => ({ key, value: 1, parts: { a: 1 } })),
    labels: wide,
    series: ["a"],
    seriesLabels: { a: "Small" },
  });
  const shown = labels(chart);
  expect(shown.length).toBeGreaterThan(0);
  expect(shown.every((l) => l.text !== "WWWW")).toBe(true);
  apart(shown);
  // A W draws at most about 9.4 units at 10px in common sans fonts; the kit counts 10.
  expect(kit.textWidth("W")).toBeGreaterThanOrEqual(9.4);
  // So do a dash, a symbol and another script's letters: what the kit does not know is wide.
  for (const c of ["—", "€", "→", "Ж", "字", "😀"]) expect(kit.textWidth(c), c).toBe(10);
  // An accented letter is as wide as its letter; Arial's widest capital besides M and W is 7.78.
  expect(kit.textWidth("é")).toBe(kit.textWidth("e"));
  expect(kit.textWidth("O")).toBeGreaterThanOrEqual(7.78);
  const dashes = kit.Chart({
    view: "groupedBar",
    label: "Dashes",
    kind: "int",
    app,
    buckets: Object.keys(wide).map((key) => ({ key, value: 1, parts: { a: 1 } })),
    labels: Object.fromEntries(Object.keys(wide).map((key) => [key, "————"])),
    series: ["a"],
    seriesLabels: { a: "Small" },
  });
  expect(labels(dashes).every((l) => l.text !== "————")).toBe(true);
  apart(labels(dashes));
});

test("each name stays under its own point, moved only as far as an edge needs", () => {
  const chart = kit.Chart({
    view: "line",
    label: "Two",
    kind: "int",
    app,
    buckets: [
      { key: "2026-01", value: 1 },
      { key: "2026-02", value: 2 },
    ],
    period: "month",
  });
  const [first, last] = labels(chart);
  // The points sit at 12 and 308: a name under its point, moved in only if it would cross an edge.
  expect(first?.at).toBe(Math.max(12, kit.textWidth(first?.text ?? "") / 2));
  expect(last?.at).toBe(Math.min(308, W - kit.textWidth(last?.text ?? "") / 2));
  const wide = kit.Chart({
    view: "line",
    label: "Wide",
    kind: "int",
    app,
    buckets: [
      { key: "a", value: 1 },
      { key: "b", value: 2 },
    ],
    labels: { a: "MMMMMM", b: "WWWWWW" },
  });
  // 60 units wide: the first moved in to 30, the last to 290.
  expect(labels(wide).map((l) => l.at)).toEqual([30, 290]);
  apart([first, last].filter((l) => l !== undefined));
  const three = kit.Chart({
    view: "line",
    label: "Three",
    kind: "int",
    app,
    buckets: ["2026-01", "2026-02", "2026-03"].map((key, i) => ({ key, value: i })),
    period: "month",
  });
  expect(labels(three)[1]?.at).toBe(W / 2);
});

test("in any room, a name is whole, cut beside its ellipsis, or the ellipsis alone; never wider than its room", () => {
  for (const name of ["W", "WW", "i", "Wide name"])
    for (let space = 1; space <= 40; space++) {
      const x = (i: number) => 12 + i * space;
      for (const l of kit.axisLabels([name, name, name], x, space)) {
        // Its room: as far as the next shown name's, and inside the drawing.
        const step = Math.max(1, Math.ceil(kit.textWidth("aaaa") / space));
        const from = Math.max(x(l.i) - (space * step) / 2, 0);
        const to = Math.min(x(l.i) + (space * step) / 2, W);
        expect(kit.textWidth(l.text), `${name} in ${space}`).toBeLessThanOrEqual(to - from);
        expect(l.text === name || l.text.endsWith("…"), `${name} in ${space}`).toBe(true);
        expect(l.text, `${name} in ${space}`).not.toBe(`${name}…`);
      }
    }
});

test("a line over many periods shows every few names, each whole, inside the drawing", () => {
  const buckets = Array.from({ length: 36 }, (_, i) => ({
    key: `${2024 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`,
    value: i,
  }));
  const chart = kit.Chart({
    view: "line",
    label: "Monthly",
    kind: "int",
    app,
    buckets,
    period: "month",
  });
  const shown = labels(chart);
  expect(shown.length).toBeLessThan(buckets.length);
  expect(shown.length).toBeGreaterThan(3);
  expect(shown.some((l) => l.text.endsWith("…"))).toBe(false);
  apart(shown);
});

test("short names are drawn as they are, one under each mark", () => {
  const chart = kit.Chart({
    view: "groupedBar",
    label: "Few",
    kind: "int",
    app,
    buckets: [
      { key: "s", value: 1, parts: { a: 1 } },
      { key: "l", value: 2, parts: { a: 2 } },
    ],
    labels: { s: "Slate", l: "Lime" },
    series: ["a"],
    seriesLabels: { a: "Small" },
  });
  expect(labels(chart).map((l) => l.text)).toEqual(["Slate", "Lime"]);
  // One point alone sits in the middle.
  const one = kit.Chart({
    view: "line",
    label: "One",
    kind: "int",
    app,
    buckets: [{ key: "2026-03", value: 4 }],
    period: "month",
  });
  expect(labels(one).map((l) => l.at)).toEqual([W / 2]);
});

test("a split chart of averages with no number says so; an average of 0 is drawn, with its table", () => {
  const split = (parts: Record<string, number | null>) =>
    kit.Chart({
      view: "groupedBar",
      label: "Mean",
      kind: "decimal",
      app,
      buckets: [{ key: "s", value: null, parts }],
      labels: { s: "Slate" },
      series: ["a", "b"],
      seriesLabels: { a: "Small", b: "Large" },
    });
  const none = split({ a: null, b: null });
  expect(all(none, "svg")).toEqual([]);
  expect(all(none, "table")).toEqual([]);
  expect(all(none, "p")).toHaveLength(1);
  const zero = split({ a: 0, b: null });
  expect(all(zero, "svg").filter((e) => e.props.role === "img")).toHaveLength(1);
  expect(all(zero, "p")).toEqual([]);
  expect(all(zero, "td").map((t) => text(t.props.children))).toEqual(["", "0", "—"]);
});

const methods = { a: "Drip", b: "Spin", c: "Soak", d: "Air", e: "Oven" };
const splitBy = (view: string, series: string[], parts: Record<string, number | null>) =>
  kit.Chart({
    view,
    label: "By method",
    kind: "int",
    app,
    buckets: [{ key: "s", value: 1, parts }],
    labels: { s: "Slate" },
    series,
    seriesLabels: methods,
  });
/** The signs' layers show only under these, and in print: a class list that starts hidden. */
const SIGNED = "pointer-events-none hidden contrast-more:inline forced-colors:inline print:inline";
/** A mark as drawn by default (its color and edge) and the sign its layer adds where signs show. */
const mark = (chart: El, [plain, layer]: El[]) => {
  expect(plain?.props.fill).toMatch(/^var\(--chart-\d\)$/);
  expect(plain?.props.className).toBeUndefined();
  expect(plain?.props.style).toEqual({
    stroke: `color-mix(in oklab, ${plain?.props.fill} 65%, var(--foreground))`,
  });
  if (!layer) return { fill: plain?.props.fill, sign: "" };
  expect(layer.props.className).toBe(SIGNED);
  expect(layer.props.style).toEqual(plain?.props.style);
  const id = /^url\(#(.+)\)$/.exec(String(layer.props.fill))?.[1];
  const found = all(chart, "pattern").filter((p) => p.props.id === id);
  expect(found).toHaveLength(1);
  // Strokes alone: the bar's own color shows through.
  expect(all(found[0], "rect")).toEqual([]);
  return { fill: plain?.props.fill, sign: String(all(found[0], "path")[0]?.props.d) };
};
const bars = (chart: El) => all(chart, "g").filter((g) => all(g, "title").length);
/** Each series' color and sign, as its bar has it (by its hover's name) and as its legend square. */
const signs = (chart: El) => ({
  bars: Object.fromEntries(
    bars(chart).map((g) => [
      /, (\w+):/.exec(text(all(g, "title")[0]))?.[1],
      mark(chart, all(g, "rect")),
    ]),
  ),
  key: Object.fromEntries(all(chart, "li").map((li) => [text(li), mark(chart, all(li, "rect"))])),
});

test.each(["groupedBar", "stackedBar"])(
  "a %s is plain by default, and tells its series apart without color where signs show (T7110)",
  (view) => {
    const all5 = signs(splitBy(view, ["a", "b", "c", "d", "e"], { a: 1, b: 2, c: -3, d: 4, e: 5 }));
    expect(all5.bars).toEqual(all5.key);
    // Five signs, none alike with the color taken off: the first none, the others marked.
    const marks = Object.values(all5.key).map((s) => (s as { sign: string }).sign);
    expect(new Set(marks).size).toBe(5);
    expect(marks[0]).toBe("");
    // A series keeps its sign when others are not shown, or have no number.
    const fewer = signs(splitBy(view, ["b", "e"], { b: 2, e: null }));
    expect(fewer.key).toEqual({ Spin: all5.key.Spin, Oven: all5.key.Oven });
    expect(fewer.bars).toEqual({ Spin: all5.bars.Spin });
  },
);

test("every bar's sign starts at its own top, the same way across, with its dots whole", () => {
  const drawn = bars(splitBy("groupedBar", ["a", "b", "c", "d"], { a: 1, b: 2, c: 3, d: 4 })).map(
    (g) => all(g, "rect").map((r) => r.props),
  );
  const starts = drawn.slice(1).map(([plain, layer]) => {
    const [, x, y] = /^translate\((\S+) (\S+)\)$/.exec(String(layer?.transform)) ?? [];
    expect(Number(y)).toBe(plain?.y);
    expect([Number(x) + Number(layer?.x), layer?.width, layer?.height]).toEqual([
      plain?.x,
      plain?.width,
      plain?.height,
    ]);
    return Number(x) - Number(plain?.x);
  });
  // The third sign is the dots: in tiles of 6, as far from the bar's two sides.
  const width = Number(drawn[3]?.[0]?.width);
  const first = (starts[2] ?? 0) + 3;
  const count = Math.round((width - 2 * first) / 6) + 1;
  expect(first).toBeGreaterThanOrEqual(0.7);
  expect(first + (count - 1) * 6).toBeCloseTo(width - first);
});

test("bars side by side have a unit of air, so their edges stay apart", () => {
  const bars = all(splitBy("groupedBar", ["a", "b", "c"], { a: 1, b: 2, c: 3 }), "rect")
    .filter((r) => all(r, "title").length)
    .map((r) => ({ x: Number(r.props.x), width: Number(r.props.width) }));
  expect(bars).toHaveLength(3);
  for (let i = 1; i < bars.length; i++)
    expect((bars[i]?.x ?? 0) - (bars[i - 1]?.x ?? 0) - (bars[i - 1]?.width ?? 0)).toBeCloseTo(1);
});

test("two split charts on one page share no pattern ids", () => {
  const ids = () =>
    all(splitBy("groupedBar", ["b", "c"], { b: 1, c: 2 }), "pattern").map((p) => p.props.id);
  const both = [...ids(), ...ids()];
  expect(both).toHaveLength(4);
  expect(new Set(both).size).toBe(4);
});

test("a pie and a donut read without colour: a line between slices, and each number in the key", () => {
  const chart = (view: string, values: number[]) =>
    kit.Chart({
      view,
      label: "By method",
      kind: "int",
      app,
      buckets: values.map((value, i) => ({ key: `m${i}`, value })),
      labels: { m0: "Drip", m1: "Soak", m2: "Spin", m3: "Mist" },
    });
  // The drawing's marks, in the order they are painted.
  const marks = (el: El) =>
    [all(el, "svg")[0]?.props.children].flat(3).filter((m): m is El => Boolean(m));
  for (const [view, from, to] of [
    ["pie", 50, 100],
    ["donut", 74, 98],
  ] as const) {
    const drawn = chart(view, [1, 0, 1, 2]);
    // Every slice, then over them a line in the card's colour where each one starts.
    expect(marks(drawn).map((m) => m.type)).toEqual([
      ...["path", "path", "path"],
      ...["line", "line", "line"],
    ]);
    const lines = all(drawn, "line").map((l) => l.props);
    expect(lines.map((l) => l.transform)).toEqual(
      [0, 90, 180].map((turn) => `rotate(${turn} 50 50)`),
    );
    for (const l of lines)
      expect(l).toMatchObject({ x1: from, x2: to, y1: 50, y2: 50, className: "stroke-card" });
    // The key: each slice's name and number, in the slices' order.
    expect(all(drawn, "li").map((li) => text(li))).toEqual(["Drip1", "Spin1", "Mist2"]);
    // One slice alone has no neighbour.
    expect(all(chart(view, [3]), "line")).toEqual([]);
    expect(all(chart(view, [3]), "circle")).toHaveLength(1);
  }
});

test("a line beside a very small slice leaves the slice to be seen", () => {
  for (const [view, r] of [
    ["pie", 25],
    ["donut", 36],
  ] as const) {
    const drawn = kit.Chart({
      view,
      label: "By method",
      kind: "int",
      app,
      buckets: [1, 100, 149].map((value, i) => ({ key: `m${i}`, value })),
      labels: {},
    });
    const [first = 0, second = 0, third] = all(drawn, "line").map(
      (l) => l.props.strokeWidth as number,
    );
    // The small slice is 0.4 %: its two lines together take at most half of it.
    const arc = (2 * Math.PI * r * 0.4) / 100;
    expect((first + second) / 2).toBeLessThanOrEqual(arc / 2 + 1e-9);
    expect(third).toBe(1.5);
  }
});

test("pie and donut sectors meet at the same endpoints, including at the closing seam", () => {
  const chart = (view: string) =>
    kit.Chart({
      view,
      label: "Shares",
      kind: "int",
      app,
      buckets: [
        { key: "a", value: 1 },
        { key: "b", value: 1 },
      ],
    });
  expect(all(chart("pie"), "path").map((path) => path.props.d)).toEqual([
    "M 50 50 L 100 50 A 50 50 0 0 1 0 50 Z",
    "M 50 50 L 0 50 A 50 50 0 0 1 100 50 Z",
  ]);
  expect(all(chart("donut"), "path").map((path) => path.props.d)).toEqual([
    "M 74 50 L 98 50 A 48 48 0 0 1 2 50 L 26 50 A 24 24 0 0 0 74 50 Z",
    "M 26 50 L 2 50 A 48 48 0 0 1 98 50 L 74 50 A 24 24 0 0 0 26 50 Z",
  ]);
});

test.each([
  ["pie", "tiny first", [1, 2_000_000_000]],
  ["pie", "tiny last", [2_000_000_000, 1]],
  ["donut", "tiny first", [1, 2_000_000_000]],
  ["donut", "tiny last", [2_000_000_000, 1]],
])("a %s with a slice too small to draw, %s, keeps the large one", (view, _, values) => {
  const chart = kit.Chart({
    view,
    label: "By method",
    kind: "int",
    app,
    buckets: values.map((value, i) => ({ key: `m${i}`, value })),
    labels: { m0: "Drip", m1: "Soak" },
  });
  const large = values[0] === 1 ? 1 : 0;
  // The large share alone is drawn, as a whole ring in its own colour, with no line across it.
  expect(all(chart, "path")).toEqual([]);
  expect(all(chart, "line")).toEqual([]);
  const [circle, ...more] = all(chart, "circle");
  expect(more).toEqual([]);
  expect(circle?.props[view === "pie" ? "fill" : "stroke"]).toBe(`var(--chart-${large + 1})`);
  // The small share's name and number stay in the key, the drawing's label and the table.
  const small = values.map((v) => (v === 1 ? "1" : "2,000,000,000"));
  expect(all(chart, "li").map(text)).toEqual([`Drip${small[0]}`, `Soak${small[1]}`]);
  expect(all(chart, "svg")[0]?.props["aria-label"]).toBe(`Drip: ${small[0]}, Soak: ${small[1]}`);
  expect(all(chart, "th").map(text)).toEqual(["Drip", "Soak"]);
  expect(all(chart, "td").map(text)).toEqual(small);
});

test.each(["pie", "donut"])(
  "a %s leaves a slice too small to draw out from between two others, which keep their colours",
  (view) => {
    const chart = kit.Chart({
      view,
      label: "By method",
      kind: "int",
      app,
      buckets: [2_000_000_000, 1, 2_000_000_000].map((value, i) => ({ key: `m${i}`, value })),
    });
    expect(all(chart, "path").map((p) => p.props.fill)).toEqual([
      "var(--chart-1)",
      "var(--chart-3)",
    ]);
    expect(all(chart, "line").map((l) => l.props.strokeWidth)).toEqual([1.5, 1.5]);
    expect(all(chart, "li")).toHaveLength(3);
  },
);

test.each([
  ["pie", "M 50 50 L 100 50 A", "100 50 Z"],
  ["donut", "M 74 50 L 98 50 A", "98 50 L 74 50 A 24 24 0 0 0"],
])("a %s closes its ring at 0 when the first slices are too small to draw", (view, from, to) => {
  // Three shares of 0.0003 % each, then two halves.
  const chart = kit.Chart({
    view,
    label: "By method",
    kind: "int",
    app,
    buckets: [3, 3, 3, 500_000, 500_000].map((value, i) => ({ key: `m${i}`, value })),
  });
  const [first = "", last = "", ...more] = all(chart, "path").map((p) => String(p.props.d));
  expect(more).toEqual([]);
  expect(first.startsWith(from), first).toBe(true);
  expect(last).toContain(to);
  expect(all(chart, "line")[0]?.props.transform).toBe("rotate(0 50 50)");
});

test.each(["pie", "donut"])(
  "a %s uses the full table when more than five slices would show",
  (view) => {
    const chart = (values: (number | null)[]) =>
      kit.Chart({
        view,
        label: "By method",
        kind: "int",
        app,
        buckets: values.map((value, i) => ({ key: `m${i}`, value })),
      });
    const five = chart([1, 0, 2, 3, 4, 5, null]);
    expect(all(five, "path").map((mark) => mark.props.fill)).toEqual(
      [1, 2, 3, 4, 5].map((i) => `var(--chart-${i})`),
    );
    const crowded = chart([1, 2, 3, 4, 5, 6, 0, null]);
    expect(all(crowded, "svg")).toEqual([]);
    expect(all(crowded, "p").map(text)).toEqual([
      "There are too many categories to draw as slices.",
    ]);
    expect(all(crowded, "details")[0]?.props.open).toBe(true);
    expect(all(crowded, "th").map(text)).toEqual(["m0", "m1", "m2", "m3", "m4", "m5", "m6", "m7"]);
    expect(all(crowded, "td").map(text)).toEqual(["1", "2", "3", "4", "5", "6", "0", "—"]);
    for (const values of [
      [0, 0],
      [1, 2, 3, 4, 5, 6, -1],
    ]) {
      const unavailable = chart(values);
      expect(all(unavailable, "svg")).toEqual([]);
      expect(all(unavailable, "p").map(text)).toEqual([
        "These numbers are not shares of a whole, so they are not drawn.",
      ]);
    }
  },
);

test.each([
  {
    values: [-10_000, -5_000, 10_000, 0, null],
    bottom: ["0%", "25%", "50%", "50%", "50%"],
    heights: ["50%", "25%", "50%", "0%", "0%"],
  },
  { values: [-10_000, -5_000], bottom: ["0%", "50%"], heights: ["100%", "50%"] },
])("plain bars use a common zero baseline for $values", ({ values, bottom, heights }) => {
  const drawn = BarChart({
    label: "Volumes",
    kind: "int",
    app,
    bars: values.map((value, i) => ({ key: `m${i}`, value })),
  });
  const marks = all(drawn, "span").filter(
    (mark) => (mark.props.style as { height?: string } | undefined)?.height,
  );
  expect(marks.map((mark) => mark.props.style)).toEqual(
    heights.map((height, i) => ({ height, bottom: bottom[i] })),
  );
  const expected = values.map((value) =>
    value === null ? "—" : new Intl.NumberFormat("en-US").format(value).replace("-", "−"),
  );
  expect(marks.map(text)).toEqual(expected);
  expect(all(drawn, "td").map(text)).toEqual(expected);
});

test("a twelve-month money chart uses whole compact labels and keeps exact amounts", () => {
  const amounts = [1_234_050, -980_000, 45_000, 0, null, 1_875_025];
  const drawn = BarChart({
    label: "Invoicing",
    kind: "money",
    app,
    period: "month",
    bars: [...amounts, ...amounts].map((value, i) => ({
      key: `2026-${String(i + 1).padStart(2, "0")}`,
      value,
    })),
  });
  const figures = all(drawn, "span").filter((span) => span.props["data-part"] === "bar-figure");
  const short = ["12.3K", "−9.8K", "450", "0", "—", "18.8K"];
  const exact = ["€12,340.50", "−€9,800.00", "€450.00", "€0.00", "—", "€18,750.25"];
  expect(figures.map(text)).toEqual([...short, ...short]);
  expect(figures.map((figure) => figure.props.title)).toEqual([...exact, ...exact]);
  expect(figures.map((figure) => figure.props["aria-label"])).toEqual([...exact, ...exact]);
  expect(all(drawn, "h2").map(text)).toEqual(["Invoicing"]);
  expect(all(drawn, "span").map(text)).toContain("EUR");
  const widths = all(drawn, "span").filter(
    (span) => span.props["aria-hidden"] && String(span.props.className).includes("invisible"),
  );
  expect(widths.map(text)).toEqual([...short, ...short]);
  expect(widths.every((span) => String(span.props.className).includes("min-w-8"))).toBe(true);
  expect(all(drawn, "div").find((div) => div.props.dir === "rtl")).toBeDefined();
  expect(all(drawn, "ol")[0]?.props.dir).toBe("ltr");
  expect(figures.every((figure) => !String(figure.props.className).includes("truncate"))).toBe(
    true,
  );
  expect(all(drawn, "td").map(text)).toEqual([...exact, ...exact]);
});

test("a week or a month of another year says its year, on a line of its own under the marks", () => {
  const months = ["2025-11", "2025-12", "2026-01"].map((key, i) => ({ key, value: i + 1 }));
  const line = kit.Chart({
    view: "line",
    label: "Monthly",
    kind: "int",
    app,
    buckets: months,
    period: "month",
  });
  expect(labels(line).map((l) => l.text)).toEqual(["Nov", "Dec", "Jan"]);
  expect(labels(line, "years").map((l) => l.text)).toEqual(["2025", "2025"]);
  expect(all(line, "svg")[0]?.props.viewBox).toBe("0 0 320 190");
  // The whole name on hover and in the table.
  expect(all(line, "title").map((t) => text(t.props.children))).toEqual([
    "Nov 2025: 1",
    "Dec 2025: 2",
    "Jan: 3",
  ]);
  expect(all(line, "th").map((t) => text(t.props.children))).toEqual([
    "Nov 2025",
    "Dec 2025",
    "Jan",
  ]);
  // Eight weeks, the narrowest: the year is whole under each, and the names are as they were.
  const weeks = [16, 23, 30].map((day) => ({ key: `2027-08-${day}`, value: 1, parts: { a: 1 } }));
  const split = kit.Chart({
    view: "stackedBar",
    label: "Weekly",
    kind: "int",
    app,
    buckets: [
      ...weeks,
      ...["06", "13", "20", "27"].map((d) => ({ ...weeks[0], key: `2027-09-${d}` })),
    ],
    period: "week",
    series: ["a"],
    seriesLabels: { a: "Small" },
  });
  expect(labels(split, "years").map((l) => l.text)).toEqual(Array(7).fill("2027"));
  apart(labels(split, "years"));
  expect(all(split, "title").map((t) => text(t.props.children))[0]).toBe("16 Aug 2027, Small: 1");
  // Bars: every one has the line when one does, so all stand on the same height.
  const under = (bars: { key: string; value: number }[], period: string) =>
    all(BarChart({ label: "Bars", kind: "int", app, bars, period }), "li").map((li) =>
      text(
        all(li, "span")
          .filter((s) => s.props.title)
          .at(-1)?.props.children,
      ),
    );
  expect(under(months, "month")).toEqual(["Nov2025", "Dec2025", "Jan\u00a0"]);
  expect(under(months.slice(2), "month")).toEqual(["Jan"]);
  expect(under([{ key: "2025-Q4", value: 1 }], "quarter")).toEqual(["Q4 2025"]);
});

test("a long name in a pie's key breaks, and its number keeps its width", () => {
  const drawn = kit.Chart({
    view: "pie",
    label: "By method",
    kind: "int",
    app,
    buckets: [{ key: "m0", value: 3 }],
    labels: { m0: "a".repeat(60) },
  });
  const [, name, number] = all(all(drawn, "li")[0] as El, "span");
  expect(name?.props.className).toBe("min-w-0 wrap-anywhere");
  expect(number?.props.className).toContain("shrink-0");
});

test("a due list uses the displayed name and falls back when a title is empty", () => {
  const { ir, diagnostics } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Workshop }
models:
  Loan:
    namedBy: [number, item]
    fields: { note: text, number: int!, item: string!, due: date! }
  Visit:
    fields: { description: text, due: date! }
pages:
  overview:
    route: /
    dashboard:
      loans: { list: Loan, when: due }
      visits: { list: Visit, when: due }
`,
  });
  expect(diagnostics).toEqual([]);
  const spec = ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [overview], read: [Loan, Visit] }\n",
    },
    spec,
  ).auth as AuthIR;
  const route = generateApp(spec, { smithableVersion: "0.0.0", auth }).find(
    (f) => f.path === "src/routes/index.tsx",
  )?.content;
  expect(route).toContain(
    'title: ("$name" in row && typeof row.$name === "string" ? row.$name.trim() : "") || String(row.id)',
  );
  expect(route).toContain("title: titleOf(row.description) || String(row.id)");
});
