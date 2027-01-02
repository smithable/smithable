import { validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { sampleFiles } from "./new-files.js";
import { addLibraryPictures } from "./pictures.js";

const ir = validateSpec({
  path: "smithable.yml",
  text: `smithable: 0.1
app: { name: Kringlan }
models:
  Product:
    fields: { name: string!, picture: picture }
pages:
  products: { crud: Product }
`,
}).ir;
if (!ir) throw new Error("invalid");

test("a picture chosen for a record is that record's alone; a record with none has none (T7338)", () => {
  const samples = { Product: [{ name: "Rye" }, { name: "Cake" }, { name: "Buns" }] };
  const pictures = [
    { file: "samples/product-1.webp", alt: "Rye bread", model: "Product", rows: [0] },
    { file: "samples/product-2.webp", alt: "Buns", model: "Product", rows: [2] },
  ];
  const text = sampleFiles(samples, ir, pictures)[0]?.text ?? "";
  const [, rye, cake, buns] = text.split(/^- /m);
  expect(rye).toContain("product-1.webp");
  expect(cake).not.toContain("picture");
  expect(buns).toContain("product-2.webp");
});

test("drafted records reach their own pictures through the library pick (T7338)", async () => {
  const entry = (id: string, alt: string, ...tags: string[]) => ({
    id,
    alt,
    kind: "sample",
    url: `https://docs.smithable.ai/images/sample/${id}.webp`,
    tags: ["sample", ...tags],
  });
  const bakery = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Kringlan, description: "Ordering of bread, buns and cakes from a bakery." }
models:
  Product:
    fields: { name: string!, description: text, category: bread | buns, picture: picture }
pages:
  products: { crud: Product }
`,
  }).ir;
  if (!bakery) throw new Error("invalid");
  const samples: Record<string, Record<string, string>[]> = {
    Product: [
      { name: "Seeded Batch Loaf", description: "Multigrain loaf with linseed", category: "bread" },
      { name: "Kringlan Special", description: "Ask at the counter" },
      { name: "Cardamom Buns", description: "Twisted buns", category: "buns" },
    ],
  };
  const pictures = await addLibraryPictures({
    description: "Ordering of bread, buns and cakes from a bakery.",
    ir: bakery,
    drafted: new Set(["Product"]),
    rows: samples,
    files: {},
    io: { out: () => {}, err: () => {} },
    fetchFn: async () => new Response("picture"),
    index: [
      entry("bouquet", "A wrapped bouquet", "product", "bouquet"),
      entry("buns", "A tray of buns", "bakery", "buns"),
      entry("loaf", "A loaf of bread", "bread"),
    ],
  });
  const text = sampleFiles(samples, bakery, pictures)[0]?.text ?? "";
  const [, loaf, unnamed, buns] = text.split(/^- /m);
  expect(loaf).toContain("A loaf of bread");
  expect(unnamed).not.toContain("picture:");
  expect(buns).toContain("A tray of buns");
  expect(text).not.toContain("bouquet");
});
