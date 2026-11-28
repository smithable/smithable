import { expect, test } from "vitest";
import { tileStep } from "./PhotoLibrary";

test("the arrow keys move between the library's tiles and stop at its edges", () => {
  // Seven tiles in rows of three.
  expect(tileStep("ArrowRight", 0, 7, 3)).toBe(1);
  expect(tileStep("ArrowLeft", 0, 7, 3)).toBe(0);
  expect(tileStep("ArrowDown", 1, 7, 3)).toBe(4);
  expect(tileStep("ArrowDown", 4, 7, 3)).toBe(4);
  expect(tileStep("ArrowUp", 4, 7, 3)).toBe(1);
  expect(tileStep("ArrowRight", 6, 7, 3)).toBe(6);
  expect(tileStep("Enter", 2, 7, 3)).toBe(2);
});
