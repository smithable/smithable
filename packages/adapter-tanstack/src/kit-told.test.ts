import { afterEach, expect, test, vi } from "vitest";

// What changes without the focus moving is told in one region of the page (kit/announce.ts).
const path: string = "../templates/src/kit/announce.ts";
const { announce, ANNOUNCER } = (await import(path)) as {
  announce(text: string): void;
  ANNOUNCER: string;
};

type Region = { textContent: string };
/** A page with its region, and the open dialogs a test gives it. */
function page(dialogs: unknown[] = []) {
  const region: Region = { textContent: "before" };
  vi.stubGlobal("document", {
    querySelectorAll: () => dialogs,
    getElementById: (id: string) => (id === ANNOUNCER ? region : null),
    createElement: () => ({ textContent: "", setAttribute() {}, className: "" }),
  });
  return region;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("the region is emptied and then filled, so the same words twice are told twice", () => {
  vi.useFakeTimers();
  const region = page();
  announce("Sent");
  expect(region.textContent).toBe("");
  vi.runAllTimers();
  expect(region.textContent).toBe("Sent");
});

test("under an open dialog the words go into the dialog", () => {
  vi.useFakeTimers();
  const added: Region[] = [];
  const region = page([{ querySelector: () => null, append: (made: Region) => added.push(made) }]);
  announce("Sent");
  vi.runAllTimers();
  expect([added.map((r) => r.textContent), region.textContent]).toEqual([["Sent"], "before"]);
});
