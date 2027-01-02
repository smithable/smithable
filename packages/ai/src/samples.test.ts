import { validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import type { CompletionRequest, Provider } from "./provider.js";
import { draftSamples, sampledModels, uniqueRows } from "./samples.js";

const ir = validateSpec({
  path: "smithable.yml",
  text: `smithable: 0.1
app: { name: Le Petit Zinc, description: A bistro in Bayonne. }
models:
  Dish:
    fields: { name: string!, price: money, photo: picture, course: starter | main | dessert, chef: Chef }
  Chef:
    fields: { name: string!, since: date }
  Review:
    fields: { text: text!, author: User! }
pages:
  dishes: { crud: Dish }
  chefs: { crud: Chef }
  reviews: { crud: Review }
`,
}).ir;
if (!ir) throw new Error("invalid");

const fake = (answer: unknown, asked: CompletionRequest[] = []): Provider => ({
  name: "fake",
  tier: "frontier",
  location: "eu",
  price: { input: 1, output: 3 },
  async complete(request) {
    asked.push(request);
    return { text: JSON.stringify(answer), model: "fake", inputTokens: 1, outputTokens: 1 };
  },
});

test("a model's records are drafted by its fields; one that needs a user is left to the app", async () => {
  expect(sampledModels(ir).map((m) => m.name)).toEqual(["Dish", "Chef"]);
  const asked: CompletionRequest[] = [];
  const drafted = await draftSamples({
    description: "A bistro with dishes of the day",
    ir,
    providers: [
      fake(
        {
          Dish: [
            { name: "Fish soup", price: 14.5, course: "main", chef: "Amaia", photo: "x.webp" },
            "not a record",
          ],
          Chef: [{ name: "Amaia", since: "2019-04-01" }],
        },
        asked,
      ),
    ],
  });
  expect(drafted.samples).toEqual({
    Dish: [{ name: "Fish soup", price: 14.5, course: "main", chef: "Amaia" }],
    Chef: [{ name: "Amaia", since: "2019-04-01" }],
  });
  expect(drafted.usage).toHaveLength(1);
  const schema = asked[0]?.schema as {
    properties: Record<string, { items: { properties: object; required: string[] } }>;
  };
  // Pictures are the app's to give, choices are their values, a reference names a record.
  expect(Object.keys(schema.properties)).toEqual(["Dish", "Chef"]);
  expect(schema.properties.Dish?.items.properties).not.toHaveProperty("photo");
  expect(schema.properties.Dish?.items.properties).toMatchObject({
    course: { enum: ["starter", "main", "dessert"] },
    chef: { type: "string", description: "The name of a Chef record you wrote." },
  });
  expect(schema.properties.Dish?.items.required).toEqual(["name", "course"]);
  expect(asked[0]?.user).toContain("A bistro with dishes of the day");
});

test("more rows than asked for are cut to the count: structured output is not told it (T1605)", async () => {
  const chefs = ["Amaia", "Bixente", "Cécile"].map((name) => ({ name }));
  const drafted = await draftSamples({
    description: "A bistro",
    ir,
    count: 2,
    providers: [fake({ Dish: [], Chef: chefs })],
  });
  expect(drafted.samples.Chef).toEqual(chefs.slice(0, 2));
});

test("no model, or a failing one: no records, the generated rows stay", async () => {
  expect((await draftSamples({ description: "x", ir, providers: [] })).samples).toEqual({});
  const failing: Provider = {
    ...fake({}),
    async complete() {
      throw new Error("down");
    },
  };
  expect((await draftSamples({ description: "x", ir, providers: [failing] })).samples).toEqual({});
});

test("a row that repeats a unique value, alone or together with others, is left out", () => {
  const spec = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Club }\nmodels:\n  Court:\n    fields: { name: string!, address: string unique }\n  Slot:\n    fields: { court: Court!, at: datetime! }\n    unique: [[court, at]]\npages:\n  courts: { crud: Court }\n  slots: { crud: Slot }\n",
  }).ir;
  if (!spec) throw new Error("invalid");
  const [court, slot] = spec.models;
  if (!court || !slot) throw new Error("no models");
  expect(
    uniqueRows(court, [
      { name: "A", address: "12 Rue des Sports" },
      { name: "B", address: "12 Rue des Sports" },
      { name: "C" },
      { name: "D" },
    ]).map((r) => r.name),
  ).toEqual(["A", "C", "D"]);
  expect(
    uniqueRows(slot, [
      { court: "A", at: "2026-10-26 08:00" },
      { court: "A", at: "2026-10-26 08:00" },
      { court: "B", at: "2026-10-26 08:00" },
    ]),
  ).toHaveLength(2);
});

test("a replay asks for records around its recording's day, not today", async () => {
  const asked: CompletionRequest[] = [];
  await draftSamples({
    description: "A bistro",
    ir,
    providers: [fake({}, asked)],
    today: "2026-11-14",
  });
  expect(asked[0]?.user).toContain("Dates fall in the weeks around 2026-11-14.");
});

