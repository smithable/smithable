// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, onTestFinished, test, vi } from "vitest";
import { Ask } from "./builder/Ask";
import { useAsked } from "./use-asked";

/** The hook as Studio holds it, with the service's answers given by the test, when it likes. */
function studio() {
  const answers = new Map<string, (text?: string) => void>();
  const read = (id: string) =>
    new Promise<string | undefined>((resolve) => answers.set(id, resolve));
  let now!: ReturnType<typeof useAsked>;
  const Probe = ({ described }: { described?: string | undefined }) => {
    now = useAsked(described, read);
    return null;
  };
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(document.createElement("div"));
  onTestFinished(() => act(() => root.unmount()));
  const project = (described?: string) => act(() => root.render(<Probe described={described} />));
  project();
  return {
    project,
    get now() {
      return now;
    },
    open: (search: string) => act(() => now.open(search)),
    answer: (id: string, text: string) => act(async () => answers.get(id)?.(text)),
    typed: () => act(() => now.pass()),
    took: (put: boolean) => act(() => now.taken(put)),
  };
}

test("the link's words wait for the box until it takes them", async () => {
  const s = studio();
  s.open("?ask=tidy-up");
  await s.answer("tidy-up", "Tidy up.");
  expect(s.now.asked).toBe("Tidy up.");
  s.took(true);
  expect(s.now.asked).toBeUndefined();
  expect(s.now.line).toBeUndefined();
});

test("an answer after the person typed, or opened another project, is dropped", async () => {
  const s = studio();
  s.open("?ask=tidy-up");
  s.typed();
  await s.answer("tidy-up", "Tidy up.");
  expect(s.now.asked).toBeUndefined();
  expect(s.now.line).toBeUndefined();
});

test("an earlier id's answer is dropped once another id is opened, whichever comes first", async () => {
  const s = studio();
  s.open("?ask=first");
  s.open("?ask=second");
  await s.answer("second", "The second.");
  await s.answer("first", "The first.");
  expect(s.now.asked).toBe("The second.");

  const none = studio();
  none.open("?ask=first");
  none.open("?ask=Not%20an%20id");
  await none.answer("first", "The first.");
  expect(none.now.asked).toBeUndefined();
});

test("a late answer does not overwrite the restored description", async () => {
  const s = studio();
  s.open("?ask=tidy-up");
  s.project("A salon");
  await s.answer("tidy-up", "Tidy up.");
  expect(s.now.asked).toBe("A salon");
  // The box takes the description; the link's words come after it, and are only shown.
  s.took(true);
  expect(s.now.asked).toBe("Tidy up.");
  s.took(false);
  expect(s.now.asked).toBeUndefined();
  expect(s.now.line).toBe("Tidy up.");
});

test("the restored description is cleared once it has been sent", () => {
  const s = studio();
  s.project("A salon");
  expect(s.now.asked).toBe("A salon");
  s.project();
  expect(s.now.asked).toBeUndefined();
});

test("the line that quotes the description goes once it has been sent", () => {
  const s = studio();
  s.project("A salon");
  s.took(false);
  expect(s.now.line).toBe("A salon");
  s.project();
  expect(s.now.line).toBeUndefined();
});

test("typing in Smith's box is reported", () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  const onTyped = vi.fn();
  act(() => root.render(<Ask making onDone={() => {}} onTyped={onTyped} />));
  const box = host.querySelector("textarea") as HTMLTextAreaElement;
  // React reads the value's own setter to tell a change.
  const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  act(() => {
    set?.call(box, "Make the hea");
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(onTyped).toHaveBeenCalled();
});
