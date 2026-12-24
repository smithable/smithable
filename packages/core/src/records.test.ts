import { expect, test } from "vitest";
import { validateContent } from "./content.js";
import { guarded } from "./csv.js";
import { parseCsv, readRecords } from "./records.js";
import { validateSpec } from "./spec.js";

const ir = validateSpec({
  path: "smithable.yml",
  text: `smithable: 0.1
app: { name: CRM }
models:
  Customer:
    fields: { name: string!, segment: smallBusiness | enterprise, creditLimit: money, active: bool = true, since: date, logo: picture }
  Order:
    fields: { number: string!, customer: Customer!, total: money!, placedAt: datetime }
pages:
  customers: { crud: Customer }
`,
}).ir;
if (!ir) throw new Error("invalid");
const customer = ir.models.find((m) => m.name === "Customer");
const order = ir.models.find((m) => m.name === "Order");
if (!customer || !order) throw new Error("no models");
const content = validateContent(
  {
    path: "smithable.content.yml",
    text: "smithableContent: 0.1\nmodels:\n  Customer:\n    fields:\n      creditLimit: { label: Credit line }\n",
  },
  ir,
).content;

test("CSV: quotes, doubled quotes, line breaks in quotes, a semicolon file, blank lines", () => {
  expect(parseCsv('a,b\n"x, y","say ""hi"""\n"two\nlines",3\n\n')).toEqual([
    ["a", "b"],
    ["x, y", 'say "hi"'],
    ["two\nlines", "3"],
  ]);
  expect(parseCsv("﻿name;total\r\nA;12,50\r\n")).toEqual([
    ["name", "total"],
    ["A", "12,50"],
  ]);
});

test("columns by name, label or map; values converted as samples are; unknown columns left out", () => {
  const read = readRecords(
    'Name,Segment,Credit line,Active,Since,Notes\nNordic Timber,Enterprise,"1 200,50",no,2026-01-05,keep\nSkerry,smallBusiness,,,,\n',
    customer,
    content,
  );
  expect(read.refusals).toEqual([]);
  expect(read.ignored).toEqual(["Notes"]);
  expect(read.columns.map((c) => c.field)).toEqual([
    "name",
    "segment",
    "creditLimit",
    "active",
    "since",
  ]);
  expect(read.rows).toEqual([
    {
      name: "Nordic Timber",
      segment: "enterprise",
      creditLimit: 120050,
      active: false,
      since: "2026-01-05",
    },
    // An empty cell with a default keeps the default; one without is no value.
    { name: "Skerry", segment: "smallBusiness", creditLimit: null, since: null },
  ]);
  expect(readRecords("Company\nAcme\n", customer, content, { Company: "name" }).rows).toEqual([
    { name: "Acme" },
  ]);
});

test("every refusal with its line and column; references as titles for the host", () => {
  const bad = readRecords(
    "Number,Customer,Total,Placed at\nORD-1,Nordic Timber,lots,2026-10-05 08:00\n,Skerry,10,\n",
    order,
  );
  expect(bad.rows[0]).toEqual({
    number: "ORD-1",
    customer: { title: "Nordic Timber" },
    placedAt: "2026-10-05T08:00",
  });
  expect(bad.refusals).toEqual([
    { line: 2, column: "Total", message: '"lots" is not an amount, like 12.50.' },
    { line: 3, column: "Number", message: '"number" is required.' },
  ]);
  // A required field no column fills, a picture column, two columns for one field.
  expect(readRecords("Logo,Name,name\nx,A,B\n", customer).refusals.map((r) => r.message)).toEqual([
    '"logo" cannot be imported: pictures and calculated fields are not imported.',
    'Two columns fill "name".',
  ]);
  expect(readRecords("Segment\nenterprise\n", customer).refusals[0]?.message).toBe(
    'No column fills "name", which every customer needs.',
  );
});

test("only a date with an exact TODAY() default takes the supplied import day", () => {
  const { ir: spec, diagnostics } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Inventory }
models:
  Item:
    fields:
      name: string!
      addedOn: date! = TODAY()
      dueOn: date! = DATEADD(TODAY(), 1, "day")
`,
  });
  const model = spec?.models[0];
  if (!model) throw new Error(JSON.stringify(diagnostics));

  const missing = readRecords("name,addedOn\nRack,\n", model, undefined, {}, "2026-12-04");
  expect(missing.rows).toEqual([{ name: "Rack", addedOn: "2026-12-04" }]);
  expect(missing.refusals).toEqual([
    { line: 1, message: 'No column fills "dueOn", which every item needs.' },
  ]);

  const explicit = readRecords(
    "name,addedOn,dueOn\nBike,2026-11-30,2026-12-06\nRack,,2026-12-06\n",
    model,
    undefined,
    {},
    "2026-12-04",
  );
  expect(explicit.refusals).toEqual([]);
  expect(explicit.rows).toEqual([
    { name: "Bike", addedOn: "2026-11-30", dueOn: "2026-12-06" },
    { name: "Rack", addedOn: "2026-12-04", dueOn: "2026-12-06" },
  ]);
});

test.each([
  "=1+1",
  "+358 40 123 4567",
  "- call back",
  "@handle",
  "  +123",
  "'+123",
  "'abc",
  "-12.50",
])("%j comes back from an app's export as it was (T5336)", (text) => {
  // As the app's export writes it: one apostrophe more where unguard takes one off.
  const cell = guarded(text) ? `'${text}` : text;
  const read = readRecords(`name\r\n"${cell}"\r\n`, customer as NonNullable<typeof customer>);
  expect(read.rows).toEqual([{ name: text }]);
});

test.each(["+Phone", "@Handle"])(
  "a column an app's export heads %j, guarded, is still filled (T5336)",
  (label) => {
    const content = validateContent(
      {
        path: "smithable.content.yml",
        text: `smithableContent: 0.1\nmodels:\n  Customer:\n    fields:\n      name: { label: "${label}" }\n`,
      },
      ir,
    ).content;
    const read = readRecords(
      `'${label}\r\n'+358\r\n`,
      customer as NonNullable<typeof customer>,
      content,
    );
    expect(read.ignored).toEqual([]);
    expect(read.rows).toEqual([{ name: "+358" }]);
  },
);
