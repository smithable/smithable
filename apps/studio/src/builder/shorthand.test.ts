import { type SpecIR, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { shorthandOf } from "./ChangeForms";

test("a field is written back in the spec's short form, its default with it", () => {
  const types = ["date! = TODAY()", "int! = 3", "string unique", "draft | sent"];
  const fields = types.map((type, i) => `      f${i}: ${type}\n`).join("");
  const text = `smithable: 0.1\napp:\n  name: T\nmodels:\n  Visit:\n    fields:\n${fields}`;
  const ir = validateSpec({ path: "smithable.yml", text }).ir as SpecIR;
  expect(ir.models[0]?.fields.map(shorthandOf)).toEqual(types);
});
