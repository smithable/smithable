// Who reads everyone's records, under a per-role answer (T3269, Fable M13133): asked on the first
// screen, whatever part it is about, only there, and its choice stays in view once answered.
import type { Part } from "@smithable/index";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { Assumption } from "../api";
import { AssumptionLine, asksIn } from "./Presentation";

const part = (name: string) => ({ part: name }) as unknown as Part;
const pinned: Assumption = {
  part: "signedIn",
  question:
    "Should everyone who signs in see all the SupportCase records, or each person only their own?",
  chosen:
    "Per role, as you answered: each person sees their own records, and what a role's grants open to it; agent reads everyone's records.",
  options: ["Everyone who signs in sees all of these"],
  pinned: true,
};

test("a pinned assumption is asked on the first part only, not at its own", () => {
  const [first, signedIn] = [part("app"), part("signedIn")];
  expect(asksIn(first, pinned, first)).toBe(true);
  expect(asksIn(signedIn, pinned, first)).toBe(false);
  // Unpinned, as before: at its own part.
  const { pinned: _, ...plain } = pinned;
  expect(asksIn(signedIn, plain, first)).toBe(true);
  expect(asksIn(first, plain, first)).toBe(false);
});

test("kept, a pinned assumption keeps what was chosen in view; another answer or another assumption folds it", () => {
  // Keep it settles with what was chosen.
  const html = renderToStaticMarkup(
    <AssumptionLine a={pinned} answered={pinned.chosen} onKeep={() => {}} onAnswer={() => {}} />,
  );
  expect(html).toContain("agent reads everyone&#x27;s records.");
  // Answered otherwise, what the draft went with is no longer said, only the answer.
  const other = renderToStaticMarkup(
    <AssumptionLine
      a={pinned}
      answered="Everyone who signs in sees all of these"
      onKeep={() => {}}
      onAnswer={() => {}}
    />,
  );
  expect(other).not.toContain("I went with");
  expect(other).toContain("Everyone who signs in sees all of these");
  const { pinned: _, ...plain } = pinned;
  expect(
    renderToStaticMarkup(
      <AssumptionLine a={plain} answered="Keep it" onKeep={() => {}} onAnswer={() => {}} />,
    ),
  ).not.toContain("I went with");
});
