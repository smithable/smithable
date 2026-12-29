import { usePendingEdit } from "./pending-edit";
// The creation wizard (docs/design/studio-v3.md §4): a kind of record, a page or an action
// described in a few words, then the change Smithable makes of it as a form (its name, its fields
// with their types), each part editable, and Create. Nothing is written before Create. The same
// flow in Code (from the editor's suggestions) and in Behavior (its Add): one look, one set of
// words. Esc closes it; Dismiss goes back to the words; Ask Smith for help hands them to Smith.

import type { ModelIR } from "@smithable/core";
import { type RefObject, useEffect, useRef, useState } from "react";
import { api, type Proposal } from "../api";
import { ReportThis } from "../Feedback";
import { HelpMark } from "../help";
import { plainRefusal } from "../refusal";
import { Button, WindowCloseButton } from "../ui";
import type { Words } from "./Ask";
import { ProposedActionRows } from "./action-rows";
import type { Run } from "./ChangeForms";
import { type DraftClose, useDraftClose } from "./draft-close";
import { Consequences, PlanView } from "./ProposalView";
import { createdReferenceNames } from "./reference-creation";

export type WizardKind = "model" | "page" | "action";

const KINDS: Record<WizardKind, { title: string; asked: string; placeholder: string }> = {
  model: {
    title: "Add a kind of record",
    asked: "Add a kind of record: ",
    placeholder:
      "A kind of record and what it holds, e.g. customers with a name, email and phone; only staff may change them",
  },
  page: {
    title: "Add a page",
    asked: "Add a page: ",
    placeholder: "A page and what it shows, e.g. a list of orders by status that sales can open",
  },
  action: {
    title: "Add an action",
    asked: "Add an action: ",
    placeholder: "A button and what it does, e.g. on an order, mark it shipped when it is placed",
  },
};

/** The event that hands words to Smith (the wizard's Ask Smith for help). */
export const ASK_SMITH = "smithable:ask-smith";
/** Where the words wait for a Smith not yet on screen, who takes them as he comes. */
export const HANDED = "smithable:ask-handed";

/** Hands words to Smith: kept for him, and said to him if he is there. */
export function handToSmith(text: string) {
  try {
    sessionStorage.setItem(HANDED, text);
  } catch {}
  window.dispatchEvent(new CustomEvent(ASK_SMITH, { detail: text }));
}

type Operation = Extract<Proposal, { kind: "change" }>["operations"][number];

