import { expect, test } from "vitest";
import { spokenIn } from "./heard";

test("a request that still holds heard words is dictated, whatever was typed around them (T4186)", () => {
  const heard = ["how do a user add a new add"];
  expect(spokenIn("how do a user add a new add", heard)).toBe(true);
  expect(spokenIn("Please: How do a user  add a new add?", heard)).toBe(true);
  // Two pieces, one of them edited away: the other is still heard.
  expect(spokenIn("show orders and typed words", ["show orders", "and more"])).toBe(true);
});

test("a typed, replaced or clicked request is not dictated (T4186)", () => {
  const heard = ["how do a user add a new add"];
  expect(spokenIn("", heard)).toBe(false);
  // Select all and type over it, or a ready prompt put in its place.
  expect(spokenIn("Add a field called ad to Order", heard)).toBe(false);
  expect(spokenIn("Make the headline bigger", heard)).toBe(false);
  // Nothing heard, nothing dictated; an empty piece never matches.
  expect(spokenIn("anything", [])).toBe(false);
  expect(spokenIn("anything", ["  "])).toBe(false);
});
