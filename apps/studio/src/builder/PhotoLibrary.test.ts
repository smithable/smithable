import { expect, test } from "vitest";
import { placeName, tileStep } from "./PhotoLibrary";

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

test("a use is named by page, section and slot, a film as the video", () => {
  expect(placeName(["pages", "home", "hero", "image"])).toBe("the picture of hero on home");
  expect(placeName(["pages", "home", "hero", "image", "film"])).toBe("the video of hero on home");
  expect(placeName(["pages", "home", "gallery", "items", "1", "image"])).toBe(
    "picture 2 of gallery on home",
  );
});