export function Wizard({
  kind,
  run,
  words,
  models,
  onClose,
  closeFromDialog,
  onCreated,
  onBusyChange,
  onAskForHelp,
}: {
  kind: WizardKind;
  run: Run;
  words?: Words;
  /** The app's kinds of record: a proposed action on one shows its condition and values as rows. */
  models: ModelIR[];
  onClose: () => void;
  closeFromDialog?: RefObject<DraftClose | undefined>;
  /** A reference creator returns a successful, explicitly chosen creation instead of closing. */
  onCreated?: (name: string) => void;
  /** A write is committing; preparation may still be cancelled. */
  onBusyChange?: (busy: boolean) => void;
  /** A modal owns its own Smith surface and focus. */
  onAskForHelp?: (text: string, button: HTMLButtonElement) => void;
}) {
  const { title, asked, placeholder } = KINDS[kind];
  usePendingEdit(true); // An open wizard must stay where the person opened it.
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const committing = useRef(false);
  const [creating, setCreating] = useState(false);
  const [proposal, setProposal] = useState<Proposal>();
  // The operations as the person has edited them in the form.
  const [operations, setOperations] = useState<Operation[]>([]);
  const [chosen, setChosen] = useState("");
  const creations = createdReferenceNames(kind, operations);
  const returned = creations.length === 1 ? creations[0] : creations.includes(chosen) ? chosen : "";
  // Why the form cannot be made as it stands (two fields of one name), or why Create was refused.
  const [problems, setProblems] = useState<Record<number, string>>({});
  const problem = Object.values(problems)[0];
  const reportProblem = (index: number, message: string | undefined) =>
    setProblems((current) => {
      const next = { ...current };
      if (message) next[index] = message;
      else delete next[index];
      return next;
    });
  const [refused, setRefused] = useState<string>();
  // Said when the app moved under the proposal: what it does now is shown, and Create asks again.
  const [moved, setMoved] = useState<string>();
  // The newest request: an answer to an older one (Enter, then Next) is left.
  const asking = useRef(0);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const opener = box.current?.ownerDocument.activeElement;
    box.current?.focus();
    return () => {
      asking.current++;
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  const leave = () => {
    asking.current++;
    onClose();
  };
  const localClose = useRef<DraftClose>(undefined);
  const { requestClose, confirmation } = useDraftClose(
    closeFromDialog ?? localClose,
    leave,
    text.length > 0 || proposal?.kind === "change",
    committing,
    "Discard creation draft?",
  );
  const edited =
    proposal?.kind === "change" &&
    JSON.stringify(operations) !== JSON.stringify(proposal.operations);
  const dismiss = () => {
    setChosen("");
    setProblems({});
    setMoved(undefined);
    setProposal(undefined);
  };
  const propose = async () => {
    if (!text.trim() || busy) return;
    const n = ++asking.current;
    setChosen("");
    setBusy(true);
    setRefused(undefined);
    setMoved(undefined);
    setProblems({});
    let next: Proposal;
    try {
      next = await api.ask(`${asked}${text.trim()}`);
    } catch (error) {
      next = { kind: "failed", message: (error as Error).message, usage: "", id: "" };
    }
    if (n !== asking.current) return;
    setProposal(next);
    setOperations(next.kind === "change" ? next.operations : []);
    setBusy(false);
  };
  const takePart = async (id: string) => {
    const n = asking.current;
    setBusy(true);
    let next: Proposal;
    try {
      next = await api.partOfPlan(id);
    } catch (error) {
      next = { kind: "failed", message: (error as Error).message, usage: "", id: "" };
    }
    if (n !== asking.current) return;
    setProposal(next);
    setOperations(next.kind === "change" ? next.operations : []);
    setBusy(false);
  };
  const create = async () => {
    if (proposal?.kind !== "change" || problem || busy || (onCreated && !returned)) return;
    committing.current = true;
    setCreating(true);
    setBusy(true);
    onBusyChange?.(true);
    setRefused(undefined);
    setMoved(undefined);
    // As proposed, or as edited in the form, one change (a refusal of the edited one is said in
    // the notice at the top).
    let ok = true;
    try {
      if (!edited) {
        const result = await api.applyProposal(proposal.id, undefined, proposal.again);
        ok = result.ok;
        if (result.stale) {
          ok = false;
          // What it did before is not what it does now: without a new answer, none is shown.
          const { verification: _old, warnings: _said, ...rest } = proposal;
          const { verification, again, operations: left } = result;
          setProposal({
            ...rest,
            ...(again ? { again } : {}),
            ...(left ? { operations: left } : {}),
            ...(verification ? { verification } : {}),
          });
          if (left) setOperations(left);
          // Said here, not as the server words it: the button to press again is Create.
          setMoved(
            `${left ? "A part of this is in, and is not made again. " : ""}The app changed since this was proposed. ${verification?.consequences.length ? "Here is what it does now; press" : "Press"} Create again if you still want it.`,
          );
        } else if (!ok) setRefused(plainRefusal(result));
      }
      // Edited, still one change: the operations as the form has them, in one batch (#703).
      else {
        ok = await run("batch", {
          operations: operations.map((o) => ({ op: o.op, args: o.args })),
        });
        if (!ok)
          setRefused(
            "The creation could not be applied. Your draft is kept; review the change and try again.",
          );
      }
    } catch (error) {
      ok = false;
      setRefused(plainRefusal({ output: error instanceof Error ? error.message : String(error) }));
    } finally {
      committing.current = false;
      setCreating(false);
      setBusy(false);
      onBusyChange?.(false);
    }
    if (ok) {
      if (onCreated && returned) onCreated(returned);
      else onClose();
    }
  };
  const setArgs = (i: number, args: Record<string, unknown>) =>
    setOperations((all) => all.map((o, at) => (at === i ? { ...o, args } : o)));
  return (
    <section
      aria-label={title}
      className="space-y-2 border-b border-line bg-subtle p-3 text-sm"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.preventDefault();
        e.stopPropagation();
        requestClose();
      }}
    >
      <header className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold tracking-wide text-quiet uppercase">{title}</h3>
        <WindowCloseButton
          label="Close creation wizard"
          disabled={creating}
          onClose={() => requestClose()}
        />
      </header>
      {creating && <p role="status">Creating…</p>}
      {proposal?.kind !== "change" ? (
        <>
          <textarea
            ref={box}
            aria-label={`${title}, in your words`}
            placeholder={placeholder}
            value={text}
            disabled={busy}
            rows={2}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void propose();
              }
            }}
            className="block w-full rounded-md border border-line-strong bg-panel px-2 py-1.5 text-sm"
          />
          {proposal?.kind === "plan" && (
            <PlanView
              plan={proposal}
              busy={busy}
              onPart={() => void takePart(proposal.id)}
              onCancel={() => setProposal(undefined)}
            />
          )}
          {proposal && proposal.kind !== "plan" && (
            <p role="status" className="text-sm text-muted">
              {proposal.kind === "question"
                ? proposal.question
                : proposal.kind === "answer"
                  ? proposal.text
                  : proposal.kind === "none"
                    ? proposal.reason
                    : proposal.kind === "failed"
                      ? proposal.message
                      : ""}
            </p>
          )}
          {proposal?.kind === "failed" && proposal.report && (
            <ReportThis of={{ id: proposal.id, kind: "failed" }} />
          )}
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy || !text.trim()} onClick={() => void propose()}>
              {busy ? "Working…" : "Next"}
            </Button>
            <Button variant="ghost" disabled={creating} onClick={() => requestClose()}>
              Cancel
            </Button>
          </div>
        </>
      ) : (
        <div className="space-y-2">
          <fieldset disabled={busy} className="space-y-2">
            {operations.map((o, i) =>
              o.op === "addModel" ? (
                <ModelForm
                  // biome-ignore lint/suspicious/noArrayIndexKey: the proposal's operations by their place
                  key={i}
                  args={o.args}
                  onArgs={(args) => setArgs(i, args)}
                  onProblem={(message) => reportProblem(i, message)}
                />
              ) : o.op === "addAction" &&
                typeof o.args.on === "string" &&
                models.some((m) => m.name === o.args.on) &&
                !o.args.merge &&
                !o.args.split &&
                !o.args.copy ? (
                // biome-ignore lint/suspicious/noArrayIndexKey: the proposal's operations by their place
                <div key={i} className="space-y-1">
                  <p className="text-sm">{words?.(o.op, o.args) ?? o.description}</p>
                  <ProposedActionRows
                    key={proposal.id}
                    args={o.args}
                    model={models.find((m) => m.name === o.args.on) as ModelIR}
                    onArgs={(args) => setArgs(i, args)}
                    onProblem={(message) => reportProblem(i, message)}
                    help={(topic) => <HelpMark topic={topic} />}
                  />
                </div>
              ) : (
                // biome-ignore lint/suspicious/noArrayIndexKey: the proposal's operations by their place
                <p key={i} className="text-sm">
                  {words?.(o.op, o.args) ?? o.description}
                  {o.destructive && <span className="text-red-700"> (loses data)</span>}
                </p>
              ),
            )}
            {(problem || refused) && (
              <p role="status" className="text-sm text-red-700">
                {problem ?? refused}
              </p>
            )}
            {onCreated && creations.length === 0 && (
              <p role="status">
                This proposal does not add the requested item. Dismiss it and describe what to add.
              </p>
            )}
            {onCreated && creations.length > 1 && (
              <label className="block space-y-1">
                After creating, use
                <select
                  aria-label="After creating, use"
                  value={returned}
                  onChange={(event) => setChosen(event.target.value)}
                  className="block rounded border border-line px-2 py-1"
                >
                  <option value="">Choose what this links to</option>
                  {creations.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </fieldset>
          {/* What was worked out is of the change as proposed, not as edited here. */}
          {/* Always there, so that what is put in it later is read out. */}
          <p role="status" className={!edited && moved ? "text-sm text-muted" : "sr-only"}>
            {!edited && moved}
          </p>
          {!edited && (
            // On the panel's ground: the wizard's own is the one the lists have in Smith's thread.
            <div className="space-y-2 [&>section]:bg-panel">
              <Consequences all={proposal.verification?.consequences ?? []} />
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={busy || Boolean(problem) || Boolean(onCreated && !returned)}
              onClick={() => void create()}
            >
              Create
            </Button>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                if (edited) requestClose(dismiss);
                else dismiss();
              }}
            >
              Dismiss
            </Button>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={(event) => {
                const request = `${asked}${text.trim()}`;
                if (onAskForHelp) onAskForHelp(request, event.currentTarget);
                else handToSmith(request);
              }}
            >
              Ask Smith for help
            </Button>
          </div>
        </div>
      )}
      {confirmation}
    </section>
  );
}

