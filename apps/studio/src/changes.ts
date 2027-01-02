// Making, undoing and redoing changes, and applying an old version, one after the other.
import { signInsGoneText } from "@smithable/core";
import { describeChange } from "@smithable/index";
import { useRef } from "react";
import {
  type ApplyVersionResult,
  api,
  type OperationEnvelope,
  type Project,
  type TraceEntry,
} from "./api";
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
  /** The change the confirmation is for, when it is an undo of the newest. */
  undoes?: string;
  /** A redo that loses data, with the digest of what it showed. */
  redo?: string;
  /** An update of the app that loses data, with the digest of what it showed. */
  update?: string;
}

/** A message with the word that an earlier change was interrupted and went back, when it did. */
export const withRecovery = <M extends { text: string }>(message: M, recovered?: string): M =>
  recovered ? { ...message, text: `${message.text}\n${recovered}` } : message;

/** What goes ahead, on the button that answers a pending change. */
export const anyway = (pending: Pending) =>
  pending.undo || pending.undoConfirmation
    ? "Undo anyway"
    : pending.redo
      ? "Redo anyway"
      : pending.update
        ? "Update anyway"
        : "Apply anyway";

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
          detail?: string;
          /** The change it tells of, which its Undo takes back. */
          change?: string;
          report?: "offer";
          failure?: boolean;
          /** The app has to be updated first: the bar offers it. */
          update?: true;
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

  // Said once, with the next message: a question can come between the recovery and the change.
  const recovered = useRef<string>(undefined);
  const hear = <R extends { recovered?: string }>(result: R): R => {
    recovered.current = result.recovered ?? recovered.current;
    return result;
  };
  const say = (message: NonNullable<Parameters<typeof setMessage>[0]>) => {
    setMessage(withRecovery(message, recovered.current));
    recovered.current = undefined;
  };

  /** A change in the words the Changes window uses: the operation's where it has them, else its own. */
  const said = (entry: TraceEntry) =>
    (entry.operation && spec.ir
      ? describeChange(entry.operation.op, entry.operation.args, spec.ir, spec.content)
      : undefined) ?? entry.description;
  /** The newest change that is still in place. */
  const newest = (read?: Project) => read?.trace.find((e) => !e.undone && !e.isUndo);

  const applyVersion = inTurn(queue, async (commit: string, revision: string, plan: string) => {
    setBusy(true);
    try {
      const result = hear(
        await api.applyVersion(commit, revision, plan).catch((error: Error) => ({
          ok: false as const,
          output: error.message,
          recovered: undefined,
        })),
      );
      if (!result.ok) {
        setVersionApply({ commit, revision, result });
        if (!("plan" in result)) await catchUp();
        return;
      }
      setVersionApply(undefined);
      if (old?.commit === commit) await backToCurrent(true);
      const last = newest(await catchUp());
      say({
        ok: true,
        text: "Applied the version.",
        change: last?.operation?.op === "restoreVersion" ? last.id : undefined,
      });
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
      // Busy until the project is read again: an undo in between would work from the old one.
      try {
        const result = hear(await api.operation(name, args, confirm ?? false, file, envelope));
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
          : plainRefusal(result, name === "renameAction" || name === "renameQuery");
        // Said in the words the Changes window uses.
        const plain =
          result.ok && !result.unchanged && spec.ir
            ? describeChange(name, args, spec.ir, spec.content)
            : undefined;
        say({
          ok: result.ok,
          ...stoppedNotice(result, plain ?? summary, !project?.hosted),
          change: result.ok && !result.unchanged ? result.change : undefined,
          diagnostics: result.diagnostics,
        });
        return result.ok;
      } catch (error) {
        // A question that was answered goes too: it would hide that its change failed.
        setPending(undefined);
        say({ ok: false, text: (error as Error).message, failure: true });
        return false;
      } finally {
        setBusy(false);
      }
    },
  );

  /** Undoes the change shown (the newest, when none is named); the server refuses another. */
  const undo = inTurn(queue, async (shown?: string, confirmation?: string) => {
    const id = shown ?? newest(project)?.id;
    const entry = project?.trace.find((e) => e.id === id);
    setBusy(true);
    const result = await api.undo(id, confirmation).catch((e: Error) => ({
      ok: false,
      output: e.message,
      needsConfirm: false,
      undoPreview: undefined,
      summary: undefined,
      signInsGone: undefined,
      undoWarning: undefined,
      recovered: undefined,
    }));
    hear(result);
    if (result.needsConfirm && result.undoPreview) {
      setPending({
        name: "undo",
        args: {},
        impact: `Undo “${entry ? said(entry) : result.undoPreview.subject}”? ${result.undoPreview.warning}`,
        undoes: result.undoPreview.change,
        undoConfirmation: result.undoPreview.confirmation,
      });
      setBusy(false);
      return;
    }
    setPending(undefined);
    // Also after a refusal: another change may be the newest by now.
    await catchUp();
    setBusy(false);
    const text = !result.ok
      ? plainRefusal(result)
      : entry
        ? `Undid: ${said(entry)}${result.signInsGone ? "." : ""}${signInsGoneText(result.signInsGone)}`
        : `${result.summary ?? "Undid the change."}${signInsGoneText(result.signInsGone)}`;
    say({
      ok: result.ok,
      text: result.undoWarning
        ? `${text}${text.endsWith(".") ? "" : "."} ${result.undoWarning}`
        : text,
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
      const undid: string[] = [];
      const warnings = new Set<string>();
      let refused = "";
      let ok = true;
      let gone = 0;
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
            signInsGone: undefined,
            undoWarning: undefined,
            recovered: undefined,
          }));
        hear(result);
        if (result.needsConfirm) {
          setPending({
            name: "undo",
            args: {},
            impact: [
              undid.length ? `Undid: ${undid.join("; ")}.` : "",
              ...warnings,
              result.undoPreview?.warning ?? result.summary ?? "",
            ]
              .filter(Boolean)
              .join(" "),
            undo: ids.slice(at),
            undoConfirmation: result.undoPreview?.confirmation,
          });
          ok = false;
          break;
        }
        if (!result.ok) {
          refused = plainRefusal(result);
          ok = false;
          setPending(undefined);
          break;
        }
        undid.push(entry ? said(entry) : "the change");
        if (result.undoWarning) warnings.add(result.undoWarning);
        gone += result.signInsGone ?? 0;
      }
      if (ok) setPending(undefined);
      await catchUp();
      setBusy(false);
      const done = undid.length
        ? `Undid: ${undid.join("; ")}${gone || warnings.size ? "." : ""}${signInsGoneText(gone)}`
        : "";
      const completed = [done, ...warnings].filter(Boolean).join(" ");
      if (refused)
        say({
          ok,
          text: completed
            ? `${completed}${gone || warnings.size ? "" : "."} Not undone: ${refused}`
            : refused,
        });
      else if (ok && completed) say({ ok, text: completed });
    },
  );

  const redo = inTurn(queue, async (confirmation?: string) => {
    setBusy(true);
    const result: Awaited<ReturnType<typeof api.redo>> = await api
      .redo(confirmation)
      .catch((e: Error) => ({ ok: false, output: e.message }));
    hear(result);
    if (result.ok) await catchUp();
    setBusy(false);
    if (result.confirmation) {
      const { digest, impact } = result.confirmation;
      setPending({ name: "redo", args: {}, impact: `Redo: ${impact}`, redo: digest });
      return;
    }
    setPending(undefined);
    say({
      ok: result.ok,
      text: result.ok
        ? `Redid: ${result.summary ?? result.output.split("\n")[0] ?? ""}`
        : plainRefusal(result),
    });
  });

  /** Updates the app to this Smithable: a change of its own, asked first when records go with it. */
  const update = inTurn(queue, async (confirmation?: string) => {
    setBusy(true);
    setMessage(undefined);
    const result: Awaited<ReturnType<typeof api.update>> = await api
      .update(confirmation)
      .catch((e: Error) => ({ ok: false, output: e.message, failed: true }));
    hear(result);
    if (result.confirmation) {
      const { digest, impact } = result.confirmation;
      setPending({ name: "update", args: {}, impact, update: digest });
      setBusy(false);
      return;
    }
    setPending(undefined);
    const read = await catchUp();
    setBusy(false);
    if (result.ok)
      say({
        ok: true,
        text: "The app is updated. Make your change again.",
        change: newest(read)?.id,
      });
    else
      say({
        ok: false,
        text: result.failed
          ? "The app could not be updated. Its files are as they were."
          : plainRefusal(result),
        ...(result.failed ? { detail: result.output, failure: true } : {}),
      });
  });

  const sectionTurn = inTurn(queue, (work: () => Promise<void>) => work());
  return { run, undo, undoChanges, redo, update, applyVersion, sectionTurn };
}
