// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, onTestFinished, test, vi } from "vitest";
import { api } from "./api";
import { FeedbackDialog } from "./Feedback";

test.each([
  [true, 1],
  [false, 0],
])("hosted %s: what to leave out is said under the field (T6747)", async (hosted, lines) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(api, "feedback").mockResolvedValue({ hosted, specFiles: {} });
  // jsdom opens no dialog.
  HTMLDialogElement.prototype.showModal = () => {};
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  await act(async () => root.render(<FeedbackDialog onClose={() => {}} />));
  const said = [...host.querySelectorAll("p")].filter(
    (p) =>
      p.textContent ===
      "Please leave out names, other people's details, health, beliefs, crimes, children and passwords.",
  );
  expect(said).toHaveLength(lines);
  expect(host.querySelector("textarea")?.getAttribute("aria-describedby") ?? undefined).toBe(
    said[0]?.id,
  );
});
