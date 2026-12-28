// A place or a thing has one name in Studio (T5765): the names it had before are not written again.
import { describe, expect, test } from "vitest";
import { MEDIA_LIBRARY } from "./builder/photo-library";

const sources = import.meta.glob(["./**/*.{ts,tsx}", "!./**/*.test.{ts,tsx}"], {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

describe("names of places and things", () => {
  test.each([
    ["where pictures are kept", /photo library|Photos and videos|[Yy]our library|"Project files"/],
    ["pictures from others", /public image catalog/i],
    ["a field that points at a record", /matching references|Choose a reference|this reference/],
    ["what is chosen now", /Here now/],
    ["a place Builder does not have", /\bin Settings\b/],
  ])("%s", (_, old) => {
    expect(Object.keys(sources).filter((file) => old.test(sources[file] ?? ""))).toEqual([]);
  });

  test("the button, the window and the messages name the library alike", () => {
    expect(MEDIA_LIBRARY).toBe("Media library");
  });
});
