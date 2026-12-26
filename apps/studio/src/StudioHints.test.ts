import { beforeEach, expect, test, vi } from "vitest";
import { useStudioHint } from "./StudioHints";

const hooks = vi.hoisted(() => ({ index: 0, values: [] as unknown[] }));

vi.mock("react", () => {
  const slot = (value: unknown) => {
    const index = hooks.index++;
    if (!(index in hooks.values)) hooks.values[index] = value;
    return index;
  };
  return {
    useCallback: (callback: unknown) => callback,
    useEffect: () => {},
    useRef: (value: unknown) => hooks.values[slot({ current: value })],
    useState: (value: unknown) => {
      const index = slot(value);
      return [
        hooks.values[index],
        (next: unknown) => {
          hooks.values[index] = next;
        },
      ];
    },
  };
});

const hints = () => {
  hooks.index = 0;
  return useStudioHint();
};

beforeEach(() => {
  hooks.values = [];
});

test("switching panes clears the old queue and keeps the new hint when an old timer fires", () => {
  const old = hints();
  old.reveal("selection");
  old.reveal("change-applied");
  expect(hints().active).toBe("selection");

  old.clear();
  expect(hints().active).toBeUndefined();
  hints().reveal("settings-opened");
  old.dismiss("selection");
  expect(hints().active).toBe("settings-opened");

  hints().dismiss("settings-opened");
  expect(hints().active).toBeUndefined();
  hints().reveal("change-applied");
  expect(hints().active).toBe("change-applied");
});
