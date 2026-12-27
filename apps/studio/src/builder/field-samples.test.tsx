import type { FieldIR } from "@smithable/core";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { FieldShapeForm } from "./ChangeForms";

const asks = "Sample records without a value get";
const form = (type: string, samples: Record<string, unknown>[], required = false) =>
  renderToStaticMarkup(
    <FieldShapeForm
      field={
        {
          name: "paint",
          type: { kind: "scalar", name: "string" },
          required,
          unique: false,
        } as FieldIR
      }
      models={["Car"]}
      type={type}
      samples={samples}
      run={async () => true}
      rule={async () => true}
    />,
  );

test("a field made required asks what the sample records without a value get", () => {
  const shown = form("string!", [{ paint: "red" }, { plate: "DEF 456" }]);
  expect(shown).toContain(`aria-label="${asks}"`);
  expect(shown).toContain("1 of the 2 sample records has none");
});

test("it asks nothing where no sample lacks it, or one value would not do", () => {
  const without = [{ plate: "ABC 123" }, { plate: "DEF 456" }];
  for (const shown of [
    form("string", without),
    form("string!", []),
    form("string!", [{ paint: "red" }]),
    form("string! = red", without),
    form("string!", without, true),
    form("string! unique", without),
    form("picture!", without),
    form("User!", without),
  ])
    expect(shown).not.toContain(asks);
});
