import { type SpecIR, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import supportSpec from "../../../examples/support/smithable.yml?raw";
import { shorthandOf } from "./builder/ChangeForms";
import { defaultable, fillSources, withDefault } from "./properties";

const ir = validateSpec({ path: "smithable.yml", text: supportSpec }).ir as SpecIR;
const sources = (model: string, field: string) =>
  fillSources(
    ir,
    model,
    ir.models.find((m) => m.name === model)?.fields.find((f) => f.name === field) as never,
  );

test("a field the app fills says where its value comes from", () => {
  expect(sources("Message", "agent")).toEqual(["who makes the record"]);
  expect(sources("SupportCase", "assignee")).toEqual([
    "set by the action Assign to me",
    "set by the action Assign to",
  ]);
  expect(sources("SupportCase", "priority")[0]).toBe("its default, 3");
  expect(sources("Message", "content")).toEqual(
    expect.arrayContaining([expect.stringMatching(/^set by the incoming entry /)]),
  );
});

test("a date's TODAY() default is shown, kept on a type change and set through changeField's type", () => {
  const spec =
    "smithable: 0.1\napp:\n  name: T\nmodels:\n  Visit:\n    fields:\n      on: date! = TODAY()\n      note: string\n";
  const visit = (validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR).models[0];
  const [on, note] = visit?.fields ?? [];
  if (!on || !note) throw new Error("fields");
  expect(shorthandOf(on)).toBe("date! = TODAY()");
  expect(defaultable(on)).toBe(true);
  expect(withDefault(on, "")).toBe("date!");
  expect(withDefault(note, "TODAY()")).toBe("string = TODAY()");
  expect(withDefault({ ...note, defaultMe: true }, "")).toBe("string");
  const set = validateSpec({
    path: "smithable.yml",
    text: spec.replace("date! = TODAY()", withDefault(on, "TODAY()")),
  });
  expect(set.ir?.models[0]?.fields[0]?.defaultFormula).toEqual(on.defaultFormula);
  expect(fillSources(set.ir as SpecIR, "Visit", on)).toEqual([
    "the formula TODAY(), when the record is made",
  ]);
});