test("a reload of one record type asks for that model's rows alone (T2344)", async () => {
  const asked: CompletionRequest[] = [];
  const dish = { name: "Soupe", price: 9, course: "starter" };
  const { samples } = await draftSamples({
    description: "A bistro",
    ir,
    providers: [fake({ Dish: [dish] }, asked)],
    models: ["Dish"],
  });
  expect(Object.keys(samples)).toEqual(["Dish"]);
  // Chef's own fields are not asked for, though a dish still names its chef.
  expect(JSON.stringify(asked[0])).not.toContain('"since"');
  expect(JSON.stringify(asked[0])).toContain('"chef"');
});

test("sample people are nobody real, whatever the model writes (T7338)", async () => {
  const people = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Lindqvist Rör, description: A plumbing firm., currency: SEK }
models:
  Person:
    fields: { name: string!, email: email! unique, phone: phone }
  Enquiry:
    fields: { from: Person, message: text! }
pages:
  people: { crud: Person }
  enquiries: { crud: Enquiry }
`,
  }).ir;
  if (!people) throw new Error("invalid");
  const drafted = await draftSamples({
    description: "A plumbing firm",
    ir: people,
    providers: [
      fake({
        Person: [
          { name: "Anna", email: "anna@gmail.com", phone: "070-412 38 91" },
          { name: "Anna B", email: "anna@telia.com", phone: "+46 73 410 22 67" },
          { name: "Erik", email: "erik@example.org", phone: "0176 123 45" },
          { name: "Aino", email: "aino@live.se", phone: "+358 40 123 45 67" },
        ],
        Enquiry: [{ from: "Anna", message: "Mejla anna@gmail.com eller info@firma.co.uk." }],
      }),
    ],
  });
  expect(drafted.samples.Person?.map((r) => [r.email, r.phone])).toEqual([
    ["anna@example.com", "070-174 06 05"],
    ["anna@example.net", "+46 70 174 06 06"],
    ["erik@example.org", "070-174 06 07"],
    // Finland keeps no numbers for fiction: this one stays as written.
    ["aino@a.example.com", "+358 40 123 45 67"],
  ]);
  expect(drafted.samples.Enquiry?.[0]?.message).toBe(
    "Mejla anna@example.com eller info@b.example.com.",
  );
});

test("only a reference keeps the name of a record already there (T7338)", async () => {
  const people = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Rota }
models:
  Person:
    fields: { name: string! }
  Vendor:
    fields: { name: string! }
  Shift:
    fields: { person: Person, vendor: Vendor, contact: email }
pages:
  people: { crud: Person }
  shifts: { crud: Shift }
`,
  }).ir;
  if (!people) throw new Error("invalid");
  const drafted = await draftSamples({
    description: "A rota",
    ir: people,
    models: ["Vendor", "Shift"],
    existing: { Person: ["anna@gmail.com"] },
    providers: [
      fake({
        Vendor: [{ name: "anna@gmail.com" }],
        Shift: [{ person: "anna@gmail.com", vendor: "anna@gmail.com", contact: "anna@gmail.com" }],
      }),
    ],
  });
  expect(drafted.samples.Vendor).toEqual([{ name: "anna@example.com" }]);
  expect(drafted.samples.Shift).toEqual([
    { person: "anna@gmail.com", vendor: "anna@example.com", contact: "anna@example.com" },
  ]);
});

test("only the domain is rewritten, whatever stands before the @ (T7338)", async () => {
  const notes = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Notes }
models:
  Note:
    fields: { note: text! }
pages:
  notes: { crud: Note }
`,
  }).ir;
  if (!notes) throw new Error("invalid");
  const drafted = await draftSamples({
    description: "Notes",
    ir: notes,
    providers: [
      fake({
        Note: [
          { note: 'Write to jose\u0301@firm.se or "sales team"@firm.se.' },
          { note: "anna@firm.se and anna@other.fi, 2 pcs @2.50" },
        ],
      }),
    ],
  });
  expect(drafted.samples.Note).toEqual([
    { note: 'Write to jose\u0301@example.com or "sales team"@example.com.' },
    { note: "anna@example.com and anna@example.org, 2 pcs @2.50" },
  ]);
});

test("a profile's link and a quoted name holding a domain stay (T7338)", async () => {
  const notes = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Notes }
models:
  Note:
    fields: { note: text! }
pages:
  notes: { crud: Note }
`,
  }).ir;
  if (!notes) throw new Error("invalid");
  const drafted = await draftSamples({
    description: "Notes",
    ir: notes,
    providers: [
      fake({
        Note: [
          { note: "https://www.tiktok.com/@anna.smith" },
          { note: '"sales@mail.firm.se team"@other.fi' },
          { note: 'Write to "anna@mail.firm.se".' },
        ],
      }),
    ],
  });
  expect(drafted.samples.Note).toEqual([
    { note: "https://www.tiktok.com/@anna.smith" },
    { note: '"sales@mail.firm.se team"@example.com' },
    { note: 'Write to "anna@example.org".' },
  ]);
});
