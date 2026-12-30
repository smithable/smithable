import { expect, test } from "vitest";
import { validateSpec } from "../../index.js";

const errors = (series: string) =>
  validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1\napp: { name: Library }\nmodels:\n  Series:\n    fields: { name: string!, ${series} }\npages:\n  series: { crud: Series }\n`,
  }).diagnostics.filter((d) => d.severity === "error");

test("a model may refer to itself and list the other direction once", () => {
  expect(errors("continues: Series, continuedBy: 'Series[]'")).toEqual([]);
  expect(errors("continues: Series, continuedBy: 'Series[]', later: 'Series[]'")).toMatchObject([
    {
      code: "invalid-field",
      message:
        '"Series.later" lists the same records as "continuedBy": both list each Series whose continues is this one.',
      hint: "Keep one of them.",
    },
  ]);
});
