import { expect, test } from "vitest";
import { stillSpoken } from "./heard";

const said = "how do a user add a new add";

test("an edit that keeps most of what was heard leaves it spoken (T4186)", () => {
  // A word corrected in the middle, words added around it, a word cut at the end.
  expect(stillSpoken(said, "how does a user add a new add")).toBe(true);
  expect(stillSpoken(said, `Please: ${said}?`)).toBe(true);
  expect(stillSpoken(said, "how do a user add a new")).toBe(true);
  expect(stillSpoken(said, said)).toBe(true);
});

test("a replacement is not spoken, even when it shares letters with what was heard (T4186)", () => {
  // Select all and type over it: "show" contains "how", but nothing of the box is kept.
  expect(stillSpoken("how", "Show orders")).toBe(false);
  expect(stillSpoken(said, "Show orders")).toBe(false);
  expect(stillSpoken(said, "Add a field called ad to Order")).toBe(false);
  expect(stillSpoken(said, "")).toBe(false);
  expect(stillSpoken("", "typed from nothing")).toBe(false);
});
