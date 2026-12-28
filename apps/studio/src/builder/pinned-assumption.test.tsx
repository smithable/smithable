// Who reads everyone's records, under a per-role answer (T3269): asked on the first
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

test("kept, a pinned assumption shows what was chosen once; answered otherwise, only that answer", () => {
  // Keep it settles with what was chosen.
  const html = renderToStaticMarkup(
    <AssumptionLine a={pinned} answered={pinned.chosen} onKeep={() => {}} onAnswer={() => {}} />,
  );
  expect(html.split("agent reads everyone&#x27;s records.")).toHaveLength(2);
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
});

test("a pinned line with nothing to choose, a mail that is not set up (T4773), only asks to be kept", () => {
  const unsent: Assumption = {
    part: "app",
    question: "Your description asks for a mail. Is it set up?",
    chosen: "No, that mail is not set up yet.",
    options: [],
    pinned: true,
  };
  const html = renderToStaticMarkup(
    <AssumptionLine a={unsent} onKeep={() => {}} onAnswer={() => {}} />,
  );
  expect(html).toContain("No, that mail is not set up yet.");
  expect(html.match(/<button/g)).toHaveLength(1);
});
