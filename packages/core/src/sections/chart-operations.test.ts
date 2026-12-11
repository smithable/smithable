// Charts slice 4 (T2910, docs/design/dashboard-and-section-charts.md): the chart choices through
// operations, so Studio and the command line change them the same way. Names unlike any example's.
import { expect, test } from "vitest";
import { applyOperation } from "../apply.js";

const spec = (pages: string) => `smithable: 0.1
app: { name: Lab }
models:
  Sample:
    fields:
      label: string!
      volume: decimal
      receivedOn: date
      method: spin | drip | soak
pages:
${pages}  samples: { crud: Sample }
`;
const files = (pages: string) => ({ spec: spec(pages) });
const ok = (result: ReturnType<typeof applyOperation>) => {
  if (!result.ok) throw new Error(result.message);
  return result.files.spec;
};

test("addTile takes a view and a series; bar, the default, is not written", () => {
  const start = files("  overview:\n    dashboard:\n      n: { count: Sample }\n");
  const text = ok(
    applyOperation(start, "addTile", {
      page: "overview",
      tile: "mix",
      measure: "count",
      of: "Sample",
      by: "receivedOn",
      view: "stackedBar",
      series: "method",
    }),
  );
  expect(text).toMatch(
    /mix:\n {8}count: Sample\n {8}by: receivedOn\n {8}view: stackedBar\n {8}series: method\n/,
  );
  const bars = ok(
    applyOperation(start, "addTile", {
      page: "overview",
      tile: "bars",
      measure: "count",
      of: "Sample",
      by: "method",
      view: "bar",
    }),
  );
  expect(bars).toMatch(/bars:\n {8}count: Sample\n {8}by: method\n(?! {8}view)/);
  // The reader's own explanation refuses what cannot be drawn.
  expect(
    applyOperation(start, "addTile", {
      page: "overview",
      tile: "odd",
      measure: "count",
      of: "Sample",
      by: "receivedOn",
      view: "groupedBar",
    }),
  ).toMatchObject({
    ok: false,
    diagnostics: [
      expect.objectContaining({ message: expect.stringContaining('name it in "series"') }),
    ],
  });
});

test("setChart changes a tile's or a chart section's chart, and unsaid is the default", () => {
  const start = files(`  overview:
    dashboard:
      intake: { count: Sample, by: receivedOn, period: week }
  report:
    route: /report
    sections:
      shares: { chart: { sum: Sample.volume, by: method } }
`);
  const line = ok(
    applyOperation(start, "setChart", { page: "overview", chart: "intake", view: "line" }),
  );
  expect(line).toContain("intake: { count: Sample, by: receivedOn, period: week, view: line }");
  const split = ok(
    applyOperation({ spec: line }, "setChart", {
      page: "overview",
      chart: "intake",
      view: "groupedBar",
      series: "method",
      period: "none",
    }),
  );
  expect(split).toContain(
    "intake: { count: Sample, by: receivedOn, view: groupedBar, series: method }",
  );
  const back = ok(
    applyOperation({ spec: split }, "setChart", {
      page: "overview",
      chart: "intake",
      view: "bar",
      series: "none",
    }),
  );
  expect(back).toContain("intake: { count: Sample, by: receivedOn }");
  const donut = ok(
    applyOperation(start, "setChart", { page: "report", chart: "shares", view: "donut" }),
  );
  expect(donut).toContain("shares: { chart: { sum: Sample.volume, by: method, view: donut } }");
  // Refused with the reader's words, and nothing written.
  expect(
    applyOperation(start, "setChart", { page: "report", chart: "shares", view: "line" }),
  ).toMatchObject({
    ok: false,
    diagnostics: [
      expect.objectContaining({ message: expect.stringContaining("A line follows a date") }),
    ],
  });
  expect(
    applyOperation(start, "setChart", { page: "report", chart: "nope", view: "line" }),
  ).toMatchObject({
    ok: false,
    message: 'The report page has no chart named "nope": a tile with by, or a chart section.',
  });
  expect(applyOperation(start, "setChart", { page: "overview", chart: "intake" })).toMatchObject({
    ok: false,
    message: "Say what to change: by, period, view or series.",
  });
});

