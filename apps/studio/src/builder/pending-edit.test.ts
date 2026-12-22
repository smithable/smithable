import { expect, test } from "vitest";
import * as rule from "./pending-edit";
import {
  type BoxText,
  type BoxWrite,
  begin,
  type Same,
  sameTrimmed,
  unsaved,
} from "./pending-edit";
import { sameValue } from "./TextBox";

// A plain text box's rule, unless a test names another.
const text = sameValue(false);
const follow = (box: BoxText, shown: string, same: Same = text) => rule.follow(box, shown, same);
const settle = (box: BoxText, write: BoxWrite, ok: boolean, same: Same = text) =>
  rule.settle(box, write, ok, same);
const typed = (box: BoxText, same: Same = text) => rule.typed(box, same);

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

test("a number typed another way is saved once that value is, and then followed on", () => {
  const number = sameValue(true);
  const at5 = follow({ seen: "1", text: "05" }, "5", number);
  expect(typed(at5, number)).toBe(false);
  const at6 = follow(at5, "6", number);
  expect(at6).toEqual({ seen: "6", text: "6" });
  expect(typed(at6, number)).toBe(false);
});

test("the same value typed another way: numbers only in a number box, spaces in both", () => {
  expect(sameValue(true)("05", "5")).toBe(true);
  expect(sameValue(false)("05", "5")).toBe(false);
  for (const numeric of [true, false]) {
    expect(sameValue(numeric)(" 5 ", "5")).toBe(true);
    expect(sameValue(numeric)("  ", "")).toBe(true);
    expect(sameValue(numeric)("5", "6")).toBe(false);
  }
  // Spaces that are saved can be taken away.
  expect(sameValue(false)("a", " a ")).toBe(false);
});

const writeB: BoxWrite = { text: "B", was: "A" };
const typedC: BoxText = { seen: "A", text: "C", write: writeB };

test("typed on, and made the saved value elsewhere, before the own write lands: the text stays", () => {
  const answeredLast = settle(follow(typedC, "C"), writeB, true);
  const answeredFirst = follow(settle(typedC, writeB, true), "C");
  for (const box of [answeredLast, answeredFirst]) {
    const landed = follow(box, "B");
    expect(landed).toEqual({ seen: "B", text: "C" });
    expect(typed(landed)).toBe(true);
    expect(follow(landed, "theirs")).toEqual({ seen: "theirs", text: "C" });
  }
});

test("an accepted value that never arrives: the box is not unsaved and follows on", () => {
  const settled = [
    settle(follow(typedC, "C"), writeB, true), // the newer text was saved elsewhere
    settle(follow({ ...typedC, text: "B" }, "theirs"), writeB, true), // nothing newer typed
  ];
  for (const box of settled) {
    expect(unsaved(box, text)).toBe(false);
    expect(follow(box, "later")).toEqual({ seen: "later", text: "later" });
  }
  // The other change put the old value back, so no new value is seen at all.
  const back = settle({ ...typedC, text: "B" }, writeB, true);
  expect(unsaved(back, text)).toBe(false);
  expect(follow(back, "later")).toEqual({ seen: "later", text: "later" });
  // Its value was here and was taken back before the answer: the value saved now is shown.
  const undone = follow(follow({ ...typedC, text: "B" }, "B"), "A");
  expect(settle(undone, writeB, true)).toEqual({ seen: "A", text: "A" });
});

test("two writes on their way, answered in the opposite order: the later one's value is shown", () => {
  const second: BoxWrite = { text: "C", was: "A" };
  const both = begin(typedC, second);
  expect(unsaved(both, text)).toBe(true);
  const answered = settle(settle(both, second, true), writeB, true);
  expect(answered.text).toBe("C");
  expect(unsaved(answered, text)).toBe(false);
  expect(follow(follow(answered, "B"), "C")).toEqual({ seen: "C", text: "C" });
  // The later one refused first: the earlier one's value is what is saved.
  const refused = settle(settle(both, second, false), writeB, true);
  expect(follow(refused, "B")).toEqual({ seen: "B", text: "B" });
});

test.each([false, true])(
  "a refused second write preserves the retyped saved value when the first one lands (first answered: %s)",
  (answeredFirst) => {
    const writeC = { text: "C", was: "A" };
    const retyped = { ...begin(typedC, writeC), text: "A" };
    const answered = answeredFirst
      ? settle(settle(retyped, writeB, true), writeC, false)
      : settle(settle(retyped, writeC, false), writeB, true);
    const landed = follow(answered, "B");
    expect(landed.text).toBe("A");
    expect(unsaved(landed, text)).toBe(true);
    const writeA = { text: "A", was: "B" };
    expect(unsaved(settle(follow(begin(landed, writeA), "A"), writeA, true), text)).toBe(false);
  },
);

test("only a project read started after acceptance can settle the old value without seeing the write", () => {
  const retyped = { ...typedC, text: "A" };
  const answered = rule.settle(retyped, writeB, true, text, 2);
  const stale = rule.follow(answered, "A", text, 1);
  expect(unsaved(stale, text)).toBe(true);
  const landed = rule.follow(stale, "B", text, 2);
  expect(landed.text).toBe("A");
  expect(unsaved(landed, text)).toBe(true);

  const restored = rule.follow(stale, "A", text, 3);
  expect(restored.text).toBe("A");
  expect(unsaved(restored, text)).toBe(false);
  expect(typed(restored)).toBe(false);
  expect(rule.follow(restored, "B", text, 1)).toBe(restored);
  const unrelated = { seen: "other", text: "draft" };
  expect(rule.follow(unrelated, "other", text, 3)).toBe(unrelated);
});

test("resubmitting the displayed value while an earlier write could replace it stays pending", () => {
  const writeA = { text: "A", was: "A" };
  const writingA = begin({ ...typedC, text: "A" }, writeA);
  expect(typed(writingA)).toBe(false);
  expect(unsaved(writingA, text)).toBe(true);
  expect(unsaved(settle(writingA, writeB, false), text)).toBe(false);
});

test("an input saved without the spaces around it: a draft with only those more is the value", () => {
  for (const [draft, shown] of [
    [" mine ", "mine"],
    ["mine", " mine "],
  ] as const) {
    const next = follow({ seen: "old", text: draft }, shown, sameTrimmed);
    expect(next).toEqual({ seen: shown, text: shown });
    expect(unsaved(next, sameTrimmed)).toBe(false);
    expect(follow(next, "theirs", sameTrimmed).text).toBe("theirs");
  }
  // Spaces added to the saved value are no edit either, so the box still follows.
  expect(follow({ seen: "old", text: "old " }, "theirs", sameTrimmed).text).toBe("theirs");
  expect(follow({ seen: "old", text: " mine " }, "theirs", sameTrimmed).text).toBe(" mine ");
});
