import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { CheckedRule } from "./rules-checked";
import { WhatWasChecked } from "./WhatWasChecked";

const open = (count: number): CheckedRule[] =>
  Array.from({ length: count }, (_, i) => ({
    key: `${i}`,
    verdict: "holds",
    text: `Rule ${i}: the way is open.`,
    steps: [],
  }));

test("more than five rules where the way is open are folded to a count", () => {
  expect(renderToStaticMarkup(<WhatWasChecked rules={open(5)} />)).not.toContain("<summary");
  expect(renderToStaticMarkup(<WhatWasChecked rules={open(6)} />)).toContain(
    "6 rules where the way is open",
  );
});

test("an app with no such rule says nothing about records getting stuck", () => {
  expect(renderToStaticMarkup(<WhatWasChecked rules={[]} />)).not.toContain("get stuck");
  expect(renderToStaticMarkup(<WhatWasChecked rules={undefined} />)).toContain(
    "The rules could not be checked.",
  );
});
