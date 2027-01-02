// Undo takes back the change it names, and each notice says what happened (T5149).
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, type OperationEnvelope, type Project, type TraceEntry } from "./api";
import { anyway, type Pending, useChanges } from "./changes";
import type { Spec } from "./engine";

const entry = (id: string, description: string, more: Partial<TraceEntry> = {}): TraceEntry => ({
  id,
  description,
  at: "2026-12-25T00:00:00.000Z",
  engine: "generator",
  tokens: 0,
  undone: false,
  isUndo: false,
  files: [],
  rewritten: [],
  snapshot: false,
  ...more,
});
const A = entry("a", "Added customers");
const B = entry("b", "Added invoices");
const project = (...trace: TraceEntry[]) => ({ trace }) as unknown as Project;
const REFUSED = "Another change came between. Review the newest change before undoing it.";

/** Studio's changes for a project shown, what they said, and in which order. */
function studio(shown: Project, read = shown) {
  const log: string[] = [];
  const messages: { ok: boolean; text: string; change?: string }[] = [];
  const asked: (Pending | undefined)[] = [];
  let changes!: ReturnType<typeof useChanges>;
  const none = () => {};
  function Tab() {
    changes = useChanges({
      project: shown,
      spec: {} as Spec,
      catchUp: async () => {
        log.push("read");
        return read;
      },
      backToCurrent: async () => {},
      pauseGuide: none,
      reveal: none,
      setBusy: (busy) => void log.push(busy ? "busy" : "free"),
      setMessage: (message) => {
        if (message) messages.push(message);
      },
      setPending: (pending) => void asked.push(pending),
      setVersionApply: none,
      setApplyingVersion: none,
    });
    return null;
  }
  renderToStaticMarkup(<Tab />);
  return { changes, log, messages, asked };
}
const done = { ok: true, output: "" };

beforeEach(() => {
  for (const name of ["operation", "undo", "undoChange", "redo", "applyVersion"] as const)
    vi.spyOn(api, name).mockRejectedValue(new Error(`${name} was not expected`));
});
afterEach(() => void vi.restoreAllMocks());

test("Undo displays a setup warning alongside the completed change", async () => {
  const s = studio(project(B, A));
  const warning = "Some parts the app needs could not be set up. Reopen the preview.";
  vi.mocked(api.undo).mockResolvedValueOnce({ ...done, undoWarning: warning });
  await s.changes.undo();
  expect(s.messages.at(-1)).toMatchObject({ ok: true, text: `Undid: Added invoices. ${warning}` });
  vi.mocked(api.undoChange)
    .mockResolvedValueOnce({ ...done, undoWarning: warning })
    .mockResolvedValueOnce(done);
  await s.changes.undoChanges(["b", "a"]);
  expect(s.messages.at(-1)).toMatchObject({
    ok: true,
    text: `Undid: Added invoices; Added customers. ${warning}`,
  });
});

test("Undo sends the change shown, and says what was undone by its own words", async () => {
  const s = studio(project(entry("c", "Undid: more", { isUndo: true }), B, A));
  vi.mocked(api.undo).mockResolvedValue({ ...done, summary: "Undid: add Invoice." });
  await s.changes.undo();
  expect(api.undo).toHaveBeenLastCalledWith("b", undefined);
  expect(s.messages.at(-1)).toMatchObject({ ok: true, text: "Undid: Added invoices" });
  // A notice's own change, though another is the newest by now.
  vi.mocked(api.undo).mockResolvedValue({ ok: false, output: `${REFUSED}\n` });
  await s.changes.undo("a");
  expect(api.undo).toHaveBeenLastCalledWith("a", undefined);
  expect(s.messages.at(-1)).toMatchObject({ ok: false, text: REFUSED });
  // The project is read after a refusal too: the next Undo is of what is there.
  expect(s.log.slice(-3)).toEqual(["busy", "read", "free"]);
  // A change not in what Studio has read: the server's words.
  vi.mocked(api.undo).mockResolvedValue({ ...done, summary: "Undid: add Invoice." });
  await s.changes.undo("z");
  expect(s.messages.at(-1)?.text).toBe("Undid: add Invoice.");
});

test("an undo that asks first is confirmed for the change it asked about", async () => {
  const s = studio(project(B, A));
  const undoPreview = {
    change: "b",
    subject: "add models.Invoice",
    warning: "It loses 2 records.",
  };
  vi.mocked(api.undo).mockResolvedValue({
    ok: false,
    output: "",
    needsConfirm: true,
    undoPreview: { ...undoPreview, confirmation: "token" } as never,
  });
  await s.changes.undo();
  const pending = s.asked.at(-1) as Pending;
  // The change in the words Changes has for it, not in the command's.
  expect(pending).toMatchObject({
    undoes: "b",
    undoConfirmation: "token",
    impact: "Undo “Added invoices”? It loses 2 records.",
  });
  expect(anyway(pending)).toBe("Undo anyway");
  expect(anyway({ name: "undo", args: {}, impact: "", undo: ["b"] })).toBe("Undo anyway");
  expect(anyway({ name: "redo", args: {}, impact: "", redo: "d" })).toBe("Redo anyway");
  expect(anyway({ name: "removeField", args: {}, impact: "" })).toBe("Apply anyway");
});

