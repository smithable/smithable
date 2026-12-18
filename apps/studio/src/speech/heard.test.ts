import { expect, test } from "vitest";
import { afterEdit } from "./heard";

const said = "show orders";

test("an insertion keeps the dictated stretches, shifted (T4186)", () => {
  // Typed after, typed before, typed in the middle of what was heard.
  expect(afterEdit([[0, 11]], said, `${said} today`, [11, 11])).toEqual([[0, 11]]);
  expect(afterEdit([[0, 11]], said, `please ${said}`, [0, 0])).toEqual([[7, 18]]);
  expect(afterEdit([[0, 11]], said, "show all orders", [5, 5])).toEqual([
    [0, 5],
    [9, 15],
  ]);
});

test("the same before and after is an insertion or a replacement by the selection (T4186)", () => {
  // "s" typed in front of "how", or "how" selected and "show" pasted over it: the same two strings.
  expect(afterEdit([[0, 3]], "how", "show", [0, 0])).toEqual([[1, 4]]);
  expect(afterEdit([[0, 3]], "how", "show", [0, 3])).toEqual([]);
  // The selection of a replacement that shares words with what it replaces.
  expect(afterEdit([[0, 11]], said, "show invoices", [0, 11])).toEqual([]);
  expect(afterEdit([[0, 11]], said, "show invoices", [5, 11])).toEqual([[0, 5]]);
});

test("a correction in the middle leaves the rest dictated; deleting what was heard leaves typed (T4186)", () => {
  const long = "how do a user add a new add";
  expect(afterEdit([[0, 27]], long, "how does a user add a new add", [6, 6])).toEqual([
    [0, 6],
    [8, 29],
  ]);
  // Typed words after the heard ones, then the heard ones deleted (selected, or by the keys).
  const both = `${said} today please`;
  expect(afterEdit([[0, 11]], both, "today please", [0, 12])).toEqual([]);
  expect(afterEdit([[0, 11]], both, "today please")).toEqual([]);
  expect(afterEdit([[0, 11]], said, "", [0, 11])).toEqual([]);
});

test("a selection that does not fit the edit is ignored (T4186)", () => {
  expect(afterEdit([[0, 11]], said, `${said}!`, [0, 4])).toEqual([[0, 11]]);
});
