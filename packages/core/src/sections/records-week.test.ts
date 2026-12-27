import { expect, test } from "vitest";
import { applyOperation } from "../apply.js";
import { validateSpec } from "../spec.js";
import { datesBy, validateUx, weekBy } from "../ux.js";

const spec = `smithable: 0.1
app: { name: Truck }
models:
  Stop: { fields: { place: string!, day: date!, opens: datetime, closes: datetime, seats: int } }
  Note: { fields: { text: string! } }
pages:
  where:
    route: /
    landing:
      hero: {}
      stops: { records: Stop }
      notes: { records: Note }
  stops: { crud: Stop }
  notes: { crud: Note }
`;
const ir = validateSpec({ path: "smithable.yml", text: spec }).ir;
if (!ir) throw new Error("the truck does not read");
const read = (sections: string) =>
  validateUx(
    {
      path: "smithable.ux.yml",
      text: `smithableUx: 0.1\npages:\n  where:\n    sections: ${sections}\n`,
    },
    ir,
    [],
  );

test("a records section as a week: by a date field, said or the model's first (A 215)", () => {
  const stop = ir.models.find((m) => m.name === "Stop");
  if (!stop) throw new Error("no Stop");
  expect(weekBy(stop)?.name).toBe("day");
  expect(weekBy(stop, "opens")?.name).toBe("opens");
  expect(read("{ stops: { layout: week } }").diagnostics).toEqual([]);
  expect(read("{ stops: { layout: week, by: opens } }").ux?.pages.where?.looks?.stops?.by).toBe(
    "opens",
  );
  expect(read("{ stops: { layout: week, by: seats } }").diagnostics.map((d) => d.message)).toEqual([
    '"by" needs a date or date-time field of Stop: seats is not one.',
  ]);
  expect(read("{ notes: { layout: week } }").diagnostics.map((d) => d.message)).toEqual([
    "A week needs a date to place each record by; Note has none.",
  ]);
  expect(read("{ stops: { layout: list, by: day } }").diagnostics.map((d) => d.message)).toEqual([
    '"by" goes with layout: week or dates.',
  ]);
});

test("a week's by follows a renamed field", () => {
  const renamed = applyOperation(
    {
      spec,
      ux: "smithableUx: 0.1\npages:\n  where:\n    sections:\n      stops: { layout: week, by: opens }\n",
    },
    "renameField",
    { model: "Stop", from: "opens", to: "startsAt" },
  );
  if (!renamed.ok) throw new Error(renamed.message);
  expect(renamed.files.ux).toContain("by: startsAt");
});

test("a records section as dates: the date by type or by name, and its end from the line (T5630)", () => {
  const stop = ir.models.find((m) => m.name === "Stop");
  if (!stop) throw new Error("no Stop");
  const by = (look: Parameters<typeof datesBy>[1]) => {
    const read = datesBy(stop, look);
    return [read?.starts.name, read?.ends?.name];
  };
  expect(by({})).toEqual(["day", undefined]);
  expect(by({ by: "opens" })).toEqual(["opens", undefined]);
  expect(by({ by: "opens", line: ["opens", "closes"] })).toEqual(["opens", "closes"]);
  // Two other dates are a line, not this date's end.
  expect(by({ line: ["opens", "closes"] })).toEqual(["day", undefined]);
  expect(by({ by: "seats" })).toEqual([undefined, undefined]);
  expect(read("{ stops: { layout: dates, columns: 2, figure: seats } }").diagnostics).toEqual([]);
  expect(read("{ stops: { layout: dates, by: seats } }").diagnostics.map((d) => d.message)).toEqual(
    ['"by" needs a stored date or date-time field of Stop: seats is not one.'],
  );
  expect(read("{ notes: { layout: dates } }").diagnostics.map((d) => d.message)).toEqual([
    "Dates need a stored date to place each record by; Note has none.",
  ]);
});

test("dates refuse a computed end, which would end the record at its start (T5630)", () => {
  const fair = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Fairs }
models:
  Fair: { fields: { name: string!, day: date!, days: int!, last: { type: date, formula: 'DATEADD(day, days, "day")' } } }
pages:
  home: { route: /, landing: { hero: {}, fairs: { records: Fair } } }
  fairs: { crud: Fair }
`,
  }).ir;
  if (!fair) throw new Error("the fairs do not read");
  const said = (layout: string) =>
    validateUx(
      {
        path: "smithable.ux.yml",
        text: `smithableUx: 0.1\npages:\n  home:\n    sections: { fairs: { layout: ${layout}, line: [day, last] } }\n`,
      },
      fair,
      [],
    ).diagnostics.map((d) => d.message);
  expect(said("dates")).toEqual(['"line" of dates needs a stored end: last of Fair is computed.']);
  expect(said("list")).toEqual([]);
});
