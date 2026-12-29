// @vitest-environment jsdom
// The creation wizard says what the change does beside itself, as Smith's thread does, and says it
// anew when the app moved under the proposal.
import { type Consequence, unverified } from "@smithable/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, onTestFinished, test, vi } from "vitest";
import { api, type Proposal } from "../api";
import { Wizard } from "./Wizard";

const verification = (...says: Consequence[]) => ({
  ...unverified("base", { where: "studio", engine: "0" }, "change"),
  consequences: says,
});
const records = (says: string): Consequence => ({ about: "records", says, undo: "full" });
const proposed = (...says: Consequence[]): Proposal => ({
  kind: "change",
  id: "1",
  usage: "",
  operations: [
    {
      op: "addModel",
      args: { model: "Visit", fields: { day: "date" } },
      description: "Add visits",
      destructive: false,
    },
  ],
  verification: verification(...says),
});

async function wizard(proposal: Proposal) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(api, "ask").mockResolvedValue(proposal);
  const apply = vi.spyOn(api, "applyProposal");
  const run = vi.fn(async () => true);
  const onClose = vi.fn();
  const onCreated = vi.fn();
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  onTestFinished(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  act(() =>
    root.render(
      <Wizard kind="model" run={run} models={[]} onClose={onClose} onCreated={onCreated} />,
    ),
  );
  const type = (label: string, value: string) => {
    const box = container.querySelector(`[aria-label="${label}"]`) as HTMLInputElement;
    const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), "value")?.set;
    act(() => {
      set?.call(box, value);
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const press = (name: string) =>
    act(async () => {
      [...container.querySelectorAll("button")].find((b) => b.textContent === name)?.click();
    });
  type("Add a kind of record, in your words", "visits with a day");
  await press("Next");
  return { container, apply, run, onClose, onCreated, type, press };
}

test("what else it touches is above Create, with the kept rules it changes", async () => {
  const { container } = await wizard(
    proposed(
      records("4 visits so far."),
      { about: "custom-code", says: "src/custom/a.ts uses it.", undo: "none" },
      { about: "kept", says: "You asked to keep: “Not after.”", undo: "full", rule: "late" },
    ),
  );
  const text = container.textContent ?? "";
  for (const said of [
    "4 visits so far.",
    "Code written for this app uses what changes; check it still works afterwards.",
    "(cannot be undone)",
    "It changes a rule you asked to keep",
    "You asked to keep: “Not after.”",
  ])
    expect(text).toContain(said);
  expect(text).not.toContain("src/custom/a.ts");
  expect(text.indexOf("4 visits so far.")).toBeLessThan(text.indexOf("Create"));
});

test("an app that moved: what it does now is shown, nothing is made, and the next Create makes it", async () => {
  const w = await wizard(proposed(records("4 visits so far.")));
  w.apply.mockResolvedValueOnce({
    ok: false,
    stale: true,
    output: "apply again",
    verification: verification(records("40 visits so far.")),
  });
  // There, and empty, before there is anything to say: a region that comes with its words is not read.
  const status = w.container.querySelector('[role="status"]');
  expect(status?.textContent).toBe("");
  await w.press("Create");
  expect(w.container.querySelector('[role="status"]')).toBe(status);
  expect(status?.textContent).toBe(
    "The app changed since this was proposed. Here is what it does now; press Create again if you still want it.",
  );
  expect(w.container.querySelector(".text-red-700")).toBeNull();
  expect(w.container.textContent).toContain("40 visits so far.");
  expect(w.container.textContent).not.toContain("4 visits so far.");
  expect(w.container.querySelector('[aria-label="Kind of record"]')).not.toBeNull();
  expect(w.apply).toHaveBeenCalledTimes(1);
  expect(w.onCreated).not.toHaveBeenCalled();
  expect(w.onClose).not.toHaveBeenCalled();

  w.apply.mockResolvedValueOnce({ ok: true, output: "Done." });
  await w.press("Create");
  expect(w.apply).toHaveBeenCalledTimes(2);
  expect(w.onCreated).toHaveBeenCalledWith("Visit");
});

test("a moved app with no new answer shows none of the old one", async () => {
  const w = await wizard(proposed(records("4 visits so far.")));
  const why = "Records in the app changed since this was proposed.";
  w.apply.mockResolvedValueOnce({ ok: false, stale: true, output: "apply again", why });
  await w.press("Create");
  expect(w.container.textContent).toContain(`${why} Press Create again if you still want it.`);
  w.apply.mockResolvedValueOnce({ ok: false, stale: true, output: "apply again" });
  await w.press("Create");
  expect(w.container.textContent).toContain(
    "The app changed since this was proposed. Press Create again if you still want it.",
  );
  expect(w.container.textContent).not.toContain("What else it touches");
});

test("a moved app with nothing to list promises no list", async () => {
  const w = await wizard(proposed(records("4 visits so far.")));
  w.apply.mockResolvedValueOnce({
    ok: false,
    stale: true,
    output: "apply again",
    verification: verification(),
  });
  await w.press("Create");
  expect(w.container.textContent).toContain(
    "The app changed since this was proposed. Press Create again if you still want it.",
  );
});

test("an edited proposal shows nothing that was worked out for the one proposed", async () => {
  const w = await wizard(proposed(records("4 visits so far.")));
  w.apply.mockResolvedValueOnce({
    ok: false,
    stale: true,
    output: "apply again",
    verification: verification(records("40 visits so far.")),
  });
  await w.press("Create");
  w.type("Kind of record", "Call");
  expect(w.container.textContent).not.toContain("40 visits so far.");
  expect(w.container.textContent).not.toContain("The app changed");
  await w.press("Create");
  expect(w.run).toHaveBeenCalledWith("batch", {
    operations: [{ op: "addModel", args: { model: "Call", fields: { day: "date" } } }],
  });
});