test("a change names itself for its Undo; one that changed nothing has none", async () => {
  const s = studio(project(A), project(B, A));
  vi.mocked(api.operation).mockResolvedValue({ ...done, summary: "Done it.", change: "b" });
  await s.changes.run("addModel", {});
  expect(s.messages.at(-1)).toMatchObject({ ok: true, change: "b" });
  // Busy to the end: an undo in between would work from the project before the change.
  expect(s.log).toEqual(["busy", "read", "free"]);
  vi.mocked(api.operation).mockResolvedValue({ ...done, output: "Nothing to change.\n" });
  await s.changes.run("addModel", {});
  expect(s.messages.at(-1)).toMatchObject({ ok: true, text: "Nothing to change." });
  expect(s.messages.at(-1)?.change).toBeUndefined();
  vi.mocked(api.operation).mockResolvedValue({ ...done, output: "", unchanged: true, change: "a" });
  await s.changes.run("editSpec", {});
  expect(s.messages.at(-1)?.change).toBeUndefined();
});

test("a confirmed change that fails takes its question away and says why", async () => {
  const s = studio(project(A));
  vi.mocked(api.operation).mockRejectedValue(new Error("Studio did not answer."));
  const envelope = { confirmationDigest: "d" } as OperationEnvelope;
  expect(await s.changes.run("removeField", {}, true, undefined, envelope)).toBe(false);
  expect(s.asked).toEqual([undefined]);
  expect(s.messages).toEqual([{ ok: false, text: "Studio did not answer.", failure: true }]);
  expect(s.log.at(-1)).toBe("free");
});

test("several undone, and one refused or asked about: both are said", async () => {
  const s = studio(project(B, A));
  vi.mocked(api.undoChange).mockResolvedValueOnce(done);
  vi.mocked(api.undoChange).mockResolvedValueOnce({
    ok: false,
    output: "A later change needs it.",
  });
  await s.changes.undoChanges(["b", "a"]);
  expect(s.messages).toEqual([
    { ok: false, text: "Undid: Added invoices. Not undone: A later change needs it." },
  ]);
  vi.mocked(api.undoChange).mockResolvedValueOnce(done);
  vi.mocked(api.undoChange).mockResolvedValueOnce({
    ok: false,
    output: "",
    needsConfirm: true,
    summary: "This deletes a column.",
  });
  await s.changes.undoChanges(["b", "a"]);
  expect(s.asked.at(-1)).toMatchObject({
    impact: "Undid: Added invoices. This deletes a column.",
    undo: ["a"],
  });
  vi.mocked(api.undoChange).mockResolvedValue(done);
  await s.changes.undoChanges(["b", "a"]);
  expect(s.messages.at(-1)).toEqual({ ok: true, text: "Undid: Added invoices; Added customers" });
});

test("a sign-in to the preview that an undo takes along is said, and added up over several", async () => {
  const s = studio(project(B, A));
  const gone = (n: number) => ({ ...done, summary: "Undid: add Invoice.", signInsGone: n });
  const one = "1 sign-in since the change is gone. Sign in to the preview again.";
  vi.mocked(api.undo).mockResolvedValue(gone(1));
  await s.changes.undo();
  expect(s.messages.at(-1)?.text).toBe(`Undid: Added invoices. ${one}`);
  await s.changes.undo("z");
  expect(s.messages.at(-1)?.text).toBe(`Undid: add Invoice. ${one}`);
  vi.mocked(api.undoChange).mockResolvedValue(gone(1));
  await s.changes.undoChanges(["b", "a"]);
  expect(s.messages.at(-1)?.text).toBe(
    "Undid: Added invoices; Added customers. 2 sign-ins since the change are gone. Sign in to the preview again.",
  );
  vi.mocked(api.undoChange).mockResolvedValueOnce(gone(1));
  vi.mocked(api.undoChange).mockResolvedValueOnce({
    ok: false,
    output: "A later change needs it.",
  });
  await s.changes.undoChanges(["b", "a"]);
  expect(s.messages.at(-1)?.text).toBe(
    `Undid: Added invoices. ${one} Not undone: A later change needs it.`,
  );
});

test("redo reads the project before Studio is free again", async () => {
  const s = studio(project(A));
  vi.mocked(api.redo).mockResolvedValue({ ...done, summary: "Added invoices" });
  await s.changes.redo();
  expect(s.log).toEqual(["busy", "read", "free"]);
});

test("a refused redo says its whole reason, in plain words (T5157)", async () => {
  const s = studio(project(A));
  const output = "Commit or discard these changes first, so nothing is lost:\n M smithable.yml\n";
  vi.mocked(api.redo).mockResolvedValue({ ok: false, output });
  await s.changes.redo();
  expect(s.messages.at(-1)).toMatchObject({
    ok: false,
    text: "smithable.yml changed outside Studio. This would take those edits along, so it waits until they are saved as a change or put back.",
  });
});

test("a refused rename of an action or a query says the operation's own text", async () => {
  const s = studio(project(A));
  const refusals = [
    'Query name "at risk" must start with a lowercase letter and use only letters and digits, like "churnRisk".',
    'smithable.auth.yml names the action "merge" under roles.staff.actions, and a rename does not change who may run what. Take it out there first, rename it, then name "join" there.',
  ];
  for (const op of ["renameAction", "renameQuery"])
    for (const text of refusals) {
      vi.mocked(api.operation).mockResolvedValue({ ok: false, output: `${text}\n` });
      expect(await s.changes.run(op, { from: "merge", to: "join" })).toBe(false);
      expect(s.messages.at(-1)).toMatchObject({ ok: false, text });
    }
});
