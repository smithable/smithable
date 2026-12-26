import { expect, test } from "vitest";
import { importOffer } from "./access.js";
import { validateAuth } from "./auth.js";
import { validateContent } from "./content.js";
import { finder, guarded } from "./csv.js";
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

test("a value the app's own form would refuse is refused with its line and column", () => {
  const { ir: rules, diagnostics } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: CRM }
models:
  Customer:
    fields:
      name: { type: string!, min: 2 }
      kind: { type: company | person, default: person }
      businessId: { type: string, required: { kind: company } }
      discount: { type: decimal, min: 0, max: 100 }
      credit: { type: money, max: 500 }
      since: date
      called: datetime
      mail: email
      site: url
      phone: phone
      note: { type: text, max: 20 }
`,
  });
  expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const model = rules?.models[0] as NonNullable<typeof customer>;
  const refused = (columns: string, cells: string) =>
    readRecords(`name;${columns}\nAnna;${cells}\n`, model).refusals.map(
      (r) => `${r.line} ${r.column}: ${r.message}`,
    );
  for (const [column, cell, said] of [
    ["since", "2026-13-01", '"2026-13-01" is not a date, like 2026-10-05.'],
    ["since", "2026-02-30", '"2026-02-30" is not a date, like 2026-10-05.'],
    [
      "called",
      "2026-02-30 08:00",
      '"2026-02-30 08:00" is not a date and time, like 2026-10-05 08:00.',
    ],
    [
      "called",
      "2026-02-20 24:00",
      '"2026-02-20 24:00" is not a date and time, like 2026-10-05 08:00.',
    ],
    ["discount", "150", '"150" must be at most 100.'],
    ["discount", "-5", '"-5" must be at least 0.'],
    ["credit", "500.01", '"500.01" must be at most 500.'],
    ["mail", "not a mail", '"not a mail" is not an email address.'],
    [
      "site",
      "javascript:alert(1)",
      '"javascript:alert(1)" is not a web address, like https://example.com.',
    ],
    ["phone", "abc", '"abc" is not a phone number.'],
    ["note", "x".repeat(70), `"${"x".repeat(60)}…" must have at most 20 characters.`],
  ] as const)
    expect(refused(column, cell)).toEqual([`2 ${column}: ${said}`]);
  expect(
    readRecords(`name\nA\n${"y".repeat(201)}\n`, model).refusals.map((r) => r.message),
  ).toEqual([
    '"A" must have at least 2 characters.',
    `"${"y".repeat(60)}…" must have at most 200 characters.`,
  ]);
  // Needed only while the record fits the condition, whether the file has the column or not.
  expect(refused("kind;businessId", "company;")).toEqual([
    '2 businessId: "businessId" is required here.',
  ]);
  expect(refused("kind", "company")).toEqual(['2 undefined: "businessId" is required here.']);
  expect(refused("kind;businessId", "person;")).toEqual([]);
  expect(refused("since", "2028-02-29")).toEqual([]);
  // What fits is taken as it was.
  expect(
    refused(
      "kind;businessId;discount;credit;since;called;mail;site;phone;note",
      "company;1234567-8;100;500;2026-02-28;2026-02-28 23:59;anna@example.com;https://example.com/a b;+358 40 123;Hello",
    ),
  ).toEqual([]);
});

test("a column the app fills itself is left out and said; a number counting up is asked of nobody", () => {
  const fault = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Flats }\nmodels:\n  Fault:\n    fields: { number: { type: int!, sequence: true }, title: string!, cost: money, twice: { type: money, formula: cost * 2 }, at: datetime, urgent: bool }\n",
  }).ir?.models[0];
  if (!fault) throw new Error("no model");
  expect(readRecords("Title\nTap\n", fault).refusals).toEqual([]);
  const own = readRecords(
    "Number,Title,Cost,Twice,At,Urgent\n4,Tap,12.50,25.00,2026-11-05T14:30:00+02:00,Ja\n",
    fault,
  );
  expect(own).toMatchObject({ refusals: [], ignored: [], workedOut: ["Number", "Twice"] });
  expect(own.rows).toEqual([
    { title: "Tap", cost: 1250, at: "2026-11-05T14:30:00+02:00", urgent: true },
  ]);
  // Named for it, the file's own numbers are kept, and an empty cell is the app's to number.
  const kept = readRecords("No,Title\n40,Tap\n,Door\n", fault, undefined, { No: "number" });
  expect(kept.refusals).toEqual([]);
  expect(kept.rows).toEqual([{ number: 40, title: "Tap" }, { title: "Door" }]);
  // A calculated field is not filled, named for it or not.
  expect(readRecords("T,Title\n1,Tap\n", fault, undefined, { T: "twice" }).refusals).toHaveLength(
    1,
  );
  expect(readRecords("Title,At\nTap,2026-13-05T14:30:00Z\n", fault).refusals).toEqual([
    { line: 2, column: "At", message: '"2026-13-05T14:30:00Z" is not a date and time.' },
  ]);
});

test("a name is found whole before the title alone, as written before any case, and by all who have it", () => {
  const find = finder([
    { id: 1, name: "North · 1101", title: "1101" },
    { id: 2, name: "South · 1101", title: "1101" },
    { id: 3, name: "1101", title: "x" },
    { id: 4, name: "Anna", title: null },
    { id: 5, name: "anna" },
    { id: 6, name: "", title: " Bo " },
  ]);
  expect(find("south · 1101 ")).toEqual([2]);
  expect(find("1101")).toEqual([3]);
  expect([find("Anna"), find("anna"), find("ANNA")]).toEqual([[4], [5], [4, 5]]);
  expect([find("bo"), find("Cy"), find("")]).toEqual([[6], [], []]);
});

test("a model whose every record needs what no file can give is refused in words, and nobody is offered Import", () => {
  const read = (fields: string, page = "crud: Pay", owned = "") =>
    validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1\napp: { name: Hours }\nmodels:\n  Pay:\n${owned}    fields: { ${fields}, hourly: money! }\npages:\n  pays: { ${page} }\n`,
    });
  const about = (fields: string, page?: string, owned?: string) => {
    const { ir, diagnostics } = read(fields, page, owned);
    const [model, list] = [ir?.models[0], ir?.pages.find((p) => p.id === "pays")];
    if (!model || !list) throw new Error(JSON.stringify(diagnostics));
    const { auth } = validateAuth(
      {
        path: "smithable.auth.yml",
        text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\n",
      },
      ir,
    );
    const offer = importOffer(list, model, auth);
    return {
      offered: "all" in offer || offer.roles.length > 0,
      needs: "needs" in offer ? offer.needs?.map((f) => f.name) : undefined,
      refused: readRecords("Hourly\n12.50\n", model).refusals.map((r) => r.message),
      warned: diagnostics.filter((d) => d.code === "import-never").map((d) => d.message),
    };
  };
  const person =
    'No column can fill "worker", which every pay needs: people who sign in are not imported.';
  expect(about("worker: User!")).toEqual({
    offered: false,
    needs: ["worker"],
    refused: [person],
    warned: [],
  });
  expect(about("slip: picture!")).toMatchObject({
    offered: false,
    refused: [
      'No column can fill "slip", which every pay needs: pictures, documents and sounds are not imported.',
    ],
  });
  // Asked for outright: still not offered, and said. Asked for never: nothing to say.
  expect(about("worker: User!", "crud: Pay, import: true")).toMatchObject({
    offered: false,
    warned: ['pays offers no Import: every pay needs "worker", which no file can give.'],
  });
  expect(about("worker: User!", "crud: Pay, import: false")).toMatchObject({
    offered: false,
    needs: undefined,
    warned: [],
  });
  // One that may be empty, and the owner, who is the one who imports.
  expect(about("worker: User")).toMatchObject({ offered: true, refused: [] });
  expect(about("worker: User!", undefined, "    ownedBy: worker\n")).toMatchObject({
    offered: true,
    refused: [],
  });
  // ME(): the app fills it in with whoever imports there; the terminal does not.
  expect(about('worker: { type: User!, by: app, default: "ME()" }')).toMatchObject({
    offered: true,
    refused: [person],
  });
});
