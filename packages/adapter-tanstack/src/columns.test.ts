import { type AuthIR, type SpecIR, validateAuth, validateSpec, validateUx } from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

// Johan's listing from the marketplace test: the url and the price were listed, not the text.
const ir = validateSpec({
  path: "smithable.yml",
  text: `smithable: 0.1
app: { name: Market }
models:
  Listing:
    fields:
      title: string!
      image: url
      condition: new | used
      description: text!
      price: money!
      photo: picture
pages:
  listings: { crud: Listing }
`,
}).ir as SpecIR;
const auth = validateAuth(
  {
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\n",
  },
  ir,
).auth as AuthIR;
const listing = generateApp(ir, { smithableVersion: "0.0.0", auth }).find(
  (f) => f.path === "src/generated/listing.ts",
)?.content;

test("default columns: the title, then pictures, then required fields, then the rest", () => {
  expect(listing).toContain('columns: ["title", "photo", "condition", "price", "image"]');
});

test("a card shows the description, a long text never being a column", () => {
  expect(listing).toContain('descriptionField: "description"');
});

test("a card never shows its title again as the description", () => {
  // A repair job whose only text is its description: that is its title (the T1603 walk).
  const job = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Bikes }\nmodels:\n  RepairJob:\n    fields:\n      description: text!\n      price: money\npages:\n  jobs: { crud: RepairJob }\n",
  }).ir as SpecIR;
  const module = generateApp(job, { smithableVersion: "0.0.0", auth }).find(
    (f) => f.path === "src/generated/repair-job.ts",
  )?.content;
  expect(module).toContain('titleField: "description"');
  expect(module).not.toContain("descriptionField");
});

test("each list page's cards say the text that page names; elsewhere the first page's (T5736)", () => {
  const twice = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Market }
models:
  Listing:
    fields:
      title: string!
      description: text
      terms: text!
pages:
  listings: { crud: Listing }
  desk: { crud: Listing }
  archive: { crud: Listing }
`,
  }).ir as SpecIR;
  const ux = validateUx(
    {
      path: "smithable.ux.yml",
      text: "smithableUx: 0.1\npages:\n  desk: { table: { text: description } }\n  archive: { table: { text: false } }\n",
    },
    twice,
  ).ux;
  const files = generateApp(twice, { smithableVersion: "0.0.0", auth, ux });
  const at = (path: string) => files.find((f) => f.path === path)?.content;
  expect(at("src/generated/listing.ts")).toContain('descriptionField: "description"');
  // The page that says nothing goes by the rule, so it differs from the model's own.
  expect(at("src/routes/listings/index.tsx")).toContain('text="terms"');
  expect(at("src/routes/desk/index.tsx")).not.toContain("text=");
  expect(at("src/routes/archive/index.tsx")).toContain("text={false}");
  // With no page saying one, the name decides nothing.
  const plain = generateApp(twice, { smithableVersion: "0.0.0", auth });
  expect(plain.find((f) => f.path === "src/generated/listing.ts")?.content).toContain(
    'descriptionField: "terms"',
  );
});
