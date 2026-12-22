import { expect, test, vi } from "vitest";
import { closerStore } from "./closer";

test("Smith's panel is told which request a stronger model has", () => {
  const heard = vi.fn();
  const stop = closerStore.subscribe(heard);
  closerStore.set("a1");
  expect(closerStore.get()).toBe("a1");
  expect(heard).toHaveBeenCalledTimes(1);
  stop();
  closerStore.set("a2");
  expect(heard).toHaveBeenCalledTimes(1);
});
