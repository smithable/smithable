// Making, undoing and redoing changes, and applying an old version, one after the other.
import { describeChange } from "@smithable/index";
import { useRef } from "react";
import { type ApplyVersionResult, api, type OperationEnvelope, type Project } from "./api";
import type { Run } from "./builder/ChangeForms";
import type { Spec } from "./engine";
import type { OpenOld } from "./OldVersion";
import { plainRefusal } from "./refusal";
import { stoppedNotice } from "./StoppedNotice";
import type { Hint } from "./StudioHints";
import type { PresentedDiagnostic } from "./validation-notice";

/** A change that stopped to ask, because it loses data. */
export interface Pending {
  name: string;
  args: Record<string, unknown>;
  impact: string;
  file?: { path: string; data: string };
  envelope?: OperationEnvelope;
  /** An undo of these changes that loses data, asked first like any change. */
  undo?: string[];
  undoConfirmation?: string;
  /** A redo that loses data, with the digest of what it showed. */
  redo?: string;
}

/**
 * The task wrapped to run after every task wrapped before it with the same queue has settled,
 * whether that one succeeded or failed.
 */
export const inTurn =
  <A extends unknown[], R>(
    queue: { current: Promise<unknown> },
    task: (...args: A) => Promise<R>,
  ) =>
  (...args: A): Promise<R> => {
    const turn = queue.current.then(() => task(...args));
    queue.current = turn.catch(() => undefined);
    return turn;
  };

