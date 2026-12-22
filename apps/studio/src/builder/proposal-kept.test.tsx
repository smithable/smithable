import { type Consequence, unverified } from "@smithable/core";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { Proposal } from "../api";
import { ProposalView } from "./ProposalView";

const shown = (consequences: Consequence[]) => {
  const verification = {
    ...unverified("base", { where: "studio", engine: "0" }, "change"),
    consequences,
  };
  const proposal = {
    kind: "change",
    id: "1",
    operations: [{ op: "setCapacity", args: {}, description: "Moved it", destructive: false }],
    verification,
    usage: "",
  } as unknown as Proposal;
  return renderToStaticMarkup(
    <ProposalView proposal={proposal} busy={false} onApply={() => {}} onCancel={() => {}} />,
  );
};

test("a change that breaks a kept rule asks which of the two is to stand", () => {
  const says = "You asked to keep: “Not after.” As the class starts: you said a member may not.";
  const html = shown([{ about: "kept", says, undo: "full", rule: "late" }]);
  expect(html).toContain(says);
  expect(html).toContain("Keep the rule");
  expect(html).toContain("Change the rule");
  expect(html).not.toContain(">Apply<");
  // Said once, with its answers, not among what else the change touches.
  expect(html.split(says)).toHaveLength(2);
  expect(html).not.toContain("What else it touches");
});

test("any other change is applied or discarded as before", () => {
  const html = shown([{ about: "records", says: "4 orders so far.", undo: "full" }]);
  expect(html).toContain(">Apply<");
  expect(html).toContain(">Discard<");
  expect(html).not.toContain("Keep the rule");
});
