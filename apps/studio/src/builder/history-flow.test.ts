import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vitest";
import type { TraceEntry } from "../api";

// One mounted hook without a browser: what useState keeps, by the order of its calls.
const kept = vi.hoisted(() => ({ values: [] as unknown[], at: 0 }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (first?: unknown) => {
    const at = kept.at++;
    if (!(at in kept.values)) kept.values[at] = first;
    return [kept.values[at], (next: unknown) => (kept.values[at] = next)];
  },
}));
const daemon = vi.hoisted(() => ({
  trace: [] as unknown[],
  offline: false,
  refusal: "",
  check: vi.fn(),
  undo: vi.fn(),
}));
vi.mock("../api", () => ({
  api: {
    project: async () => {
      if (daemon.offline) throw new Error("no answer");
      return { trace: daemon.trace };
    },
    undoCheck: async (id: string) => {
      daemon.check(id);
      return daemon.refusal ? { ok: false, output: daemon.refusal } : { ok: true, output: "" };
    },
    undoChange: async (id: string) => {
      daemon.undo(id);
      return daemon.refusal ? { ok: false, output: daemon.refusal } : { ok: true, output: "" };
    },
  },
}));

import { useHistoryFlow } from "./HistoryFlow";

const id = (number: number) => `${number}`.padStart(40, "a");
const entry = (number: number, more: Partial<TraceEntry> = {}): TraceEntry => ({
  id: id(number),
  description: `Change ${number}`,
  at: "2026-12-23T03:00:00Z",
  engine: "generator",
  tokens: 0,
  undone: false,
  isUndo: false,
  files: [],
  rewritten: [],
  snapshot: false,
  number,
  ...more,
});
const before = [entry(92), entry(91)];
const after = [
  entry(93, { isUndo: true, undoes: 92 }),
  entry(92, { undone: true, undoneBy: 93 }),
  entry(91),
];
/** The flow as it stands, with the history the window shows. */
const flow = (trace: TraceEntry[]) => {
  kept.at = 0;
  return useHistoryFlow({ trace, propose: () => {} });
};
const said = (trace: TraceEntry[]) =>
  renderToStaticMarkup(flow(trace).view as ReactNode).replace(/<[^>]+>/g, " ");
const settled = () => new Promise((done) => setTimeout(done, 0));

beforeEach(() => {
  kept.values = [];
  Object.assign(daemon, { trace: before, offline: false, refusal: "" });
  daemon.check.mockClear();
  daemon.undo.mockClear();
});

test("asked again right after its undo, with the old history still shown, a change is undone already", async () => {
  flow(before).take("undo #92");
  await settled();
  expect(said(before)).toContain("Undo #92");
  flow(before).interrupt("yes");
  await settled();
  expect(daemon.undo).toHaveBeenCalledWith(id(92));
  daemon.trace = after;
  expect(said(before)).toContain("Undid: #92");
  daemon.check.mockClear();
  flow(before).take("undo #92");
  await settled();
  expect(said(before)).toContain("#92 is undone already (by #93).");
  expect(daemon.check).not.toHaveBeenCalled();
});

test("a confirmation goes by the history it was made from, not by the older one shown", async () => {
  daemon.trace = after;
  flow(before).take("undo #91");
  await settled();
  flow(before).interrupt("yes");
  await settled();
  expect(daemon.undo).toHaveBeenCalledWith(id(91));
});

test("a change undone elsewhere while its confirmation waited is said by number, though the old history is shown", async () => {
  flow(before).take("undo #92");
  await settled();
  daemon.trace = after;
  flow(before).interrupt("yes");
  await settled();
  expect(said(before)).toContain("#92 is undone already (by #93).");
  expect(daemon.undo).not.toHaveBeenCalled();
});

test("a new change while the confirmation waited: it is asked again, with the change that stays named", async () => {
  flow(before).take("undo #92");
  await settled();
  daemon.trace = [entry(93), ...before];
  flow(before).interrupt("yes");
  await settled();
  expect(daemon.undo).not.toHaveBeenCalled();
  expect(said(before)).toMatch(/Undo #92.*The 1 later change stays: #93/);
});

test("a history that cannot be read is said: nothing is answered or undone from the old one", async () => {
  flow(before).take("undo #92");
  await settled();
  daemon.offline = true;
  flow(before).interrupt("yes");
  await settled();
  expect(said(before)).toMatch(/could not read the history just now.*Undo #92/);
  expect(daemon.undo).not.toHaveBeenCalled();
  daemon.offline = false;
  flow(before).interrupt("yes");
  await settled();
  expect(daemon.undo).toHaveBeenCalledWith(id(92));
});

test("a refusal names the change by its number", async () => {
  daemon.refusal = `No change ${id(92)} to undo: it is not in the history, or it is undone already.\n`;
  flow(before).take("undo #92");
  await settled();
  expect(said(before)).toContain("No change #92 to undo:");
  expect(said(before)).not.toContain(id(92));
});

test("asked again for the rest, the change undone elsewhere meanwhile is said beside the question", async () => {
  flow(before).take("undo #91 to #92");
  await settled();
  daemon.trace = after;
  flow(before).interrupt("yes");
  await settled();
  expect(said(before)).toMatch(/#92 is undone already \(by #93\)\..*Undo .*#91/);
  expect(daemon.undo).not.toHaveBeenCalled();
});

test("a refusal that names a change made after the history was read calls it another change", async () => {
  daemon.refusal = `Undo ${id(94)} first.`;
  flow(before).take("undo #92");
  await settled();
  expect(said(before)).toContain("Undo another change first.");
  expect(said(before)).not.toContain(id(94));
});
