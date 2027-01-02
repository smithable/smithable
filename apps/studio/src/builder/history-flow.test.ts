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
  warning: "",
  /** What the undo itself asks, once. */
  asks: "",
  /** What the check says an earlier change's undo does to the records, by its id. */
  loses: {} as Record<string, string>,
  /** The changes whose check does not come through, or refuses, by their id. */
  unchecked: {} as Record<string, "error" | "refused">,
  check: vi.fn(),
  undo: vi.fn(),
  token: vi.fn(),
  redo: vi.fn(),
}));
vi.mock("../api", () => ({
  api: {
    project: async () => {
      if (daemon.offline) throw new Error("no answer");
      return { trace: daemon.trace };
    },
    undoCheck: async (id: string) => {
      daemon.check(id);
      if (daemon.refusal) return { ok: false, output: daemon.refusal };
      if (daemon.unchecked[id] === "error") throw new Error("The connection was lost.");
      if (daemon.unchecked[id]) return { ok: false, output: "The connection was lost." };
      return {
        ok: true,
        output: "",
        ...(daemon.loses[id]
          ? {
              summary: daemon.loses[id],
              undoPreview: { warning: daemon.loses[id], confirmation: `for ${id}` },
            }
          : {}),
        ...(daemon.warning
          ? {
              undoPreview: { warning: daemon.warning, confirmation: "shown" },
            }
          : {}),
      };
    },
    redo: async (digest?: string) => {
      daemon.redo(digest);
      return digest === "seen"
        ? { ok: true, output: "" }
        : { ok: false, output: "", confirmation: { digest: "seen", impact: "this deletes notes" } };
    },
    undoChange: async (id: string, _confirm?: boolean, token?: string) => {
      daemon.undo(id);
      daemon.token(token);
      if (daemon.asks) {
        const undoPreview = { subject: "pages.home.x", warning: daemon.asks, confirmation: "new" };
        daemon.asks = "";
        return { ok: false, output: "", needsConfirm: true, undoPreview };
      }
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
  Object.assign(daemon, {
    trace: before,
    offline: false,
    refusal: "",
    warning: "",
    asks: "",
    loses: {},
    unchecked: {},
  });
  daemon.token.mockClear();
  daemon.check.mockClear();
  daemon.undo.mockClear();
  daemon.redo.mockClear();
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

test("Builder shows the data-loss guidance with its own confirmation buttons", async () => {
  daemon.warning =
    "This change is still in place. If you continue, these will come back empty (12 prices on order lines). Continue only if you can leave those values as described.";
  flow(before).take("undo #92");
  await settled();
  expect(said(before)).toContain(daemon.warning);
  expect(said(before)).toMatch(/\bYes\b.*\bNo\b/);
  expect(daemon.undo).not.toHaveBeenCalled();
  flow(before).interrupt("yes");
  await settled();
  expect(daemon.undo).toHaveBeenCalledWith(id(92));
});

test("a question that comes with the undo itself names the change as the window does", async () => {
  flow(before).take("undo #92");
  await settled();
  daemon.asks = "Undo also loses 1 record added since this change (enquiries: 1).";
  flow(before).interrupt("yes");
  await settled();
  expect(said(before)).toContain("Undo “#92 Change 92”? Undo also loses 1 record");
  expect(said(before)).not.toContain("pages.home");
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

test("a redo that takes values away is asked first, and yes answers what was shown", async () => {
  flow(after).take("redo");
  await settled();
  expect(said(after)).toContain("Redo? this deletes notes");
  flow(after).interrupt("no");
  await settled();
  expect(said(after)).toContain("Nothing redone.");
  expect(daemon.redo).toHaveBeenCalledTimes(1);
  flow(after).take("redo");
  await settled();
  flow(after).interrupt("yes");
  await settled();
  expect(daemon.redo).toHaveBeenLastCalledWith("seen");
  expect(said(after)).toContain("Done: the last undo is taken back.");
});

test("an earlier change's undo says what it does to the records, and never that they stay as they are", async () => {
  const says = "It asks first: this converts Customer.score to a different type.";
  daemon.loses = { [id(91)]: says };
  flow(before).take("undo #91");
  await settled();
  expect(said(before)).toContain(says);
  expect(said(before)).not.toContain("the records stay as they are now");
  expect(daemon.undo).not.toHaveBeenCalled();
  flow(before).interrupt("yes");
  await settled();
  expect(daemon.undo).toHaveBeenCalledWith(id(91));
});

test("of several changes undone at once, one that changes records is asked about for itself", async () => {
  daemon.loses = { [id(91)]: "It asks first: this converts Customer.score to a different type." };
  flow(before).take("undo #91 to #92");
  await settled();
  flow(before).interrupt("yes");
  await settled();
  expect(daemon.undo.mock.calls).toEqual([[id(92)]]);
  expect(said(before)).toContain("this converts Customer.score to a different type.");
  flow(before).interrupt("yes");
  await settled();
  expect(daemon.undo.mock.calls).toEqual([[id(92)], [id(91)]]);
  // Each yes goes with what was shown for that change.
  expect(daemon.token.mock.calls).toEqual([[undefined], [`for ${id(91)}`]]);
});

test.each(["error", "refused"] as const)(
  "of several changes undone at once, a check that does not come through (%s) stops the rest",
  async (how) => {
    flow(before).take("undo #91 to #92");
    await settled();
    daemon.unchecked = { [id(91)]: how };
    flow(before).interrupt("yes");
    await settled();
    expect(daemon.undo.mock.calls).toEqual([[id(92)]]);
    expect(said(before)).toMatch(/Undid: #92.*Not undone: The connection was lost\./);
    // Asked for again, it is checked anew before anything is undone.
    daemon.unchecked = {};
    daemon.check.mockClear();
    flow(before).take("undo #91");
    await settled();
    expect(daemon.check).toHaveBeenCalledWith(id(91));
    expect(daemon.undo).toHaveBeenCalledTimes(1);
  },
);
