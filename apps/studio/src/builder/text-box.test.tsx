// @vitest-environment jsdom

import { act, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { expect, onTestFinished, test, vi } from "vitest";
import { PendingEdits, ProjectRead } from "./pending-edit";
import { TextBox } from "./TextBox";

type Commit = ComponentProps<typeof TextBox>["onCommit"];

function mountBox(onCommit: Commit) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const report = vi.fn<(id: string, pending: boolean) => void>();
  const show = (value: string, read: number) =>
    root.render(
      <PendingEdits.Provider value={report}>
        <ProjectRead.Provider value={read}>
          <TextBox label="Name" value={value} numeric={false} onCommit={onCommit} />
        </ProjectRead.Provider>
      </PendingEdits.Provider>,
    );
  onTestFinished(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });
  act(() => show("A", 0));
  const input = container.querySelector("input");
  if (!input) throw new Error("Missing text box");
  const type = (text: string) => {
    // Use the native setter so React detects the input event as a user's edit.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const enter = () => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  };
  return { input, type, enter, show, report };
}

test.each(["before", "after"])("Enter and blur %s the next render submit once", async (when) => {
  const onCommit = vi.fn<Commit>(async () => true);
  const { input, type, enter } = mountBox(onCommit);
  input.focus();
  act(() => type("B"));

  await act(async () => {
    enter();
    if (when === "before") input.blur();
  });
  if (when === "after") act(() => input.blur());

  expect(onCommit).toHaveBeenCalledExactlyOnceWith("B", expect.any(Function));
});

test("after B lands, refusal of C restores B when nothing else was typed", async () => {
  const writes: { onRead: Parameters<Commit>[1]; answer: (ok: boolean) => void }[] = [];
  const onCommit = vi.fn<Commit>(
    (_, onRead) => new Promise((answer) => writes.push({ onRead, answer })),
  );
  const { input, type, enter, show, report } = mountBox(onCommit);
  input.focus();
  act(() => type("B"));
  act(enter);
  act(() => type("C"));
  act(enter);
  expect(onCommit.mock.calls.map(([value]) => value)).toEqual(["B", "C"]);

  await act(async () => {
    writes[0].onRead?.(1);
    show("B", 1);
    writes[0].answer(true);
  });
  expect(input.value).toBe("C");
  expect(report).toHaveBeenLastCalledWith(expect.any(String), true);

  await act(async () => writes[1].answer(false));
  expect(input.value).toBe("B");
  expect(report).toHaveBeenLastCalledWith(expect.any(String), false);
});
