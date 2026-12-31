// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "./api";
import { Preview } from "./shared";

const url = "http://localhost:5761";
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(api, "previewAnswers").mockResolvedValue({ ok: true });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function render(version: number, selecting = false, updating = false) {
  await act(async () =>
    root.render(
      <Preview
        url={url}
        version={version}
        selecting={selecting}
        updating={updating}
        addressHost={null}
        onShowPage={() => {}}
      />,
    ),
  );
  const frame = container.querySelector<HTMLIFrameElement>('iframe[title="App preview"]');
  if (!frame?.contentWindow) throw new Error("Missing preview frame");
  return frame.contentWindow;
}

function reply(source: Window, data: object) {
  act(() =>
    window.dispatchEvent(
      new MessageEvent("message", {
        source,
        origin: url,
        data: { source: "smithable-preview", ...data },
      }),
    ),
  );
}

function ready(source: Window) {
  const send = vi.spyOn(source, "postMessage");
  reply(source, { type: "ready" });
  return send.mock.lastCall?.[0].request;
}

const inert = () => container.querySelector('iframe[title="App preview"]')?.hasAttribute("inert");

test("the replacement blocks input immediately and waits for its latest Select mode", async () => {
  const old = await render(0);
  const initial = ready(old);
  reply(old, { type: "select-mode-applied", request: initial });
  expect(inert()).toBe(false);
  await render(0, false, true);
  expect(inert()).toBe(true);
  expect(container.textContent).toContain("Updating the preview…");

  const current = await render(1, true);
  expect(container.querySelector('iframe[title="Previous preview"]')).not.toBeNull();
  const previous = ready(current);
  await render(1, false);
  const request = ready(current);
  reply(old, { type: "select-mode-applied", request });
  reply(current, { type: "select-mode-applied", request: previous });
  expect(inert()).toBe(true);
  reply(current, { type: "select-mode-applied", request });
  expect(inert()).toBe(false);
  expect(container.querySelector('iframe[title="Previous preview"]')).toBeNull();
});

test("a silent preview offers a retry after the wait and recovers when ready", async () => {
  const frame = await render(0);
  const request = ready(frame);
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  expect(container.textContent).toContain("Retry preview");
  expect(container.querySelector('section[aria-busy="true"]')).toBeNull();
  expect(inert()).toBe(true);
  reply(frame, { type: "select-mode-applied", request });
  expect(container.textContent).not.toContain("Retry preview");
  expect(inert()).toBe(false);
});
