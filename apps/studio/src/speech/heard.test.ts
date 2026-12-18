import { expect, test } from "vitest";
import { stillSpoken } from "./heard";

const said = "show orders";

test("words added at the end or the start keep what was heard dictated (T4186)", () => {
  expect(stillSpoken(said, `${said} today please`)).toBe(true);
  expect(stillSpoken(said, `please ${said}`)).toBe(true);
  expect(stillSpoken(said, said)).toBe(true);
});

test("any other edit leaves the box as typed, so typed words are never called dictated (T4186)", () => {
  // Typed at the end, then the heard words deleted: only typed words are left.
  expect(stillSpoken(`${said} today please`, "today please")).toBe(false);
  // Select all and paste over it, though the new words overlap the old.
  expect(stillSpoken(said, "show invoices")).toBe(false);
  expect(stillSpoken("how", "Show orders")).toBe(false);
  // A correction in the middle, an emptied box, a box that was empty.
  expect(stillSpoken("how do a user add", "how does a user add")).toBe(false);
  expect(stillSpoken(said, "")).toBe(false);
  expect(stillSpoken("", "typed from nothing")).toBe(false);
});
