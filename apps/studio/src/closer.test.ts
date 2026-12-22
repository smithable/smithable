import { expect, test, vi } from "vitest";
import { closerStore } from "./closer";

test("Smith's panel is told when a stronger model has the request, and when a new one is sent", () => {
  const heard = vi.fn();
  const stop = closerStore.subscribe(heard);
  closerStore.set(true);
  expect(closerStore.get()).toBe(true);
  closerStore.set(false);
  expect(closerStore.get()).toBe(false);
  expect(heard).toHaveBeenCalledTimes(2);
  stop();
  closerStore.set(false);
  expect(heard).toHaveBeenCalledTimes(2);
});
