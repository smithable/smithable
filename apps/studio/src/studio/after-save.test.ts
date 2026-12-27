import { expect, test } from "vitest";
import { afterSave, draftOver } from "./Code";

const old = "app:\n  name: Shop\n";
const out = "app:\n  name: Store\n";
// As typed, with spaces the save takes away.
const sent = { text: "app:\n  name:   Store\n", out };
const begun = { base: old, revision: "r1", lookProject: "p1" };
const now = { saved: out, revision: "r2", lookProject: "p2" };

test("the text sent is dropped: the editor shows the file as saved", () => {
  const draft = afterSave({ ...begun, text: sent.text }, sent, now);
  expect(draft).toBeUndefined();
  expect(draftOver(draft, now.saved)).toEqual({ text: out, base: out });
});

test("text typed on is kept on the saved file and its revision, so it can be saved", () => {
  const text = `${sent.text}# more\n`;
  expect(afterSave({ ...begun, text }, sent, now)).toEqual({
    text,
    base: out,
    revision: "r2",
    lookProject: "p2",
  });
});

test("the old text typed back during the save is an edit of the saved file", () => {
  expect(afterSave({ ...begun, text: old }, sent, now)).toMatchObject({ text: old, base: out });
});

test("typed on to exactly the saved file, or discarded: nothing is left to save", () => {
  expect(afterSave({ ...begun, text: out }, sent, now)).toBeUndefined();
  expect(afterSave(undefined, sent, now)).toBeUndefined();
});

test("another change of the file after the save is not written over: the draft keeps its start", () => {
  const draft = { ...begun, text: `${out}# more\n` };
  expect(afterSave(draft, sent, { ...now, saved: "app:\n  name: Theirs\n" })).toBe(draft);
});
