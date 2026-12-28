// Charts slice 4 (T2910, docs/design/dashboard-and-section-charts.md): the chart choices made
// through the operations Studio and the command line share, on two schemas named unlike each
// other: a line in a section of one, a donut over a choice on a dashboard of the other.
import {
  type AuthIR,
  applyOperation,
  type ProjectFiles,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

const AUTH = "smithableAuth: 0.1\nsignIn: none\n";

function made(files: ProjectFiles, steps: [string, Record<string, unknown>][]) {
  let now = files;
  for (const [name, args] of steps) {
    const result = applyOperation(now, name, args);
    if (!result.ok) throw new Error(`${name}: ${result.message}`);
    now = result.files;
  }
  const ir = validateSpec({ path: "smithable.yml", text: now.spec }).ir as SpecIR;
  const auth = validateAuth({ path: "smithable.auth.yml", text: AUTH }, ir).auth as AuthIR;
  const app = generateApp(ir, { smithableVersion: "0.0.0", auth });
  return {
    spec: now.spec,
    file: (path: string) => app.find((f) => f.path === path)?.content ?? "",
  };
}

test("a line in a section of one schema, made with addChartSection and setChart", () => {
  const { spec, file } = made(
    {
      spec: `smithable: 0.1
app: { name: Greenhouse }
models:
  Harvest:
    fields: { crop: string!, pickedOn: date!, weight: decimal, bed: north | south }
pages:
  harvests: { crud: Harvest }
  season:
    route: /season
    sections:
      notes: { text: }
`,
      auth: AUTH,
    },
    [
      [
        "addChartSection",
        { page: "season", section: "yield", measure: "sum", of: "Harvest.weight", by: "pickedOn" },
      ],
      ["setChart", { page: "season", chart: "yield", view: "line", period: "week" }],
    ],
  );
  expect(spec).toContain(
    "    yield:\n        chart:\n          sum: Harvest.weight\n          by: pickedOn\n",
  );
  expect(spec).toMatch(/view: line/);
  const route = file("src/routes/season/index.tsx");
  expect(route).toContain('<Chart view="line" label="Yield" kind="decimal"');
  expect(route).toContain('texts="pages.season.yield"');
  expect(route).toContain('period="week"');
});

test("a donut over a choice on a dashboard of another schema, made with addTile", () => {
  const { spec, file } = made(
    {
      spec: `smithable: 0.1
app: { name: Ferry }
models:
  Crossing:
    fields: { departsAt: date!, deck: car | foot | bike, fare: money }
pages:
  crossings: { crud: Crossing }
`,
      auth: AUTH,
    },
    [
      [
        "addTile",
        {
          page: "desk",
          tile: "decks",
          measure: "count",
          of: "Crossing",
          by: "deck",
          view: "donut",
        },
      ],
    ],
  );
  expect(spec).toContain(
    "decks:\n        count: Crossing\n        by: deck\n        view: donut\n",
  );
  const route = file("src/routes/desk/index.tsx");
  expect(route).toContain('<Chart view="donut" label="Decks"');
  // A tile is not a section: its title is the tile's label, not marked as a section's text.
  expect(route).not.toContain("texts=");
});
