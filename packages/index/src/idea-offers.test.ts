// When an idea comes unasked: the week, at once after adding one, once each, and two No in a row.
import { expect, test } from "vitest";
import {
  IDEA_PACE,
  ideaDue,
  ideaMemory,
  quietMoment,
  rememberIdea,
  unaskedIdeas,
} from "./idea-offers.js";
import { IDEAS } from "./ideas.js";

const start = Date.parse("2026-12-26T09:00:00Z");
const at = (days: number) => new Date(start + days * 86_400_000);
const none = ideaMemory(undefined);

test("the first may come at once, the next a week after it, answered or not", () => {
  expect(ideaDue(none, at(0))).toBe(true);
  const offered = rememberIdea(none, { did: "offered", id: "calendar" }, at(0));
  expect(ideaDue(offered, at(6.99))).toBe(false);
  expect(ideaDue(offered, at(7))).toBe(true);
  const passed = rememberIdea(offered, { did: "passed", id: "calendar" }, at(1));
  expect(ideaDue(passed, at(6.99))).toBe(false);
  expect(ideaDue(passed, at(7))).toBe(true);
});

test("adding one brings the next at once, unasked ones each only once", () => {
  let memory = rememberIdea(none, { did: "offered", id: "calendar" }, at(0));
  memory = rememberIdea(memory, { did: "added", id: "calendar" }, at(0));
  expect(ideaDue(memory, at(0))).toBe(true);
  expect(unaskedIdeas(memory)).toEqual(IDEAS.filter((id) => id !== "calendar"));
  memory = rememberIdea(memory, { did: "offered", id: "due" }, at(0));
  memory = rememberIdea(memory, { did: "passed", id: "trash" }, at(0));
  expect(unaskedIdeas(memory)).toEqual(
    IDEAS.filter((id) => !["calendar", "due", "trash"].includes(id)),
  );
});

test("two put away in a row end them, until the owner asks or adds one", () => {
  const one = rememberIdea(none, { did: "passed", id: "calendar" }, at(0));
  // The same No said twice, as from two tabs, is one.
  expect(rememberIdea(one, { did: "passed", id: "calendar" }, at(0))).toEqual(one);
  const two = rememberIdea(one, { did: "passed", id: "due" }, at(8));
  expect(ideaDue(one, at(30))).toBe(true);
  expect(ideaDue(two, at(400))).toBe(false);
  expect(ideaDue(rememberIdea(two, { did: "asked" }, at(30)), at(30))).toBe(true);
  expect(ideaDue(rememberIdea(two, { did: "added", id: "trash" }, at(30)), at(30))).toBe(true);
  // One added between the two: not in a row.
  const between = rememberIdea(one, { did: "added", id: "trash" }, at(1));
  expect(ideaDue(rememberIdea(between, { did: "passed", id: "due" }, at(2)), at(9))).toBe(true);
});

test("a week of rest after feedback, also when an idea was just added", () => {
  let memory = rememberIdea(none, { did: "feedback" }, at(0));
  memory = rememberIdea(memory, { did: "added", id: "due" }, at(1));
  expect(ideaDue(memory, at(6))).toBe(false);
  expect(ideaDue(memory, at(7))).toBe(true);
});

test("what was kept is read as far as it can be", () => {
  const kept = rememberIdea(
    rememberIdea(none, { did: "offered", id: "due" }, at(0)),
    { did: "feedback" },
    at(0),
  );
  expect(ideaMemory(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
  for (const broken of [null, "x", 3, [], { offered: "due", passes: "two", last: "soon" }])
    expect(ideaMemory(broken)).toEqual(none);
  expect(ideaMemory({ offered: ["due", "no-such", 4] }).offered).toEqual(["due"]);
});

test("only at a quiet moment: five active minutes, nothing going on, twenty seconds since the last act", () => {
  const calm = { activeMinutes: IDEA_PACE.activeMinutes, lastAct: 0, added: false, taken: false };
  expect(quietMoment(calm, 20_000)).toBe(true);
  expect(quietMoment(calm, 19_999)).toBe(false);
  expect(quietMoment({ ...calm, taken: true }, 3_600_000)).toBe(false);
  expect(quietMoment({ ...calm, activeMinutes: 4 }, 3_600_000)).toBe(false);
  // After one was added, the next waits only for the quiet.
  expect(quietMoment({ ...calm, activeMinutes: 0, added: true }, 20_000)).toBe(true);
  expect(quietMoment({ ...calm, activeMinutes: 0, added: true }, 5_000)).toBe(false);
});
