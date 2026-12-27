import { validateSpec } from "@smithable/core";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import invoicing from "../../../../examples/invoicing/smithable.yml?raw";
import ultra from "../../../../examples/ultra/smithable.yml?raw";
import { SectionAppearance } from "./LookSections";
import { SpecForm } from "./SpecForm";

const run = async () => true;

test("the hero's count asks for kinds of record", () => {
  const html = renderToStaticMarkup(
    <SectionAppearance page="home" sections={[{ name: "hero", kind: "hero" }]} ux={{}} run={run} />,
  );
  expect(html).toContain('placeholder="Kinds of record to count"');
});

test.each([
  {
    spec: invoicing,
    page: "overview",
    field: "period",
    short: "One field for every kind of record",
    detailed: "A field per kind of record",
  },
  {
    spec: ultra,
    page: "calendar",
    field: "calendar",
    short: "Kind of record only",
    detailed: "Choose a kind of record and fields",
  },
])(
  "the page's $field format choices use record kinds",
  ({ spec, page, field, short, detailed }) => {
    const { ir } = validateSpec({ path: "smithable.yml", text: spec });
    if (!ir) throw new Error(`The ${page} example must be valid.`);
    const html = renderToStaticMarkup(
      <SpecForm files={{ spec }} run={run} ir={ir} open={["pages", page, field]} />,
    );
    expect(html).toContain(`>${short}</option>`);
    expect(html).toContain(`>${detailed}</option>`);
  },
);
