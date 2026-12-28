// Charts slice 2 (T2908, docs/design/dashboard-and-section-charts.md): a chart in a section of a
// page of sections and of a landing page, worked out on the server over the rows the viewer may
// read; lines, pies and donuts drawn by the chart kit, only in apps that draw one.
import { type AuthIR, type SpecIR, validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

const MODELS = `models:
  Sample: { fields: { label: string!, volume: decimal, receivedOn: date!, method: spin | drip | soak } }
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

test("a page of sections draws its chart from numbers the server works out", () => {
  const file = app(`  report:
    sections:
      intake: { chart: { count: Sample, by: receivedOn, view: line } }
      methods: { chart: { sum: Sample.volume, by: method, view: donut } }
`);
  const route = file("src/routes/report/index.tsx") ?? "";
  // One read of the model, as the viewer may read it, and only the buckets sent to the page.
  expect(route).toContain("const getReportCharts = createServerFn().handler(async () => {");
  // Added up in the query, no record read.
  expect(route).not.toContain("sampleData.list(");
  expect(route).toContain(
    '"intake": await sampleData.tally(viewer, { key: schema.samples.receivedOn }).then((found) => chart(found, "count", { by: "period", period: "month", timeZone: "UTC" })).catch(denied),',
  );
  expect(route).toContain(
    '"methods": await sampleData.tally(viewer, { key: schema.samples.method, value: schema.samples.volume }).then((found) => chart(found, "sum", { by: "choice", values: ["spin", "drip", "soak"] })).catch(denied),',
  );
  expect(route).toContain("charts: await getReportCharts() }),");
  // Under a key of their own: a chart's name never meets another section's rows.
  expect(route).not.toContain("...charts");
  expect(route).toContain('{data.charts["intake"] && (');
  expect(route).toContain(
    '<Chart view="line" label="Intake" kind="int" app={app} buckets={data.charts["intake"].buckets} period="month" texts="pages.report.intake" />',
  );
  expect(route).toContain(
    '<Chart view="donut" label="Methods" kind="decimal" app={app} buckets={data.charts["methods"].buckets}',
  );
  expect(route).not.toContain("listSamples");
  // The chart kit comes with the app that draws one.
  expect(file("src/kit/Chart.tsx")).toContain("export function Chart(");
  // Drawn as the kit's own SVG: no chart library in the app (Fable, 2026-12-10, T2908).
  expect(file("src/kit/Chart.tsx")).not.toMatch(/from "recharts"/);
  expect(JSON.parse(file("package.json") ?? "{}").dependencies.recharts).toBeUndefined();
});

test("a landing page's chart is left out for a visitor who may not read its model", () => {
  const file = app(
    `  home:
    route: /
    landing:
      hero: { button: samples }
      shares: { chart: { count: Sample, by: method, view: pie } }
`,
    "email",
  );
  const route = file("src/routes/index.tsx") ?? "";
  expect(route).toContain("if (error instanceof AccessDenied) return null;");
  expect(route).toContain('{data.charts["shares"] && (');
  expect(route).toContain('<Chart view="pie" label="Shares" kind="int"');
});

test("bars stay the dashboard's own, and an app with no line, pie or donut gets no chart kit", () => {
  const file = app(`  report:
    sections:
      intake: { chart: { count: Sample, by: receivedOn } }
`);
  const route = file("src/routes/report/index.tsx") ?? "";
  expect(route).toContain(
    '<BarChart label="Intake" kind="int" app={app} bars={data.charts["intake"].buckets} period="month" texts="pages.report.intake" />',
  );
  expect(file("src/kit/Dashboard.tsx")).toBeDefined();
  expect(file("src/kit/Chart.tsx")).toBeUndefined();
});

test("a dashboard tile takes a view; one without draws bars as before", () => {
  const file = app(`  overview:
    dashboard:
      intake: { count: Sample, by: receivedOn, view: line }
      methods: { count: Sample, by: method }
`);
  const route = file("src/routes/overview/index.tsx") ?? "";
  expect(route).toContain(
    '<Chart view="line" label="Intake" kind="int" app={app} buckets={data.intake.buckets} period="month" />',
  );
  expect(route).toContain("<BarChart");
  expect(file("src/kit/Chart.tsx")).toBeDefined();
});

test("a dashboard and a section draw signed bars and shares with the same kit", () => {
  const file = app(`  overview:
    dashboard:
      volume: { sum: Sample.volume, by: method }
      shares: { sum: Sample.volume, by: method, view: pie }
  report:
    sections:
      volume: { chart: { sum: Sample.volume, by: method } }
      shares: { chart: { sum: Sample.volume, by: method, view: donut } }
`);
  const dashboard = file("src/routes/overview/index.tsx");
  const section = file("src/routes/report/index.tsx");
  expect(dashboard).toContain(
    '<BarChart label="Volume" kind="decimal" app={app} bars={data.volume.buckets}',
  );
  expect(dashboard).toContain(
    '<Chart view="pie" label="Shares" kind="decimal" app={app} buckets={data.shares.buckets}',
  );
  expect(section).toContain(
    '<BarChart label="Volume" kind="decimal" app={app} bars={data.charts["volume"].buckets}',
  );
  expect(section).toContain(
    '<Chart view="donut" label="Shares" kind="decimal" app={app} buckets={data.charts["shares"].buckets}',
  );
});

test("a chart beside a kind's own page is refused", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1\napp: { name: Lab }\n${MODELS}pages:\n  samples:\n    crud: Sample\n    sections:\n      intake: { chart: { count: Sample, by: receivedOn } }\nnavigation:\n  main: [samples]\n`,
  });
  expect(ir.diagnostics.filter((d) => d.severity === "error").map((d) => d.message)).toEqual([
    '"intake" of page "samples" is a chart: charts go on a page of sections or a landing page; beside a crud page, add the chart to a dashboard.',
  ]);
});
