import { validateSpec } from "@smithable/core";
import { buildIndex } from "@smithable/index";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { SpecForm } from "./SpecForm";

const spec = `smithable: 0.1
app: { name: Shop }
models:
  Order:
    fields: { name: string! }
    rules:
      - An order is never empty.
      - { id: named, rule: Every order has a name. }
`;
const { ir } = validateSpec({ path: "smithable.yml", text: spec });
if (!ir) throw new Error("the test's spec does not validate");
const { concepts } = buildIndex({
  ir,
  generated: {},
  custom: [
    { path: "src/custom/named.ts", text: "// implements rule Order.named\n" },
    { path: "src/custom/named.test.ts", text: 'test("rule Order.named: has one", () => {});\n' },
  ],
  testResults: [{ title: "rule Order.named: has one", passed: true }],
});
// The server sends the words (rules.ts); these stand in for them.
const words = {
  "not-implemented": "Not implemented",
  untested: "Implemented, untested",
  "not-run": "Not run",
  failing: "Implemented, test failing",
  tested: "Implemented and tested",
  changed: "Changed",
};
const shown = renderToStaticMarkup(
  <SpecForm
    files={{ spec } as never}
    ir={ir}
    run={(async () => true) as never}
    ruleStatus={{ concepts, words }}
  />,
);

test("a rule with no code shows Not implemented, in the warning tone", () => {
  expect(shown).toContain('<p class="text-xs text-amber-700">Not implemented</p>');
});

test("a rule with code and a passing test shows Implemented and tested, muted", () => {
  expect(shown).toContain('<p class="text-xs text-muted">Implemented and tested</p>');
});
