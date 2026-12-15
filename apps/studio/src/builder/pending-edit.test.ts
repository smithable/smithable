import { expect, test } from "vitest";
import { type BoxText, type BoxWrite, follow, settle, typed } from "./pending-edit";

const untouched: BoxText = { seen: "old", text: "old" };
const edited: BoxText = { seen: "old", text: "mine" };
const write: BoxWrite = { text: "mine", was: "old" };
const writing: BoxText = { ...edited, write };

test("untouched: the box follows a value changed elsewhere, and leaving it writes nothing", () => {
  expect(typed(untouched)).toBe(false);
  const next = follow(untouched, "theirs");
  expect(next).toEqual({ seen: "theirs", text: "theirs" });
  expect(typed(next)).toBe(false);
  expect(follow(next, "")).toEqual({ seen: "", text: "" });
});

test("the same value again changes nothing", () => {
  for (const box of [untouched, edited, writing]) expect(follow(box, "old")).toBe(box);
});

test("typed: the text is kept when the value changes elsewhere, and is still to be written", () => {
  const next = follow(edited, "theirs");
  expect(next).toEqual({ seen: "theirs", text: "mine" });
  expect(typed(next)).toBe(true);
});

test("typed: a value that becomes what was typed leaves nothing to write, and is followed on", () => {
  for (const text of ["mine", " mine "]) {
    const next = follow({ seen: "old", text }, "mine");
    expect(next).toEqual({ seen: "mine", text: "mine" });
    expect(follow(next, "theirs").text).toBe("theirs");
  }
});

test("write on its way: leaving the box again does not write the same text twice", () => {
  expect(typed(writing)).toBe(false);
});

test("write accepted: the box shows the saved value, whichever of the two comes first", () => {
  const spaced = { text: " mine ", was: "old" };
  const box: BoxText = { seen: "old", text: " mine ", write: spaced };
  const saved = { seen: "mine", text: "mine" };
  expect(settle(follow(box, "mine"), spaced, true)).toEqual(saved);
  const answered = settle(box, spaced, true);
  expect(answered.text).toBe(" mine ");
  expect(typed(answered)).toBe(false);
  expect(follow(answered, "mine")).toEqual(saved);
});

test("write refused: the box goes back to the value saved now", () => {
  expect(settle(writing, write, false)).toEqual(untouched);
  const changed = follow(writing, "theirs");
  expect(changed.text).toBe("mine");
  expect(settle(changed, write, false)).toEqual({ seen: "theirs", text: "theirs" });
});

test("value changed elsewhere before an accepted write lands: the write's value is shown", () => {
  const next = settle(follow(writing, "theirs"), write, true);
  expect(follow(next, "mine")).toEqual({ seen: "mine", text: "mine" });
});

test("typed on while a write is on its way: the newer text stays, accepted or refused", () => {
  const more = { ...writing, text: "mine too" };
  expect(typed(more)).toBe(true);
  expect(settle(follow(more, "mine"), write, true)).toEqual({ seen: "mine", text: "mine too" });
  const early = settle(more, write, true);
  expect(follow(early, "mine")).toEqual({ seen: "mine", text: "mine too" });
  expect(settle(more, write, false)).toEqual({ seen: "old", text: "mine too" });
});

test("the old text typed back while a write is on its way is an edit, until that is refused", () => {
  const back = { ...writing, text: "old" };
  expect(typed(back)).toBe(true);
  expect(settle(follow(back, "mine"), write, true)).toEqual({ seen: "mine", text: "old" });
  expect(follow(settle(back, write, true), "mine")).toEqual({ seen: "mine", text: "old" });
  expect(typed(settle(back, write, false))).toBe(false);
});

test("typed on after the write was accepted, before its value is here: the text stays", () => {
  const answered = { ...settle(writing, write, true), text: "mine too" };
  expect(follow(answered, "mine")).toEqual({ seen: "mine", text: "mine too" });
});

test("a second write on its way: the first one's answer does not touch it", () => {
  const second = { text: "mine too", was: "old" };
  const box: BoxText = { seen: "old", text: "mine too", write: second };
  for (const ok of [true, false]) expect(settle(box, write, ok)).toBe(box);
  expect(settle(follow(box, "mine"), second, false)).toEqual({ seen: "mine", text: "mine" });
});