test("addChartSection puts a chart on a page of sections or a landing page, above the footer", () => {
  const start = files(`  report:
    route: /report
    sections:
      intro: { text: }
  welcome:
    route: /
    landing:
      hero:
      footer:
`);
  const report = ok(
    applyOperation(start, "addChartSection", {
      page: "report",
      section: "weekly",
      measure: "count",
      of: "Sample",
      by: "receivedOn",
      period: "week",
      view: "line",
      where: { method: "spin" },
    }),
  );
  expect(report).toMatch(
    /weekly:\n {8}chart:\n {10}count: Sample\n {10}by: receivedOn\n {10}period: week\n {10}view: line\n {10}where:\n {12}method: spin\n/,
  );
  const welcome = ok(
    applyOperation(start, "addChartSection", {
      page: "welcome",
      section: "mix",
      measure: "sum",
      of: "Sample.volume",
      by: "receivedOn",
      view: "stackedBar",
      series: "method",
    }),
  );
  // Last, above the footer.
  expect(welcome).toMatch(/hero:\n {6}mix:\n {8}chart:\n[\s\S]*\n {6}footer:/);
  const placed = ok(
    applyOperation(start, "addChartSection", {
      page: "report",
      section: "first",
      measure: "count",
      of: "Sample",
      by: "method",
      before: "intro",
    }),
  );
  expect(placed.indexOf("first:")).toBeLessThan(placed.indexOf("intro:"));
  expect(
    applyOperation(start, "addChartSection", {
      page: "report",
      section: "odd",
      measure: "average",
      of: "Sample.volume",
      by: "method",
      view: "pie",
    }),
  ).toMatchObject({
    ok: false,
    diagnostics: [expect.objectContaining({ message: expect.stringContaining("averages do not") })],
  });
  expect(
    applyOperation(start, "addChartSection", {
      page: "report",
      section: "intro",
      measure: "count",
      of: "Sample",
      by: "method",
    }),
  ).toMatchObject({ ok: false, message: 'The report page already has a section named "intro".' });
});

test("a chart section's title and its line are texts, in each language", () => {
  const start = {
    spec: spec(`  report:
    route: /report
    sections:
      weekly: { chart: { count: Sample, by: receivedOn } }
`),
    content: "smithableContent: 0.1\nlanguages: [sv]\n",
    translations: { sv: "smithableContent: 0.1\n" },
  };
  const titled = applyOperation(start, "setText", {
    path: ["pages", "report", "weekly", "title"],
    text: "Samples a week",
  });
  if (!titled.ok) throw new Error(titled.message);
  expect(titled.files.content).toContain("weekly:\n      title: Samples a week");
  const swedish = applyOperation(titled.files, "setText", {
    path: ["pages", "report", "weekly", "text"],
    text: "Prover per vecka",
    language: "sv",
  });
  expect(swedish).toMatchObject({ ok: true });
  expect(
    applyOperation(start, "setText", { path: ["pages", "report", "weekly", "button"], text: "Go" }),
  ).toMatchObject({ ok: false });
});

test("none is no series, even where a field is named none", () => {
  const text = spec("  overview:\n    dashboard:\n      n: { count: Sample }\n").replace(
    "      method: spin | drip | soak\n",
    "      method: spin | drip | soak\n      none: a | b\n",
  );
  const added = applyOperation({ spec: text }, "addTile", {
    page: "overview",
    tile: "plain",
    measure: "count",
    of: "Sample",
    by: "method",
    series: "none",
  });
  if (!added.ok) throw new Error(added.message);
  expect(added.files.spec).toMatch(/plain:\n {8}count: Sample\n {8}by: method\n(?! {8}series)/);
});
