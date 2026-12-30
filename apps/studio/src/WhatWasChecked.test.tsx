import type { Verification } from "@smithable/core";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { CheckedRule } from "./rules-checked";
import { Verified } from "./Verified";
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

test("a blocked rule is answered here, not said whole a second time", () => {
  const blocked: CheckedRule = {
    key: "b",
    verdict: "blocked",
    text: "Order: a record can get stuck.",
    steps: ["a step"],
  };
  const markup = renderToStaticMarkup(<WhatWasChecked rules={[blocked, ...open(1)]} />);
  expect(markup).toContain("Yes, one can: see above.");
  expect(markup).not.toContain(blocked.text);
  expect(markup).toContain("Rule 0: the way is open.");
  expect(renderToStaticMarkup(<WhatWasChecked rules={[blocked, blocked]} />)).toContain(
    "Yes, 2 can: see above.",
  );
});

const verification = (state: "passed" | "failed") =>
  ({
    revision: "abc",
    depth: "change",
    changed: {},
    checks: [{ id: "spec", kind: "deterministic", state, says: "" }],
    consequences: [],
  }) as unknown as Verification;

test("in Review each check is behind a press, and a failed one stands open", () => {
  const shown = (state: "passed" | "failed") =>
    renderToStaticMarkup(<Verified verification={verification(state)} newest inReview />);
  expect(shown("passed")).toContain("Show each check");
  expect(shown("passed")).not.toContain('aria-label="What was checked"');
  expect(shown("failed")).not.toContain("Show each check");
  expect(shown("failed")).toContain('aria-label="What was checked"');
});
