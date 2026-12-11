// Charts slice 3 (T2909, docs/design/dashboard-and-section-charts.md): a second choice, `series`,
// splits each bar, side by side (groupedBar) or stacked (stackedBar). Names unlike any example's,
// so nothing is read from a name.
import { expect, test } from "vitest";
import { applyOperation } from "../apply.js";
import { validateSpec } from "../spec.js";

const spec = (pages: string) => `smithable: 0.1
app: { name: Lab }
models:
  Bench: { fields: { code: string!, zone: north | south } }
  Sample:
    fields:
      label: string!
      volume: decimal
      receivedOn: date
      method: spin | drip | soak
      grade: a | b | c | d | e | f
      bench: Bench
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
const tile = (t: string) => {
  const page = read(board(t)).ir?.pages.find((p) => p.id === "overview");
  return page?.pattern.kind === "dashboard" ? page.pattern.items[0] : undefined;
};

test("series splits each bar by a second choice, grouped or stacked, by a date or a choice", () => {
  expect(
    tile("{ sum: Sample.volume, by: receivedOn, series: method, view: groupedBar }"),
  ).toMatchObject({ kind: "chart", by: "receivedOn", series: "method", view: "groupedBar" });
  expect(tile("{ count: Sample, by: bench.zone, series: method, view: stackedBar }")).toMatchObject(
    { kind: "chart", series: "method", view: "stackedBar", choice: { reference: "bench" } },
  );
  // Averages side by side: each its own bar, nothing added up.
  expect(
    errors(board("{ average: Sample.volume, by: method, series: grade, view: groupedBar }")),
  ).toContain('"series" splits each bar 5 ways at most: grade has 6 values.');
  expect(
    errors(board("{ average: Sample.volume, by: receivedOn, series: method, view: groupedBar }")),
  ).toEqual([]);
  const sections = read(`  report:
    route: /report
    sections:
      split: { chart: { count: Sample, by: receivedOn, period: week, series: method, view: stackedBar } }
`).ir?.pages.find((p) => p.id === "report")?.sections;
  expect(sections?.[0]?.chart).toMatchObject({
    series: "method",
    view: "stackedBar",
    period: "week",
  });
});

test("a split that cannot be drawn is refused at the option that caused it", () => {
  expect(errors(board("{ count: Sample, by: receivedOn, view: groupedBar }"))).toEqual([
    'A groupedBar splits each bar by a second choice: name it in "series", as in series: <a choice field of Sample>.',
  ]);
  expect(errors(board("{ count: Sample, by: receivedOn, series: method }"))).toEqual([
    '"series" splits each bar by a second choice: it goes with "by" and view groupedBar or stackedBar.',
  ]);
  expect(errors(board("{ count: Sample, by: receivedOn, series: method, view: line }"))).toEqual([
    '"series" splits each bar by a second choice: a line draws one; view groupedBar or stackedBar.',
  ]);
  expect(errors(board("{ count: Sample, by: method, series: method, view: pie }"))).toEqual([
    '"series" splits each bar by a second choice: a pie draws one; view groupedBar or stackedBar.',
  ]);
  expect(
    errors(board("{ average: Sample.volume, by: receivedOn, series: method, view: stackedBar }")),
  ).toEqual([
    "Stacked bars add up, and averages do not: count or sum, or groupedBar to set averages side by side.",
  ]);
  expect(errors(board("{ count: Sample, by: method, series: method, view: groupedBar }"))).toEqual([
    '"series" splits each bar by another choice than "by": both are method.',
  ]);
  expect(
    errors(board("{ count: Sample, by: receivedOn, series: bench.zone, view: groupedBar }")),
  ).toEqual([
    '"series" is a choice field of Sample itself, not one reached through a reference: bench.zone.',
  ]);
  expect(
    errors(board("{ count: Sample, by: receivedOn, series: label, view: groupedBar }")),
  ).toEqual(['"series" needs a choice field: label is not one.']);
  expect(
    errors(board("{ count: Sample, by: receivedOn, series: methd, view: groupedBar }")),
  ).toEqual([expect.stringContaining('Sample has no field named "methd".')]);
  expect(errors(board("{ count: Sample, series: method, view: groupedBar }"))).toEqual([
    '"view" goes with "by": a single number or a list is not drawn.',
  ]);
  expect(errors(board("{ activity: changes, series: method }"))).toContain(
    '"series" does not apply to the latest changes.',
  );
  // A refused split leaves no half-drawn chart behind.
  expect(tile("{ count: Sample, by: receivedOn, series: label, view: groupedBar }")?.view).toBe(
    undefined,
  );
});

test("a tile and a chart section follow a renamed series, and refuse its removal", () => {
  const files = {
    spec: spec(`  overview:
    route: /
    dashboard:
      split: { count: Sample, by: receivedOn, series: method, view: stackedBar }
  report:
    route: /report
    sections:
      byBench: { chart: { sum: Sample.volume, by: bench.zone, series: method, view: groupedBar, where: { grade: a } } }
`),
  };
  const renamed = applyOperation(files, "renameField", {
    model: "Sample",
    from: "method",
    to: "process",
  });
  expect(renamed.ok).toBe(true);
  const text = renamed.ok ? renamed.files.spec : "";
  expect(text).toContain(
    "split: { count: Sample, by: receivedOn, series: process, view: stackedBar }",
  );
  expect(text).toContain("series: process, view: groupedBar");
  // A section chart follows its other fields too, as a tile always has.
  const zone = applyOperation(files, "renameField", { model: "Bench", from: "zone", to: "area" });
  expect(zone.ok && zone.files.spec).toContain("by: bench.area");
  const grade = applyOperation(files, "renameField", {
    model: "Sample",
    from: "grade",
    to: "rank",
  });
  expect(grade.ok && grade.files.spec).toContain("where: { rank: a }");
  expect(applyOperation(files, "removeField", { model: "Sample", field: "method" })).toMatchObject({
    ok: false,
    message: expect.stringContaining('The "split" tile of the overview page uses Sample.method'),
  });
  const onlySection = {
    spec: files.spec.replace(/ {6}split: .*\n/, "      n: { count: Sample }\n"),
  };
  expect(
    applyOperation(onlySection, "removeField", { model: "Sample", field: "method" }),
  ).toMatchObject({
    ok: false,
    message: expect.stringContaining(
      "The byBench section of the report page uses Sample.method; change or remove the section first.",
    ),
  });
});
