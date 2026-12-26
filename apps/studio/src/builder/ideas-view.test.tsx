// An idea in Smith's column: the line it comes as, and what is seen before anything changes.
import type { Diagnostic } from "@smithable/core";
import type { Idea } from "@smithable/index";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { IdeaView } from "../ideas";
import { IdeaLine } from "./Ideas";
import { ReadyChips } from "./Ready";

const idea: Idea = {
  id: "due",
  offer: "a list of the jobs that are due",
  what: "A list of what is due.",
  why: "Each job has a date.",
  question: "When is a job finished?",
  choices: [
    { label: "state: open", steps: [] },
    { label: "state: done", steps: [] },
  ],
  changes: ["Add a tile to Dashboard"],
};
const note = (message: string) => ({ message, severity: "note" }) as Diagnostic;
const html = (view: IdeaView, notes: Diagnostic[] = []) =>
  renderToStaticMarkup(
    <IdeaLine
      view={view}
      notes={notes}
      disabled={false}
      onOpen={() => {}}
      onPass={() => {}}
      onAdd={() => {}}
      onNotes={() => {}}
    />,
  );

test("unasked it is one line with Show me and Not now, and nothing of what it does", () => {
  const line = html({ kind: "offer", idea });
  expect(line).toContain(
    "I have an idea for this app: a list of the jobs that are due. Do you want to see it?",
  );
  expect(line).toContain("Show me");
  expect(line).toContain("Not now");
  expect(line).not.toContain("<img");
});

test("shown: what, why, the change, its one question, and a picture that says whose app it is of", () => {
  const card = html({ kind: "idea", idea, passed: true }, [
    note("A filter would help."),
    note("x"),
  ]);
  for (const text of [
    "You passed on this one before.",
    idea.what,
    idea.why,
    "Add a tile to Dashboard",
    "When is a job finished?",
    "state: open",
    "state: done",
    "Not now",
    "/ideas/due.webp",
    "From an example app, not yours.",
    "2 things in the app are half done, the first: A filter would help.",
  ])
    expect(card).toContain(text);
  expect(card).not.toContain("Add it");
  const { question: _, ...plain } = idea;
  expect(html({ kind: "idea", idea: { ...plain, choices: [{ steps: [] }] } })).toContain("Add it");
  // While it is added, nothing more can be pressed.
  expect(html({ kind: "idea", idea, adding: true })).not.toContain("<button");
});

test("the topic is among the suggested ones only for the owner", () => {
  const chips = (ideas: boolean) =>
    renderToStaticMarkup(
      <ReadyChips open setOpen={() => {}} disabled={false} ideas={ideas} onPick={() => {}} />,
    );
  expect(chips(true)).toContain("Do you have an idea for my app?");
  expect(chips(false)).not.toContain("Do you have an idea");
});