/** A new kind of record as proposed: its name, and each field with its type, editable. */
function ModelForm({
  args,
  onArgs,
  onProblem,
}: {
  args: Record<string, unknown>;
  onArgs: (args: Record<string, unknown>) => void;
  /** Two fields of one name would merge into one: said, and Create waits. */
  onProblem: (problem: string | undefined) => void;
}) {
  // The rows as the person has them, two of one name included, so nothing merges unseen.
  const [rows, setRows] = useState(() =>
    Object.entries((args.fields ?? {}) as Record<string, unknown>),
  );
  const change = (next: [string, unknown][]) => {
    setRows(next);
    const names = next.map(([name]) => name.trim()).filter(Boolean);
    const twice = names.find((name, at) => names.indexOf(name) !== at);
    onProblem(twice ? `Two fields are called ${twice}: give one of them another name.` : undefined);
    onArgs({ ...args, fields: Object.fromEntries(next.filter(([name]) => name.trim())) });
  };
  return (
    <fieldset
      aria-label={`Kind of record ${String(args.model ?? "")}`}
      className="space-y-1 rounded-md border border-line bg-panel p-2"
    >
      <label className="flex items-center gap-2 text-xs">
        <span className="w-28 text-quiet">Kind of record</span>
        <input
          aria-label="Kind of record"
          value={String(args.model ?? "")}
          onChange={(e) => onArgs({ ...args, model: e.target.value })}
          className="h-7 flex-1 rounded-md border border-line px-2 text-sm"
        />
      </label>
      {rows.map(([name, type], i) => (
        // By place: a row keeps its boxes (and the focus) while its name is typed.
        // biome-ignore lint/suspicious/noArrayIndexKey: the rows by their place
        <div key={i} className="flex items-center gap-2 text-xs">
          <input
            aria-label={`Field ${i + 1}`}
            value={name}
            onChange={(e) => change(rows.map((f, at) => (at === i ? [e.target.value, f[1]] : f)))}
            className="h-7 w-28 rounded-md border border-line px-2 text-sm"
          />
          <input
            aria-label={`Type of field ${i + 1}`}
            value={typeof type === "string" ? type : JSON.stringify(type)}
            onChange={(e) => change(rows.map((f, at) => (at === i ? [f[0], e.target.value] : f)))}
            disabled={typeof type !== "string"}
            className="h-7 flex-1 rounded-md border border-line px-2 font-mono text-xs"
          />
          <button
            type="button"
            aria-label={`Leave out field ${i + 1}`}
            onClick={() => change(rows.filter((_, at) => at !== i))}
            className="text-quiet hover:text-red-700"
          >
            ×
          </button>
        </div>
      ))}
    </fieldset>
  );
}
