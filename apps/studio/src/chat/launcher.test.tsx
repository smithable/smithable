// @vitest-environment jsdom
import { act, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, onTestFinished, test, vi } from "vitest";
import { ChatHeader, ChatLauncher, ChatPanel } from "./Chat";

test.each(["cross", "Escape"])("closing with %s restores the launcher and focus", async (how) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  function Example() {
    const [open, setOpen] = useState(false);
    const launcher = useRef<HTMLButtonElement>(null);
    return (
      <>
        <ChatLauncher
          ref={launcher}
          name="Ask"
          hint="Ask"
          seenKey="test-hint"
          open={open}
          onOpen={() => setOpen(true)}
        >
          Ask
        </ChatLauncher>
        {open && (
          <ChatPanel
            label="Ask"
            onClose={() => setOpen(false)}
            returnFocus={() => launcher.current?.focus()}
            header={
              <ChatHeader title="Ask">
                <button type="button" onClick={() => setOpen(false)}>
                  Close
                </button>
              </ChatHeader>
            }
            composer={null}
          >
            Chat
          </ChatPanel>
        )}
      </>
    );
  }
  onTestFinished(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });
  act(() => root.render(<Example />));
  const button = container.querySelector<HTMLButtonElement>('[data-chat="launcher"]');
  if (!button) throw new Error("Missing launcher");
  act(() => {
    button.focus();
    button.click();
  });
  expect(button.closest('[data-chat="corner"]')?.hasAttribute("hidden")).toBe(true);
  const panel = container.querySelector<HTMLElement>('[data-chat="panel"]');
  if (!panel) throw new Error("Missing panel");
  act(() => {
    if (how === "cross") panel.querySelector("button")?.click();
    else panel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(container.querySelector('[data-chat="panel"]')).toBeNull();
  expect(button.closest('[data-chat="corner"]')?.hasAttribute("hidden")).toBe(false);
  expect(document.activeElement).toBe(button);
});
