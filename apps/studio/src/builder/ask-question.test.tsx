// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, onTestFinished, test, vi } from "vitest";
import { type Assumption, api, type Proposal } from "../api";
import { Ask } from "./Ask";
import type { Showing } from "./Presentation";

beforeEach(() => void Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }));

const asked = [
  { part: "visitors", question: "Who reads it?", chosen: "All", options: ["Only me"] },
  { part: "visitors", question: "A phone number?", chosen: "None", options: ["Add a number"] },
] as Assumption[];

/** The first questions on the overlay, with Smith's own question back for the second's answer. */
function firstQuestions(question: Partial<Extract<Proposal, { kind: "question" }>>) {
  const send = vi.spyOn(api, "ask").mockResolvedValue({
    kind: "question",
    id: "q",
    question: "What number should the site show?",
    options: [],
    usage: "",
    ...question,
  } as never);
  const settled = new Map<string, string>();
  const show = {
    parts: [{ part: "visitors", text: "What can visitors see?" }],
    said: 1,
    going: true,
    settled,
    leftOpen: [],
    voice: () => {},
    settle: (a: Assumption, answer: string) => settled.set(a.question, answer),
    markRuns: () => {},
  } as unknown as Showing;
  const host = document.createElement("div");
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    vi.restoreAllMocks();
  });
  const ready = { name: "Rör", parts: show.parts, questions: [], improvements: [] } as never;
  act(() => root.render(<Ask stage="overlay" ready={ready} show={show} assumptions={asked} />));
  const button = (text: string) =>
    [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
  return {
    send,
    box: () => host.querySelector<HTMLTextAreaElement>("textarea"),
    press: (text: string) => act(async () => button(text)?.click()),
    text: () => host.textContent ?? "",
  };
}

test("a question of Smith's own has its box while the first questions wait (T7333)", async () => {
  const s = firstQuestions({});
  expect(s.box()).toBeNull();
  await s.press("Add a number");
  expect(s.text()).toContain("What number should the site show?");
  expect(s.box()).not.toBeNull();
  expect(s.box()?.disabled).toBe(false);
});

test("an answer with a gap opens the box with its words and is not sent (T7333)", async () => {
  const s = firstQuestions({ options: ["Here is the number: …", "Leave it out"] });
  await s.press("Add a number");
  expect(s.send).toHaveBeenCalledTimes(1);
  await s.press("Here is the number: …");
  expect(s.send).toHaveBeenCalledTimes(1);
  expect(s.box()?.value).toBe("Here is the number: ");
  await s.press("Leave it out");
  expect(s.send).toHaveBeenCalledTimes(2);
});
