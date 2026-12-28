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
  const Probe = ({ described, open }: { described?: string | undefined; open: string }) => {
    now = useAsked(described, read, open);
    return null;
  };
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(document.createElement("div"));
  onTestFinished(() => act(() => root.unmount()));
  const project = (described?: string, open = "a") =>
    act(() => root.render(<Probe described={described} open={open} />));
  project();
  return {
    project,
    get now() {
      return now;
    },
    open: (search: string) => act(() => now.open(search)),
    answer: (id: string, text: string) => act(async () => answers.get(id)?.(text)),
    typed: () => act(() => now.pass()),
    left: () => act(() => now.leave()),
    followed: () => act(() => now.follow()),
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
  for (const passed of ["typed", "left"] as const) {
    const s = studio();
    s.open("?ask=tidy-up");
    s[passed]();
    await s.answer("tidy-up", "Tidy up.");
    expect(s.now.asked).toBeUndefined();
    expect(s.now.line).toBeUndefined();
  }
});

/** Studio with a box of each project's own; the first one takes nothing yet. */
function boxes(described?: string) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  let answer!: (text: string) => void;
  const read = () => new Promise<string>((resolve) => (answer = resolve));
  let now!: ReturnType<typeof useAsked>;
  const Studio = ({ open, described }: { open: string; described?: string | undefined }) => {
    now = useAsked(described, read, open);
    return (
      <Ask
        key={open}
        making={open === "a"}
        asked={now.asked}
        onAsked={now.taken}
        onDone={() => {}}
      />
    );
  };
  const host = document.createElement("div");
  const root = createRoot(host);
  onTestFinished(() => act(() => root.unmount()));
  const project = (open: string, described?: string) =>
    act(() => root.render(<Studio open={open} described={described} />));
  project("a", described);
  return {
    project,
    get now() {
      return now;
    },
    box: () => host.querySelector("textarea")?.value,
    answer: (text: string) => act(async () => answer(text)),
  };
}

test("a waiting answer is not put into another project's empty box", async () => {
  const s = boxes();
  act(() => s.now.open("?ask=tidy-up"));
  await s.answer("Tidy up.");
  expect(s.now.asked).toBe("Tidy up.");
  s.project("b");
  expect(s.box()).toBe("");
  expect(s.now.asked).toBeUndefined();
});

test("a waiting description is not put into another project's empty box", () => {
  const s = boxes("A salon");
  expect(s.now.asked).toBe("A salon");
  s.project("b");
  expect(s.box()).toBe("");
  expect(s.now.asked).toBeUndefined();
});

test("a waiting answer is dropped on a change of project, and follows an arrived app", async () => {
  const s = studio();
  s.open("?ask=tidy-up");
  await s.answer("tidy-up", "Tidy up.");
  s.project(undefined, "arrived");
  s.followed();
  expect(s.now.asked).toBe("Tidy up.");
  s.project(undefined, "b");
  s.left();
  s.project(undefined, "arrived");
  expect(s.now.asked).toBeUndefined();
});

test("a waiting description is dropped on a change of project, and follows an arrived app", () => {
  const s = studio();
  s.project("A salon");
  s.project("A salon", "arrived");
  s.followed();
  expect(s.now.asked).toBe("A salon");
  s.project("A salon", "b");
  s.left();
  s.project("A salon", "arrived");
  expect(s.now.asked).toBeUndefined();
});

test("an answer before any project is open is for the first one", async () => {
  const s = studio();
  s.project(undefined, "");
  s.open("?ask=tidy-up");
  await s.answer("tidy-up", "Tidy up.");
  s.project(undefined, "a");
  expect(s.now.asked).toBe("Tidy up.");
  s.project(undefined, "b");
  expect(s.now.asked).toBeUndefined();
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

test("the line that quotes a link's offer goes on a change of project", async () => {
  const s = studio();
  s.open("?ask=tidy-up");
  await s.answer("tidy-up", "Tidy up.");
  s.took(false);
  s.project(undefined, "arrived");
  s.followed();
  expect(s.now.line).toBe("Tidy up.");
  s.project(undefined, "b");
  expect(s.now.line).toBeUndefined();
  s.left();
  s.project(undefined, "arrived");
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