export function useChanges({
  project,
  spec,
  old,
  catchUp,
  backToCurrent,
  pauseGuide,
  reveal,
  setBusy,
  setMessage,
  setPending,
  setVersionApply,
  setApplyingVersion,
}: {
  project?: Project;
  spec: Spec;
  old?: OpenOld;
  catchUp: (onRead?: (read: number) => void) => Promise<Project | undefined>;
  backToCurrent: (closeTab?: boolean) => Promise<void>;
  pauseGuide: () => void;
  reveal: (hint: Hint) => void;
  setBusy: (busy: boolean) => void;
  setMessage: (
    message:
      | {
          ok: boolean;
          text: string;
          change?: boolean;
          report?: "offer";
          failure?: boolean;
          diagnostics?: PresentedDiagnostic[];
        }
      | undefined,
  ) => void;
  setPending: (pending: Pending | undefined) => void;
  setVersionApply: (
    apply: { commit: string; revision: string; result?: ApplyVersionResult } | undefined,
  ) => void;
  setApplyingVersion: (applying: boolean) => void;
}) {
  // Changes go one after the other: one made while another is still being applied (two Look
  // controls clicked quickly) waits for it, instead of being refused while the first one's
  // "Last change" covers the refusal.
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const applyVersion = inTurn(queue, async (commit: string, revision: string, plan: string) => {
    setBusy(true);
    try {
      const result = await api.applyVersion(commit, revision, plan).catch((error: Error) => ({
        ok: false as const,
        output: error.message,
      }));
      if (!result.ok) {
        setVersionApply({ commit, revision, result });
        if (!("plan" in result)) await catchUp();
        return;
      }
      setVersionApply(undefined);
      if (old?.commit === commit) await backToCurrent(true);
      await catchUp();
      setMessage({ ok: true, text: "Applied the version.", change: true });
      reveal("change-applied");
    } finally {
      setApplyingVersion(false);
      setBusy(false);
    }
  });

  /** Applies an operation; a change that loses data first asks for confirmation. */
  const run: Run = inTurn(
    queue,
    async (
      name: string,
      args: Record<string, unknown>,
      confirm?: boolean,
      file?: { path: string; data: string },
      envelope?: OperationEnvelope,
      { fromGuide = false, onRead }: NonNullable<Parameters<Run>[5]> = {},
    ) => {
      if (!fromGuide) pauseGuide();
      const before = project?.trace[0]?.id;
      setBusy(true);
      setMessage(undefined);
      let result: Awaited<ReturnType<typeof api.operation>>;
      try {
        result = await api.operation(name, args, confirm ?? false, file, envelope);
      } catch (error) {
        setMessage({ ok: false, text: (error as Error).message, failure: true });
        return false;
      } finally {
        setBusy(false);
      }
      if (result.confirmation) {
        setPending({
          name,
          args,
          file,
          impact: result.confirmation.impact,
          envelope: { ...envelope, confirmationDigest: result.confirmation.digest },
        });
        return false;
      }
      setPending(undefined);
      if (result.ok) {
        const last = (await catchUp(onRead))?.trace[0];
        if (!fromGuide && last && !last.isUndo && !last.undone && last.id !== before)
          reveal("change-applied");
      }
      // A change with nothing to make has no summary: its last line says so.
      const summary = result.ok
        ? (result.summary ??
          result.output
            .split("\n")
            .filter((l) => l.trim())
            .at(-1) ??
          "Done.")
        : plainRefusal(result.output);
      // Said in the words the Changes window uses.
      const plain =
        result.ok && spec.ir ? describeChange(name, args, spec.ir, spec.content) : undefined;
      setMessage({
        ok: result.ok,
        ...stoppedNotice(result, plain ?? summary),
        change: result.ok,
        diagnostics: result.diagnostics,
      });
      return result.ok;
    },
  );

  const undo = inTurn(queue, async (confirmation?: string) => {
    // What is undone: the newest change that is still in place.
    const last = project?.trace.find((e) => !e.undone && !e.isUndo)?.operation;
    const plain =
      last && spec.ir ? describeChange(last.op, last.args, spec.ir, spec.content) : undefined;
    setBusy(true);
    const result = await api.undo(confirmation).catch((e: Error) => ({
      ok: false,
      output: e.message,
      needsConfirm: false,
      undoPreview: undefined,
    }));
    if (result.needsConfirm && result.undoPreview) {
      setPending({
        name: "undo",
        args: {},
        impact: `Undo “${result.undoPreview.subject}”? ${result.undoPreview.warning}`,
        undoConfirmation: result.undoPreview.confirmation,
      });
      setBusy(false);
      return;
    }
    setPending(undefined);
    if (result.ok) await catchUp();
    setBusy(false);
    setMessage({
      ok: result.ok,
      text: result.ok && plain ? `Undid: ${plain}` : plainRefusal(result.output),
    });
  });

  // The Changes window's X: these changes undone, the newest first (studio-v3.md §3). An earlier
  // change is reversed as a new change, or refused in the validator's words when a later one
  // depends on it; one that loses data asks first.
  const undoChanges = inTurn(
    queue,
    async (ids: string[], confirm?: boolean, confirmation?: string) => {
      setBusy(true);
      setMessage(undefined);
      let said = "";
      let ok = true;
      for (const [at, id] of ids.entries()) {
        const entry = project?.trace.find((t) => t.id === id);
        // The confirmation is for the change that asked (the first left), not the ones after it.
        const result = await api
          .undoChange(id, confirm === true && at === 0, at === 0 ? confirmation : undefined)
          .catch((e: Error) => ({
            ok: false,
            output: e.message,
            needsConfirm: false,
            undoPreview: undefined,
            summary: undefined,
          }));
        if (result.needsConfirm) {
          setPending({
            name: "undo",
            args: {},
            impact: result.undoPreview?.warning ?? result.summary ?? "",
            undo: ids.slice(at),
            undoConfirmation: result.undoPreview?.confirmation,
          });
          ok = false;
          break;
        }
        if (!result.ok) {
          said = plainRefusal(result.output);
          ok = false;
          setPending(undefined);
          break;
        }
        // In the Changes window's words: the operation's where it has them, else its own.
        const plain =
          (entry?.operation && spec.ir
            ? describeChange(entry.operation.op, entry.operation.args, spec.ir, spec.content)
            : undefined) ?? entry?.description;
        said = `Undid: ${plain ?? "the change"}`;
      }
      if (ok) setPending(undefined);
      await catchUp();
      setBusy(false);
      if (said) setMessage({ ok, text: said });
    },
  );

  const redo = inTurn(queue, async (confirmation?: string) => {
    setBusy(true);
    const result: Awaited<ReturnType<typeof api.redo>> = await api
      .redo(confirmation)
      .catch((e: Error) => ({ ok: false, output: e.message }));
    setBusy(false);
    if (result.confirmation) {
      const { digest, impact } = result.confirmation;
      setPending({ name: "redo", args: {}, impact: `Redo: ${impact}`, redo: digest });
      return;
    }
    setPending(undefined);
    setMessage({
      ok: result.ok,
      text: result.ok
        ? `Redid: ${result.summary ?? result.output.split("\n")[0] ?? ""}`
        : (result.output.split("\n")[0] ?? ""),
    });
  });

  const sectionTurn = inTurn(queue, (work: () => Promise<void>) => work());
  return { run, undo, undoChanges, redo, applyVersion, sectionTurn };
}
