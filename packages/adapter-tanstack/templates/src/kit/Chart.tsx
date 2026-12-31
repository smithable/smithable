// Smithable app kit: line, pie, donut and split bar charts.
// Drawn as plain SVG, as the bars are (docs/design/dashboard-and-section-charts.md): no chart library.
// To change one, copy this file into src/custom/components/ and edit the copy.

import { useId } from "react";
import { Card } from "#/components/ui/card";
import { type Bucket, stack } from "./aggregate";
import { bucketName, ChartValues, chartTitle, formatNumber } from "./Dashboard";
import type { AppUi } from "./model";
import { w } from "./words";

type Kind = "money" | "int" | "decimal";
const color = (i: number) => `var(--chart-${(i % 5) + 1})`;
/** A series' second sign beside its color, shown where more contrast is asked for and in print:
 * none for the first, then lines rising, lines falling, dots and level lines, each a square
 * tile's strokes. */
const SIGNS = [
  null,
  { size: 8, width: 0.6, d: "M-1 1 1-1M0 8 8 0M7 9 9 7" },
  { size: 8, width: 0.6, d: "M-1 7 1 9M0 0 8 8M7-1 9 1" },
  { size: 6, width: 1.4, d: "M3 3h0", cap: "round" as const },
  { size: 6, width: 0.6, d: "M0 3h6" },
];
const SIGNED = "pointer-events-none hidden contrast-more:inline forced-colors:inline print:inline";
/** A thin line on a part's edge: its color with some of the text's, so it shows in light and dark. */
const edge = (slot: number, width = 1) => ({
  style: { stroke: `color-mix(in oklab, ${color(slot)} 65%, var(--foreground))` },
  strokeWidth: width,
  vectorEffect: "non-scaling-stroke",
});
/** A legend's square, inside its box by its edge. */
const SQUARE = { x: "4%", y: "4%", width: "92%", height: "92%", rx: 2 };
// The drawing's own units; the SVG scales to its box.
const W = 320;
const H = 160;
const PAD = 12;
/** Room under a line for its periods' names. */
const LABELS = 18;
/** Room for a line more, the year of the periods of another year. */
const YEARS = 12;
/** Characters narrower than most, in a common sans font at 10px: at most 6 units, or 8. */
const NARROW = /[a-ln-vx-z .,:;'"!?|()[\]\-_/]/;
const MIDDLE = /[A-LN-VX-Z0-9#&+=*$]/;
/** How wide a character of those 10-unit names can be, in the drawing's units: a little more than
 * a common sans font draws it, so a name measured by it never runs wider than measured. Any other
 * character (a dash, a symbol, another script's letter) counts as wide; an accented Latin letter
 * as its letter. */
const glyph = (c: string) => {
  const base = c.normalize("NFD")[0] ?? c;
  return NARROW.test(base) ? 6 : MIDDLE.test(base) ? 8 : 10;
};
export const textWidth = (text: string) => [...text].reduce((sum, c) => sum + glyph(c), 0);

/**
 * The names under a chart's marks, the marks `space` apart: each name in its own room around its
 * mark, inside the drawing, cut with an ellipsis to fit, so none overlaps the next or is clipped
 * at an edge. Each stays under its mark, moved only as far as an edge needs. When that room would
 * leave a name fewer than four characters, only every second (third...) name is shown, with that
 * much more room. Every full name stays in its mark's title and in the table.
 */
export function axisLabels(names: string[], x: (i: number) => number, space: number) {
  const step = Math.max(1, Math.ceil(textWidth("aaaa") / space));
  return names.flatMap((name, i) => {
    if (i % step !== 0) return [];
    const from = Math.max(x(i) - (space * step) / 2, 0);
    const to = Math.min(x(i) + (space * step) / 2, W);
    let text = name;
    if (textWidth(name) > to - from) {
      // The letters that fit beside the ellipsis, in one pass; with none, the ellipsis alone, or
      // no name where even that does not fit.
      let width = glyph("…");
      let kept = "";
      for (const c of name) {
        if (width + glyph(c) > to - from) break;
        width += glyph(c);
        kept += c;
      }
      text = kept ? `${kept}…` : glyph("…") <= to - from ? "…" : "";
    }
    if (!text) return [];
    const half = textWidth(text) / 2;
    return [{ i, at: Math.min(Math.max(x(i), from + half), to - half), text }];
  });
}

/** Where a value falls on a span of the drawing, 0 at its start. */
const scale = (value: number, max: number, span: number) => (max > 0 ? (value / max) * span : 0);

/**
 * A line over periods, or the shares of a choice's values as a pie or a donut. Each mark names
 * its number on hover (its title), and the exact numbers are always in a table under it, so the
 * chart reads without a pointer or color. Grouped or stacked bars split each bar by a series:
 * each series keeps its color and its sign from the choice's order, is named in a legend, and has
 * its own column in the table.
 */
export function Chart({
  view,
  label,
  kind,
  app,
  buckets,
  period,
  labels,
  series,
  seriesLabels,
  texts,
}: {
  view: "line" | "pie" | "donut" | "groupedBar" | "stackedBar";
  label: string;
  kind: Kind;
  app: AppUi;
  /** The buckets of the kit's aggregate; an average's bucket with no number is null. */
  buckets: Bucket[];
  /** A line's span; none for a pie's or a donut's. */
  period?: "week" | "month" | "quarter" | "year";
  /** A choice's values: each one's label. */
  labels?: Record<string, string>;
  /** Split bars: the series values some record has, in the choice's order. */
  series?: string[];
  /** Split bars: every value of the series' choice, in its order, with its label. */
  seriesLabels?: Record<string, string>;
  /** A chart section's: where its texts are kept, so its title is marked as one. */
  texts?: string;
}) {
  const title = (
    <h2 className="font-semibold" {...chartTitle(texts)}>
      {label}
    </h2>
  );
  if (view === "groupedBar" || view === "stackedBar") {
    const order = Object.keys(seriesLabels ?? {});
    const parts = (series ?? []).map((key) => ({
      key,
      name: seriesLabels?.[key] ?? key,
      // The same value keeps the same color however many others are shown.
      slot: order.includes(key) ? order.indexOf(key) : 0,
    }));
    const bars = buckets.map((b) => ({
      key: b.key,
      ...bucketName(b.key, period, labels, app.timeZone),
      parts: b.parts ?? {},
    }));
    const shown = (value: number | null) => formatNumber(kind, value, app);
    return (
      <Card data-kit="tile" data-chart={view} className="p-card">
        {title}
        {bars.length === 0 ||
        parts.length === 0 ||
        // An average with no number anywhere has nothing to draw; a real 0 does.
        bars.every((b) => parts.every((p) => (b.parts[p.key] ?? null) === null)) ? (
          <p className="mt-4 text-muted-foreground">{w.noActivityInPeriod}</p>
        ) : (
          <>
            <SplitBars bars={bars} parts={parts} stacked={view === "stackedBar"} shown={shown} />
            <details className="mt-4 text-sm">
              <summary className="cursor-pointer text-muted-foreground">{w.showValues}</summary>
              <div className="mt-2 overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr>
                      <td />
                      {parts.map((p) => (
                        <th key={p.key} scope="col" className="py-1 text-right font-normal">
                          {p.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {bars.map((b) => (
                      <tr key={b.key}>
                        <th scope="row" className="py-1 text-left font-normal">
                          {b.name}
                        </th>
                        {parts.map((p) => (
                          <td key={p.key} className="py-1 text-right tabular-nums">
                            {shown(b.parts[p.key] ?? null)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </>
        )}
      </Card>
    );
  }
  const rows = buckets.map((b) => ({
    key: b.key,
    ...bucketName(b.key, period, labels, app.timeZone),
    value: b.value,
  }));
  const shown = (value: number | null) => formatNumber(kind, value, app);
  // A pie draws shares of a positive whole: a negative number, or nothing at all, has none.
  const total = rows.reduce((sum, r) => sum + (r.value ?? 0), 0);
  const shares = total > 0 && rows.every((r) => (r.value ?? 0) >= 0);
  const slices = shares && view !== "line" ? rows.filter((r) => (r.value ?? 0) > 0) : [];
  const crowded = slices.length > 5;
  return (
    <Card data-kit="tile" data-chart={view} className="p-card">
      {title}
      {rows.length === 0 ? (
        <p className="mt-4 text-muted-foreground">{w.noActivityInPeriod}</p>
      ) : (
        <>
          {view === "line" ? (
            <LineMarks rows={rows} shown={shown} />
          ) : shares && !crowded ? (
            <Shares rows={slices} total={total} donut={view === "donut"} shown={shown} />
          ) : (
            <p className="mt-4 text-muted-foreground">{crowded ? w.tooManySlices : w.noShares}</p>
          )}
          <ChartValues rows={rows} shown={shown} open={crowded} />
        </>
      )}
    </Card>
  );
}

/** The names under a drawing's marks, and on a line under them the year of those of another year. */
function AxisNames({
  names,
  x,
  space,
}: {
  names: Named[];
  x: (i: number) => number;
  space: number;
}) {
  return [names.map((n) => n.short), names.map((n) => n.year ?? "")].map((line, row) =>
    axisLabels(line, x, space).map((l) => (
      <text
        key={`${names[l.i]?.key}-${row}`}
        aria-hidden
        x={l.at}
        y={H + LABELS - 4 + row * YEARS}
        textAnchor="middle"
        className="fill-muted-foreground text-[10px]"
      >
        {l.text}
      </text>
    )),
  );
}

type Named = { key: string; name: string; short: string; year?: string };
type Row = Named & { value: number | null };

/** The line: a point per period, broken where a period has no number, its names under it; below
 * zero too, with the zero line drawn. */
function LineMarks({ rows, shown }: { rows: Row[]; shown: (v: number | null) => string }) {
  const values = rows.map((r) => r.value ?? 0);
  const low = Math.min(...values, 0);
  const high = Math.max(...values, 0);
  const x = (i: number) =>
    PAD + (rows.length > 1 ? scale(i, rows.length - 1, W - 2 * PAD) : (W - 2 * PAD) / 2);
  const y = (v: number) => H - PAD - scale(v - low, high - low, H - 2 * PAD);
  let d = "";
  let moved = false;
  rows.forEach((r, i) => {
    if (r.value === null) moved = false;
    else {
      d += `${moved ? "L" : "M"}${x(i).toFixed(1)} ${y(r.value).toFixed(1)}`;
      moved = true;
    }
  });
  return (
    <div className="mt-6">
      <svg
        viewBox={`0 0 ${W} ${H + LABELS + (rows.some((r) => r.year) ? YEARS : 0)}`}
        className="w-full"
        role="img"
        aria-label={rows.map((r) => `${r.name}: ${shown(r.value)}`).join(", ")}
      >
        <line x1={PAD} x2={W - PAD} y1={y(0)} y2={y(0)} className="stroke-border" />
        <path d={d} fill="none" stroke={color(0)} strokeWidth={2} strokeLinejoin="round" />
        {rows.map((r, i) =>
          r.value === null ? null : (
            <circle key={r.key} cx={x(i)} cy={y(r.value)} r={3.5} fill={color(0)}>
              <title>{`${r.name}: ${shown(r.value)}`}</title>
            </circle>
          ),
        )}
        {/* Each period's name under its own point, whatever the card's width. */}
        <AxisNames
          names={rows}
          x={x}
          space={rows.length > 1 ? (W - 2 * PAD) / (rows.length - 1) : W - 2 * PAD}
        />
      </svg>
    </div>
  );
}

type Part = { key: string; name: string; slot: number };
type SplitBar = Named & { parts: Record<string, number | null> };

/**
 * Bars split by a series: side by side, one bar a value (a 0, or an average with no number,
 * leaves its place empty), or stacked, the positive parts above zero and the negative ones below, with the
 * zero line drawn. Each part names its bucket, series and number on hover. A series is told by its
 * color, and by its sign too where signs show, the same on its bars and in the legend.
 */
function SplitBars({
  bars,
  parts,
  stacked,
  shown,
}: {
  bars: SplitBar[];
  parts: Part[];
  stacked: boolean;
  shown: (v: number | null) => string;
}) {
  const order = parts.map((p) => p.key);
  const pieces = bars.map((b) =>
    stacked
      ? stack(b.parts, order)
      : order.flatMap((key) => {
          // A 0 or a missing number draws nothing; the table still says which it is.
          const v = b.parts[key];
          return v ? [{ key, from: 0, to: v }] : [];
        }),
  );
  const ends = pieces.flat().flatMap((p) => [p.from, p.to]);
  const low = Math.min(...ends, 0);
  const high = Math.max(...ends, 0);
  const y = (v: number) => H - PAD - scale(v - low, high - low, H - 2 * PAD);
  const band = (W - 2 * PAD) / bars.length;
  const gap = band * 0.2;
  const slot = stacked ? band - gap : (band - gap) / parts.length;
  // Bars side by side have a unit of air, so their edges stay apart; less where the bars are
  // thinner than a few units.
  const air = stacked ? 0 : Math.min(1, slot / 4);
  const width = slot - air;
  const slotOf = new Map(parts.map((p) => [p.key, p]));
  // Its own patterns, apart from another chart's on the page.
  const id = useId();
  // Where a bar's tiles start: at its top, and across so that its dots are whole or centred.
  const start = (size: number) =>
    (width - (Math.max(0, Math.floor((width - 1.4) / size)) + 1) * size) / 2;
  return (
    <>
      <div className="mt-6">
        <svg
          viewBox={`0 0 ${W} ${H + LABELS + (bars.some((b) => b.year) ? YEARS : 0)}`}
          className="w-full"
          role="img"
          aria-label={bars
            .map(
              (b) =>
                `${b.name}: ${parts.map((p) => `${p.name} ${shown(b.parts[p.key] ?? null)}`).join(", ")}`,
            )
            .join("; ")}
        >
          <defs>
            {parts.map((p) => {
              const sign = SIGNS[p.slot];
              return sign ? (
                <pattern
                  key={p.key}
                  id={`${id}-${p.slot}`}
                  width={sign.size}
                  height={sign.size}
                  patternUnits="userSpaceOnUse"
                >
                  <path
                    d={sign.d}
                    className="stroke-card"
                    strokeWidth={sign.width}
                    strokeLinecap={sign.cap}
                  />
                </pattern>
              ) : null;
            })}
          </defs>
          {bars.map((b, i) =>
            (pieces[i] ?? []).map((piece) => {
              const part = slotOf.get(piece.key);
              const slotted = part?.slot ?? 0;
              const at = stacked ? 0 : order.indexOf(piece.key) * slot + air / 2;
              const x = PAD + i * band + gap / 2 + at;
              const top = Math.min(y(piece.from), y(piece.to));
              const box = { width, height: Math.abs(y(piece.to) - y(piece.from)) };
              const line = edge(slotted, Math.min(1, width / 4));
              const sign = SIGNS[slotted];
              return (
                <g key={`${b.key}-${piece.key}`}>
                  <rect x={x} y={top} {...box} {...line} fill={color(slotted)}>
                    <title>{`${b.name}, ${part?.name ?? piece.key}: ${shown(b.parts[piece.key] ?? null)}`}</title>
                  </rect>
                  {sign && (
                    <rect
                      x={-start(sign.size)}
                      {...box}
                      {...line}
                      transform={`translate(${x + start(sign.size)} ${top})`}
                      fill={`url(#${id}-${slotted})`}
                      className={SIGNED}
                    />
                  )}
                </g>
              );
            }),
          )}
          <line x1={PAD} x2={W - PAD} y1={y(0)} y2={y(0)} className="stroke-border" />
          <AxisNames names={bars} x={(i) => PAD + i * band + band / 2} space={band} />
        </svg>
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {parts.map((p) => (
          <li key={p.key} className="flex items-center gap-2">
            <svg aria-hidden className="size-3 shrink-0">
              <rect {...SQUARE} {...edge(p.slot)} fill={color(p.slot)} />
              {SIGNS[p.slot] && (
                <rect
                  {...SQUARE}
                  {...edge(p.slot)}
                  fill={`url(#${id}-${p.slot})`}
                  className={SIGNED}
                />
              )}
            </svg>
            {p.name}
          </li>
        ))}
      </ul>
    </>
  );
}

/** A point on a ring. Rounding keeps the SVG stable between the server and the browser. */
function ringPoint(radius: number, share: number): string {
  const angle = ((share % 100) / 100) * (2 * Math.PI);
  const rounded = (coordinate: number) => Number(coordinate.toFixed(6));
  return `${rounded(50 + radius * Math.cos(angle))} ${rounded(50 + radius * Math.sin(angle))}`;
}

/** Adjacent sectors share endpoints. Fills avoid the joins of thick dashed circle strokes. */
function sectorPath(start: number, end: number, outer: number, inner: number): string {
  const large = end - start > 50 ? 1 : 0;
  const edge = `L ${ringPoint(outer, start)} A ${outer} ${outer} 0 ${large} 1 ${ringPoint(outer, end)}`;
  return inner
    ? `M ${ringPoint(inner, start)} ${edge} L ${ringPoint(inner, end)} A ${inner} ${inner} 0 ${large} 0 ${ringPoint(inner, start)} Z`
    : `M 50 50 ${edge} Z`;
}

/** The smallest share, in percent, that gets a mark. A smaller one is far below a pixel, and beside
 * it the large sector's two ends can round to one point, which draws nothing. */
const DRAWN = 0.001;

/** A pie or a donut: one filled sector per share, with its color, name and number in the key. A
 * share too small to draw has no mark, only its place in the key. */
function Shares({
  rows,
  total,
  donut,
  shown,
}: {
  rows: Row[];
  total: number;
  donut: boolean;
  shown: (v: number | null) => string;
}) {
  const r = donut ? 36 : 25;
  const width = donut ? 24 : 50;
  const outer = r + width / 2;
  const inner = r - width / 2;
  let start = 0;
  const arcs = rows.map((row, i) => {
    const share = scale(row.value ?? 0, total, 100);
    const arc = { row, i, share, start };
    start += share;
    return arc;
  });
  // The first drawn slice starts at 0, taking in any left out before it, so the ring closes.
  const drawn = arcs
    .filter((a) => a.share >= DRAWN)
    .map((a, n) => (n === 0 ? { ...a, start: 0 } : a));
  return (
    <div className="mt-6 flex flex-wrap items-center gap-6">
      <svg
        viewBox="0 0 100 100"
        className="size-40 shrink-0 -rotate-90"
        role="img"
        aria-label={arcs.map((a) => `${a.row.name}: ${shown(a.row.value)}`).join(", ")}
      >
        {drawn.map((a, n) => {
          const title = <title>{`${a.row.name}: ${shown(a.row.value)}`}</title>;
          return drawn.length === 1 ? (
            <circle
              key={a.row.key}
              cx={50}
              cy={50}
              r={donut ? r : outer}
              fill={donut ? "none" : color(a.i)}
              stroke={donut ? color(a.i) : undefined}
              strokeWidth={donut ? width : undefined}
            >
              {title}
            </circle>
          ) : (
            <path
              key={a.row.key}
              d={sectorPath(a.start, drawn[n + 1]?.start ?? 100, outer, inner)}
              fill={color(a.i)}
            >
              {title}
            </path>
          );
        })}
        {/* In the card's color, across the ring where each share starts. Turned into place, not
            computed by sine and cosine, so the server and every browser write the same numbers. */}
        {drawn.length > 1 &&
          drawn.map((a, n) => (
            <line
              key={a.row.key}
              x1={50 + inner}
              x2={50 + outer}
              y1={50}
              y2={50}
              transform={`rotate(${a.start * 3.6} 50 50)`}
              className="stroke-card"
              // Narrower beside a small share, which two full lines would cover: at most half of
              // the smaller neighbour's arc, measured halfway across the ring.
              strokeWidth={Math.min(
                1.5,
                (Math.PI * r * Math.min(a.share, (drawn.at(n - 1) ?? a).share)) / 100,
              )}
            />
          ))}
      </svg>
      <ul aria-hidden className="space-y-1 text-sm">
        {arcs.map((a) => (
          <li key={a.row.key} className="flex items-center gap-2">
            <span className="size-3 shrink-0 rounded-sm" style={{ background: color(a.i) }} />
            <span className="min-w-0 wrap-anywhere">{a.row.name}</span>
            <span className="ml-auto shrink-0 pl-2 tabular-nums">{shown(a.row.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
