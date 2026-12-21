import { type ComponentProps, type ReactElement, useRef } from "react";
import { expect, test, vi } from "vitest";
import { type BoxText, useBoxText } from "./pending-edit";
import { TextBox } from "./TextBox";

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useContext: () => 0,
  useId: () => "text-box",
  useRef: vi.fn(),
}));

vi.mock("./pending-edit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./pending-edit")>()),
  useBoxText: vi.fn(),
}));

test("Enter followed by blur before or after a render only submits once", () => {
  let state: BoxText = { seen: "A", text: "B" };
  vi.mocked(useRef).mockReturnValue({ current: undefined });
  vi.mocked(useBoxText).mockImplementation(() => [
    state,
    (update) => {
      state = typeof update === "function" ? update(state) : update;
    },
  ]);
  const onCommit = vi.fn(() => new Promise<boolean>(() => {}));
  const input = () =>
    TextBox({ label: "Name", value: "A", numeric: false, onCommit }).props
      .children[0] as ReactElement<ComponentProps<"input">>;

  const before = input().props;
  before.onKeyDown?.({ key: "Enter" } as Parameters<NonNullable<typeof before.onKeyDown>>[0]);
  before.onBlur?.({} as Parameters<NonNullable<typeof before.onBlur>>[0]);
  input().props.onBlur?.({} as Parameters<NonNullable<typeof before.onBlur>>[0]);
  expect(onCommit).toHaveBeenCalledTimes(1);
  expect(onCommit).toHaveBeenCalledWith("B", expect.any(Function));
});
