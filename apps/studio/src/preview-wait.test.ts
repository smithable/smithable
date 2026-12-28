import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type PreviewWait, previewWait } from "./preview-wait";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function wait() {
  const said: PreviewWait[] = [];
  return { said, now: () => said.at(-1), ...previewWait((w) => said.push(w)) };
}

test("a reload that comes in time ends the wait, and nothing is late after it", () => {
  const w = wait();
  w.expect();
  vi.advanceTimersByTime(3_000);
  w.arrived();
  vi.advanceTimersByTime(60_000);
  expect(w.said).toEqual(["updating", "none"]);
});

test("a slow reload is late, not done, until it comes", () => {
  const w = wait();
  w.expect();
  vi.advanceTimersByTime(14_999);
  expect(w.now()).toBe("updating");
  vi.advanceTimersByTime(1);
  expect(w.now()).toBe("late");
  vi.advanceTimersByTime(40_000);
  expect(w.now()).toBe("late");
  w.arrived();
  expect(w.now()).toBe("none");
});

test("a second change starts the wait again, and takes back a late one", () => {
  const w = wait();
  w.expect();
  vi.advanceTimersByTime(10_000);
  w.expect();
  vi.advanceTimersByTime(10_000);
  expect(w.now()).toBe("updating");
  vi.advanceTimersByTime(5_000);
  expect(w.now()).toBe("late");
  w.expect();
  expect(w.now()).toBe("updating");
});

test("a reload that never comes stays late", () => {
  const w = wait();
  w.expect();
  vi.advanceTimersByTime(10 * 60_000);
  expect(w.said).toEqual(["updating", "late"]);
});
