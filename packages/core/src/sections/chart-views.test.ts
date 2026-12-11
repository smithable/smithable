import { expect, test } from "vitest";
import { validateSpec } from "../spec.js";

// Names unlike any example's, so nothing is read from a name (docs/design/dashboard-and-section-charts.md).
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
${pages}
  samples: { crud: Sample }
`;
const read = (pages: string) => validateSpec({ path: "smithable.yml", text: spec(pages) });
const errors = (pages: string) =>
  read(pages)
    .diagnostics.filter((d) => d.severity === "error")
    .map((d) => d.message);
const board = (tile: string) => `  overview:\n    route: /\n    dashboard:\n      t: ${tile}\n`;

test("a tile's view draws its chart: bars unless said, a line over dates, a pie or donut over a choice", () => {
  const items = (pages: string) => {
    const page = read(pages).ir?.pages.find((p) => p.id === "overview");
    return page?.pattern.kind === "dashboard" ? page.pattern.items : [];
  };
  expect(
    items(board("{ count: Sample, by: receivedOn, period: week, view: line }"))[0],
  ).toMatchObject({ kind: "chart", by: "receivedOn", period: "week", view: "line" });
  expect(items(board("{ sum: Sample.volume, by: method, view: donut }"))[0]).toMatchObject({
    kind: "chart",
    measure: "sum",
    view: "donut",
  });
  // Bars are the default: said or not, the tile is the same.
  expect(items(board("{ count: Sample, by: method, view: bar }"))[0]?.view).toBeUndefined();
  expect(errors(board("{ count: Sample, by: method, view: pie }"))).toEqual([]);
});

test("a view that cannot draw its numbers is refused at the view", () => {
  expect(errors(board("{ count: Sample, by: method, view: line }"))).toEqual([
    'A line follows a date: "by" method is a choice, whose values have no order in time; bar, pie or donut show it.',
  ]);
  expect(errors(board("{ count: Sample, by: receivedOn, view: pie }"))).toEqual([
    'A pie shares a whole among a choice\'s values: "by" receivedOn is a date; bar or line show it.',
  ]);
  expect(errors(board("{ average: Sample.volume, by: method, view: donut }"))).toEqual([
    "A donut's slices add up to a whole, and averages do not: count or sum, or bar.",
  ]);
  expect(errors(board("{ count: Sample, view: line }"))).toEqual([
    '"view" goes with "by": a single number or a list is not drawn.',
  ]);
  expect(errors(board("{ count: Sample, by: method, view: area }"))).toEqual([
    '"view" is bar, line, pie, donut, groupedBar or stackedBar.',
  ]);
});

test("a chart section takes a dashboard chart's options, on a page of sections and a landing page", () => {
  const sections = (pages: string, id: string) =>
    read(pages).ir?.pages.find((p) => p.id === id)?.sections ?? [];
  const page = `  report:
    route: /report
    sections:
      intro: { text: }
      weekly:
        chart: { count: Sample, by: receivedOn, period: week, view: line, where: { method: spin } }
  welcome:
    route: /
    landing:
      hero:
      shares:
        chart: { sum: Sample.volume, by: method, view: pie }
`;
  expect(errors(page)).toEqual([]);
  expect(sections(page, "report")[1]).toEqual({
    name: "weekly",
    kind: "chart",
    chart: {
      name: "weekly",
      kind: "chart",
      model: "Sample",
      measure: "count",
      by: "receivedOn",
      period: "week",
      view: "line",
      where: { method: "spin" },
    },
  });
  expect(sections(page, "welcome")[1]).toMatchObject({
    kind: "chart",
    chart: { measure: "sum", field: "volume", choice: { model: "Sample", field: "method" } },
  });
});

test("a chart section draws a measure by something, and keeps its options inside chart", () => {
  const section = (chart: string, more = "") =>
    `  report:\n    route: /report\n    sections:\n      s: { chart: ${chart}${more} }\n`;
  // Refused, the section is not there: the page says it has none.
  expect(errors(section("{ count: Sample }"))).toEqual([
    'Page "report" has no sections; a page of sections needs at least one, like "story: { text: }" or "team: { records: Instructor }".',
    '"chart" in section "s" of page "report" needs a count, sum or average with "by", as in { count: Order, by: placedOn }.',
  ]);
  expect(errors(section("{ list: Sample, by: method }"))).toContain(
    '"by" makes a chart; a list has no bars.',
  );
  expect(errors(section("{ count: Sample, by: method }", ", limit: 3"))).toEqual([
    `A chart section's options are inside "chart"; its title is in smithable.content.yml.`,
  ]);
  expect(errors(section("{ count: Sample, by: method }", ", records: Sample"))).not.toEqual([]);
});

test("the latest changes and a query's records take no view", () => {
  expect(errors(board("{ activity: changes, view: pie }"))).toContain(
    `"view" does not apply to the latest changes.`,
  );
  expect(errors(board("{ query: picked, view: line }"))).toEqual(
    expect.arrayContaining([expect.stringContaining(`"view" does not apply to a query`)]),
  );
});
