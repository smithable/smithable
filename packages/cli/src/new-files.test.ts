import { validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { sampleFiles } from "./new-files.js";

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
