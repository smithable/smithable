// @vitest-environment jsdom

import { act, Suspense } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { RUNTIME } from "../../../packages/cli/src/preview-runtime";

test("highlighting server markup before a boundary hydrates leaves controls working", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const frame = document.body.appendChild(document.createElement("iframe"));
  const win = frame.contentWindow;
  if (!win) throw new Error("Missing frame");
  const doc = win.document;
  const clicked = vi.fn();
  const tree = (
    <Suspense fallback={null}>
      <button type="button" data-sm-concept="field:Enquiry.budget" onClick={clicked}>
        Budget
      </button>
    </Suspense>
  );
  doc.body.innerHTML = `<div id="root">${renderToString(tree)}</div>`;
  doc.body.dataset.hydrated = "true"; // The outer shell is ready, but this boundary is not.
  const timers = new Map<number, () => void>();
  let next = 0;
  const later = (fn: () => void) => {
    timers.set(++next, fn);
    return next;
  };
  const cancel = (id: number) => timers.delete(id);
  const css = { escape: (value: string) => value };
  const listeners: ((event: unknown) => void)[] = [];
  vi.spyOn(win, "addEventListener").mockImplementation((type, listener) => {
    if (type === "message" && typeof listener === "function")
      listeners.push(listener as (event: unknown) => void);
  });
  const runtime = new Function(
    "window",
    "document",
    "location",
    "history",
    "sessionStorage",
    "MutationObserver",
    "CSS",
    "setTimeout",
    "clearTimeout",
    RUNTIME,
  );
  runtime(
    win,
    doc,
    { pathname: "/", search: "", origin: "http://localhost:5173" },
    win.history,
    {},
    MutationObserver,
    css,
    later,
    cancel,
  );
  const field = doc.querySelector("button");
  if (!field) throw new Error("Missing field");
  for (const listener of listeners)
    listener({
      source: win.parent,
      origin: "http://localhost:5173",
      data: { type: "smithable:highlight", concepts: ["field:Enquiry.budget"], key: 1 },
    });
  expect(field.hasAttribute("data-sm-flash")).toBe(false);
  expect(doc.head.textContent).toContain('[data-sm-concept="field:Enquiry.budget"]{outline:3px');
  expect(win.getComputedStyle(field).outline).toContain("3px solid");
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const rootNode = doc.getElementById("root");
  if (!rootNode) throw new Error("Missing root");
  let root: ReturnType<typeof hydrateRoot>;
  await act(async () => {
    root = hydrateRoot(rootNode, tree);
  });
  for (const listener of listeners)
    listener({
      source: win.parent,
      origin: "http://localhost:5173",
      data: { type: "smithable:highlight", concepts: ["field:Enquiry.budget"], key: 2 },
    });
  expect(doc.head.textContent).toContain("animation:sm-flash-b 1.6s");
  expect(field.hasAttribute("data-sm-flash")).toBe(false);
  await act(async () => field.click());
  expect(clicked).toHaveBeenCalledOnce();
  expect(error).not.toHaveBeenCalled();
  act(() => root.unmount());
  error.mockRestore();
  frame.remove();
  vi.unstubAllGlobals();
});
