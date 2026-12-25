// The texts of a field or a kind of record go with it (T5406), from the content file and from each
// language's, and leave no empty key behind.
import { expect, test } from "vitest";
import { applyOperation, type ProjectFiles } from "./apply.js";
import type { OperationArgs } from "./operation.js";

const NOTE = "  Note:\n    fields: { text: string!, extra: string }\n";
const JOB = `  Job:
    fields:
      title: string!
      price: decimal
      double: { type: decimal, formula: price * 2 }
      customer: Customer
`;
const spec = `smithable: 0.1
app: { name: Shop }
models:
  Customer:
    fields:
      name: string!
      jobs: Job[]
${JOB}${NOTE}pages:
  customers: { crud: Customer }
`;
const HEAD = "smithableContent: 0.1\n";

/** The files after an operation; one that is refused fails the test. */
function after(files: Partial<ProjectFiles>, op: string, args: OperationArgs) {
  const result = applyOperation({ spec, ...files }, op, args);
  if (!result.ok) throw new Error(`${result.message} ${JSON.stringify(result.diagnostics)}`);
  return result;
}

test.each([
  ["a stored field", "Note", "extra"],
  ["a computed field", "Job", "double"],
])("%s with the only texts under models leaves no empty key", (_, model, field) => {
  const texts = `${HEAD}# What people read.\nlanguage: en\nmodels:\n  ${model}:\n    fields:\n      ${field}: { label: More }\n`;
  const { files } = after({ content: texts }, "removeField", { model, field });
  expect(files.content).toBe(`${HEAD}# What people read.\nlanguage: en\n`);
});

test("a field's texts go alone when others stand beside them", () => {
  const content = `${HEAD}models:\n  Note:\n    label: Memo\n    fields:\n      extra: { label: More }\n`;
  const { files } = after({ content }, "removeField", { model: "Note", field: "extra" });
  expect(files.content).toBe(`${HEAD}models:\n  Note:\n    label: Memo\n`);
});

test("a kind's texts go with it, by the whole text and by its part", () => {
  const texts = (memo: string, more: string, customer: string) =>
    `models:\n  Note:\n    label: ${memo}\n    fields:\n      extra: { label: ${more} }\n  Customer:\n    label: ${customer}\n`;
  const content = `${HEAD}languages: [sv]\n${texts("Memo", "More", "Client")}`;
  const translations = { sv: HEAD + texts("Anteckning", "Mer", "Kund") };
  for (const args of [
    { text: spec.replace(NOTE, "") },
    { path: ["models", "Note"], value: null },
  ]) {
    const { files, effects } = after({ content, translations }, "editSpec", args);
    expect(files.spec).toBe(spec.replace(NOTE, ""));
    expect(files.content).toBe(`${HEAD}languages: [sv]\nmodels:\n  Customer:\n    label: Client\n`);
    expect(files.translations?.sv).toBe(`${HEAD}models:\n  Customer:\n    label: Kund\n`);
    expect(effects.at(-1)).toEqual({ kind: "remove-model", model: "Note" });
  }
});

test("a list of a kind that goes takes its texts too, in the same edit", () => {
  const content = `${HEAD}models:\n  Customer:\n    fields:\n      jobs: { label: Work }\n  Job:\n    label: Order\n`;
  const text = spec.replace(JOB, "").replace("      jobs: Job[]\n", "");
  expect(after({ content }, "editSpec", { text }).files.content).toBe(HEAD);
});

test("an edit that takes out only what no column holds is not one that loses data", () => {
  const text = spec.replace("      double: { type: decimal, formula: price * 2 }\n", "");
  expect(after({}, "editSpec", { text }).destructive).toBe(false);
  expect(after({}, "editSpec", { text: text.replace(NOTE, "") }).destructive).toBe(true);
});

test("a calculator page's field has its texts renamed or taken out with it, in each language", () => {
  const priced = `${spec}  price:
    calculator:
      fields:
        width: decimal
        height: decimal
        area: { type: decimal, formula: width * 2 }
`;
  const texts = (field: string, label: string) =>
    `pages:\n  price:\n    fields:\n      ${field}: { label: ${label} }\n`;
  const files = {
    spec: priced,
    content: `${HEAD}languages: [sv]\n${texts("height", "Tall")}`,
    translations: { sv: HEAD + texts("height", "Hög") },
  };
  const renamed = after(files, "renameField", { model: "price", from: "height", to: "rise" }).files;
  expect(renamed.content).toBe(`${HEAD}languages: [sv]\n${texts("rise", "Tall")}`);
  expect(renamed.translations?.sv).toBe(HEAD + texts("rise", "Hög"));
  const removed = after(files, "removeField", { model: "price", field: "height" }).files;
  expect(removed.content).toBe(`${HEAD}languages: [sv]\n`);
  expect(removed.translations?.sv).toBe(HEAD);
});
