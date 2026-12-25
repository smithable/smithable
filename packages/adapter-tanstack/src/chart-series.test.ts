// Charts slice 3 (T2909, docs/design/dashboard-and-section-charts.md): bars split by a series,
// grouped or stacked. The kit's calculation and stack, the generated route, and what the drawing
// relies on for light and dark, narrow screens and reduced motion.
import { type AuthIR, type SpecIR, validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";
import { TEMPLATES } from "./templates.gen.js";

// The kit as the generated apps get it: template files, outside this package's build.
const kitPath: string = "../templates/src/kit/aggregate.ts";
type Bucket = { key: string; value: number | null; parts?: Record<string, number | null> };
type Aggregate = { measure: string; buckets: Bucket[]; records: number; series?: string[] };
type Series<R> = { of: (row: R) => unknown; values: readonly string[] };
type Grouping<R> =
  | { by: "period"; date: (row: R) => unknown; period: string; timeZone: string }
  | { by: "choice"; choice: (row: R) => unknown; values: readonly string[] };
const { aggregate, stack } = (await import(kitPath)) as {
  aggregate: <R>(
    rows: R[],
    measure: "count" | "sum" | "average",
    value: (row: R) => unknown,
    group: Grouping<R>,
    series?: Series<R>,
  ) => Aggregate;
  stack: (
    parts: Record<string, number | null>,
    order: readonly string[],
  ) => { key: string; from: number; to: number }[];
};

type Row = {
  day: string;
  kind: string | null;
  how: string | null;
  n: number | null;
  bench?: number;
};
const rows: Row[] = [
  { day: "2026-03-02", kind: "east", how: "drip", n: 2 },
  { day: "2026-03-10", kind: "east", how: "spin", n: 8 },
  { day: "2026-03-20", kind: "west", how: "spin", n: null },
  { day: "2026-01-15", kind: "west", how: "drip", n: -3 },
  { day: "2026-01-16", kind: "west", how: null, n: 100 },
];
const n = (r: Row) => r.n;
const how = { of: (r: Row) => r.how, values: ["spin", "drip", "soak"] };
const byKind = { by: "choice" as const, choice: (r: Row) => r.kind, values: ["west", "east"] };

test("a series splits each bucket: missing cells are 0 for a count or sum and empty for an average", () => {
  const counted = aggregate(rows, "count", () => 1, byKind, how);
  // In the choice's order, only the values some record has; the record with no series value is out.
  expect(counted.series).toEqual(["spin", "drip"]);
  expect(counted.records).toBe(4);
  expect(counted.buckets).toEqual([
    { key: "west", value: 2, parts: { spin: 1, drip: 1 } },
    { key: "east", value: 2, parts: { spin: 1, drip: 1 } },
  ]);
  const summed = aggregate(rows, "sum", n, byKind, how);
  expect(summed.buckets[0]).toEqual({ key: "west", value: -3, parts: { spin: 0, drip: -3 } });
  const averaged = aggregate(rows, "average", n, byKind, how);
  // West's spin record has no number: its cell is missing, not 0.
  expect(averaged.buckets[0]).toEqual({ key: "west", value: -3, parts: { spin: null, drip: -3 } });
  expect(averaged.buckets[1]).toEqual({ key: "east", value: 5, parts: { spin: 8, drip: 2 } });
  // By a date: the window's empty months are there, each series 0.
  const monthly = aggregate(
    rows,
    "count",
    () => 1,
    { by: "period", date: (r) => r.day, period: "month", timeZone: "UTC" },
    how,
  );
  expect(monthly.buckets.map((b) => [b.key, b.parts])).toEqual([
    ["2025-10", { spin: 0, drip: 0 }],
    ["2025-11", { spin: 0, drip: 0 }],
    ["2025-12", { spin: 0, drip: 0 }],
    ["2026-01", { spin: 0, drip: 1 }],
    ["2026-02", { spin: 0, drip: 0 }],
    ["2026-03", { spin: 2, drip: 1 }],
  ]);
  // Without a series, nothing changes.
  expect(aggregate(rows, "count", () => 1, byKind).buckets).toEqual([
    { key: "west", value: 3 },
    { key: "east", value: 2 },
  ]);
  expect(aggregate([], "count", () => 1, byKind, how)).toEqual({
    measure: "count",
    buckets: [],
    records: 0,
    series: [],
  });
});

test("a series value outside the window, or one the choice no longer has, is not named or counted", () => {
  const more: Row[] = [
    ...rows,
    // A year before the window: soak is seen only there.
    { day: "2025-03-01", kind: "east", how: "soak", n: 1 },
    // A value the choice no longer has.
    { day: "2026-03-05", kind: "east", how: "swirl", n: 1 },
  ];
  const monthly = aggregate(
    more,
    "count",
    () => 1,
    { by: "period", date: (r) => r.day, period: "month", timeZone: "UTC" },
    how,
  );
  expect(monthly.series).toEqual(["spin", "drip"]);
  // March's total is the sum of its parts: the retired value counts in neither.
  expect(monthly.buckets.at(-1)).toEqual({ key: "2026-03", value: 3, parts: { spin: 2, drip: 1 } });
  const byChoice = aggregate(more, "count", () => 1, byKind, how);
  expect(byChoice.buckets[1]).toEqual({
    key: "east",
    value: 3,
    parts: { spin: 1, drip: 1, soak: 1 },
  });
});

test("a row whose related record the viewer may not read counts nowhere", () => {
  // The route's map holds only the benches the viewer may read: bench 2 is denied.
  const readable = new Map([[1, "north"]]);
  const placed = rows.slice(0, 2).map((r, i) => ({ ...r, bench: i + 1 }));
  const zoned = aggregate(
    placed,
    "count",
    () => 1,
    { by: "choice", choice: (r) => readable.get(r.bench as number), values: ["north", "south"] },
    how,
  );
  expect(zoned).toEqual({
    measure: "count",
    buckets: [{ key: "north", value: 1, parts: { drip: 1 } }],
    records: 1,
    series: ["drip"],
  });
});

test("a stack puts the positive parts above zero and the negative ones below, in the series' order", () => {
  expect(
    stack({ a: 3, b: -2, c: 4, d: null, e: 0, f: -1 }, ["a", "b", "c", "d", "e", "f"]),
  ).toEqual([
    { key: "a", from: 0, to: 3 },
    { key: "b", from: 0, to: -2 },
    { key: "c", from: 3, to: 7 },
    { key: "f", from: -2, to: -3 },
  ]);
  expect(stack({}, ["a"])).toEqual([]);
});

const MODELS = `models:
  Bench: { fields: { code: string!, zone: north | south } }
  Sample: { fields: { label: string!, volume: decimal, receivedOn: date!, method: spin | drip | soak, bench: Bench } }
`;
function app(pages: string, signIn = "none") {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1\napp: { name: Lab }\n${MODELS}pages:\n${pages}  samples: { crud: Sample }\nnavigation:\n  main: [samples]\n`,
  });
  expect(ir.diagnostics.filter((d) => d.severity === "error").map((d) => d.message)).toEqual([]);
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text:
        signIn === "none"
          ? "smithableAuth: 0.1\nsignIn: none\n"
          : "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nroles: { admin: {} }\npublic: { pages: [home] }\n",
    },
    ir.ir as SpecIR,
  ).auth as AuthIR;
  const files = generateApp(ir.ir as SpecIR, { smithableVersion: "0.0.0", auth });
  return (path: string) => files.find((f) => f.path === path)?.content;
}

test("the route splits the buckets on the server and hands the chart its series and their labels", () => {
  const file = app(`  overview:
    dashboard:
      split: { sum: Sample.volume, by: receivedOn, series: method, view: stackedBar }
      zones: { count: Sample, by: bench.zone, series: method, view: groupedBar }
`);
  const route = file("src/routes/overview/index.tsx") ?? "";
  expect(route).toContain(
    'split: await sampleData.tally(viewer, { key: schema.samples.receivedOn, part: schema.samples.method, value: schema.samples.volume }).then((found) => chart(found, "sum", { by: "period", period: "month", timeZone: "UTC" }, ["spin", "drip", "soak"])),',
  );
  // By a related record's choice: the referred rows as the viewer may read them, or no chart.
  expect(route).toContain(
    '"count", { by: "choice", values: ["north", "south"] }, ["spin", "drip", "soak"]); }, (error) => { if (error instanceof AccessDenied) return null; throw error; })',
  );
  expect(route).toContain(
    '<Chart view="stackedBar" label="Split" kind="decimal" app={app} buckets={data.split.buckets} series={data.split.series} seriesLabels={Object.fromEntries((sampleUi.fields.find((f) => f.name === "method")?.choices ?? []).map((c) => [c.value, c.label]))} period="month" />',
  );
  expect(route).toContain('<Chart view="groupedBar" label="Zones" kind="int"');
  expect(file("src/kit/Chart.tsx")).toContain("function SplitBars(");
});

test("a landing page's split chart is left out for a visitor who may not read its model", () => {
  const file = app(
    `  home:
    route: /
    landing:
      hero: { button: samples }
      mix: { chart: { count: Sample, by: receivedOn, series: method, view: groupedBar } }
`,
    "email",
  );
  const route = file("src/routes/index.tsx") ?? "";
  expect(route).toContain('"mix": await sampleData.tally(viewer, { key: ');
  expect(route).toMatch(/"mix": .*\.catch\(denied\),\n/);
  expect(route).not.toContain("sampleData.list(");
  expect(route).toContain('{data.charts["mix"] && (');
});

test("the drawing takes its colors from the theme, wraps on a narrow screen and does not move", () => {
  const chart = TEMPLATES["src/kit/Chart.tsx"] ?? "";
  // Light and dark: every color is a theme token or a theme class, never a fixed one.
  expect(chart).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgb\(|hsl\(|oklch\(/);
  expect(chart).toContain("`var(--chart-$" + "{(i % 5) + 1})`");
  // A narrow screen: the drawing scales to its box, the legend wraps, the table scrolls.
  expect(chart).toContain('className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm"');
  expect(chart).toContain('className="mt-2 overflow-x-auto"');
  // Reduced motion: nothing is animated, so there is nothing to turn off.
  expect(chart).not.toMatch(/animate|transition|<animate/);
  // The numbers without hover or color: a header per series and a row per bucket.
  expect(chart).toContain('<th key={p.key} scope="col"');
});
