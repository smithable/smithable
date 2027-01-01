import type { Consequence } from "@smithable/core";
import { useState } from "react";
import type { Proposal, TraceEntry } from "../api";
import { ReportThis } from "../Feedback";
import { usageReceipt } from "../receipt";
import { plainFailure } from "../refusal";
import { Button, Input } from "../ui";
import { CustomCode, customFile } from "./custom-code";

/** Words an operation the Builder's way, where it can. */
export type Words = (
  op: string,
  args: Record<string, unknown>,
  proposed?: boolean,
) => string | undefined;
export type ShowMe = (operation: TraceEntry["operation"]) => (() => void) | undefined;

export function ProposalView({
  proposal,
  words,
  busy,
  onApply,
  onCancel,
  onOption,
  onRefine,
  onPart,
  onBuild,
  building,
  scope,
}: {
  proposal: Proposal;
  words?: Words;
  busy: boolean;
  onApply: () => void;
  onCancel: () => void;
  onOption?: (option: string) => void;
  /** The proposal asked again with a few more words, as the model's question does. */
  onRefine?: (more: string) => void;
  /** The part of a plan that can be done, shown as a proposal of its own. */
  onPart?: () => void;
  /** Builds a plan's custom work; without it none is offered. */
  onBuild?: () => void;
  building?: boolean;
  /** Whose proposal it is, for its report. */
  scope?: "reference-help";
}) {
  const [more, setMore] = useState("");
  const custom =
    proposal.kind === "change" ? proposal.operations.flatMap((o) => customFile(o.op, o.args)) : [];
  const all = proposal.kind === "change" ? (proposal.verification?.consequences ?? []) : [];
  // A rule the owner asked to keep: its own question, with an answer for each side of it (§6).
  const rules = all.filter((c) => c.about === "kept");
  return (
    <section
      aria-label="Proposal"
      aria-live="polite"
      className="relative space-y-3 rounded-md border border-line p-3"
    >
      {proposal.kind === "question" && (
        <button
          type="button"
          aria-label="Cancel this change"
          disabled={busy}
          onClick={onCancel}
          className="absolute top-2 right-2 rounded p-1 text-quiet hover:bg-subtle focus-visible:outline-2 focus-visible:outline-accent"
        >
          <span aria-hidden="true">×</span>
        </button>
      )}
      <p data-receipt className="text-xs text-quiet">
        {usageReceipt(
          proposal.usage,
          proposal.kind === "change"
            ? "proposed"
            : proposal.kind === "answer"
              ? "answered"
              : "nothing",
        )}
      </p>
      {proposal.kind === "change" && (
        <>
          <h3 className="text-sm font-semibold">Proposed change</h3>
          {proposal.note && (
            <p data-proposal-note className="text-sm text-muted">
              {proposal.note}
            </p>
          )}
          <ol
            data-proposed
            className="list-decimal space-y-1 rounded-md bg-accent/5 py-2 pr-3 pl-8 text-sm ring-1 ring-accent/15"
          >
            {proposal.operations.map((o) => (
              <li key={o.description}>
                {words?.(o.op, o.args, true) ?? o.description}
                {o.destructive && <span className="text-red-700"> (loses data)</span>}
              </li>
            ))}
          </ol>
          {custom.length > 0 && <CustomCode files={custom} />}
          <Consequences all={all} />
          <div className="flex flex-wrap gap-2">
            {rules.length > 0 && (
              <Button onClick={onCancel} disabled={busy}>
                Keep the rule
              </Button>
            )}
            <Button
              variant={rules.length > 0 ? "ghost" : "primary"}
              onClick={onApply}
              disabled={busy}
            >
              {rules.length > 0 ? "Change the rule" : "Apply"}
            </Button>
            {rules.length === 0 && (
              <Button variant="ghost" onClick={onCancel} disabled={busy}>
                Discard
              </Button>
            )}
          </div>
          {onRefine && (
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (more.trim()) onRefine(more.trim());
              }}
            >
              <Input
                aria-label="Refine the proposal"
                placeholder="Add to or correct this change"
                value={more}
                onChange={(e) => setMore(e.target.value)}
                className="flex-1"
              />
              <Button type="submit" variant="ghost" disabled={busy || !more.trim()}>
                Refine
              </Button>
            </form>
          )}
        </>
      )}
      {proposal.kind === "question" && (
        <>
          <p className="pr-6 text-sm">{proposal.question}</p>
          <div className="grid gap-2">
            {proposal.options.map((option) => (
              <Button
                key={option}
                variant="ghost"
                className="h-auto min-h-12 w-full justify-start border border-line px-4 py-3 text-left whitespace-normal"
                disabled={busy || !onOption}
                onClick={() => onOption?.(option)}
              >
                {option}
              </Button>
            ))}
          </div>
        </>
      )}
      {proposal.kind === "answer" && (
        <p className="text-sm" role="status">
          {proposal.text}
        </p>
      )}
      {proposal.kind === "plan" && (
        <PlanView
          plan={proposal}
          words={words}
          busy={busy}
          onPart={onPart}
          onBuild={onBuild}
          building={building}
          onCancel={onCancel}
          scope={scope}
        />
      )}
      {proposal.kind === "none" && <p className="text-sm">{proposal.reason}</p>}
      {proposal.kind === "failed" && (
        <>
          <p className="text-sm text-red-700">{plainFailure(proposal)}</p>
          {proposal.report && <ReportThis of={{ id: proposal.id, kind: "failed", scope }} />}
        </>
      )}
      {proposal.kind === "paused" && (
        <p className="text-sm" role="status" data-paused={proposal.paused.reason}>
          {pausedWords({ ...proposal.paused, invite: undefined })}
          {proposal.paused.invite && (
            <>
              {" "}
              <a
                href={proposal.paused.invite}
                target="_blank"
                rel="noreferrer"
                className="underline"
              >
                Invite someone
              </a>
            </>
          )}
        </p>
      )}
    </section>
  );
}

type Plan = Extract<Proposal, { kind: "plan" }>;

/** The places custom code has, as a person would say them. */
const PLACES = {
  query: "a list of its own",
  action: "what a button does",
  page: "a page of its own",
  hooks: "what follows when a record changes",
};

/** What a plan leaves out, in a line for the thread and for the voice. */
export const leftOut = (plan: Plan) =>
  plan.cannot.map(({ wants, why }) => `I can't do this part: ${wants}. ${why}`).join(" ");

/** What he can and cannot do of a request, and what would (docs/design/honest-plan.md §3). */
export function PlanView({
  plan,
  words,
  busy,
  onPart,
  onBuild,
  building,
  onCancel,
  scope,
}: {
  plan: Plan;
  words?: Words;
  busy: boolean;
  onPart?: () => void;
  /** Builds a plan's custom work; without it none is offered. */
  onBuild?: () => void;
  building?: boolean;
  onCancel: () => void;
  scope?: "reference-help";
}) {
  const list = "list-disc space-y-1 pl-5";
  const build = onBuild && plan.build;
  return (
    <div className="space-y-3 text-sm">
      {!plan.can && plan.note && <p>{plan.note}</p>}
      {plan.can && (
        <div>
          <p className="font-medium">I can do a part of this</p>
          <ul className={list}>
            {plan.can.operations.map((o) => (
              <li key={JSON.stringify([o.op, o.args])}>{words?.(o.op, o.args) ?? o.description}</li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <p className="font-medium">I can't do this part</p>
        <ul className={list}>
          {plan.cannot.map(({ wants, why }) => (
            <li key={wants}>
              {wants}: {why}
            </li>
          ))}
        </ul>
      </div>
      {plan.unsettled && (
        <p>I didn't manage the rest of it. That may still be possible: ask for it by itself.</p>
      )}
      {plan.work.length ? (
        <>
          <div>
            <p className="font-medium">It could be built as custom code</p>
            <ul className={list}>
              {plan.work.map(({ does, place }) => (
                <li key={`${place} ${does}`}>
                  {does} ({PLACES[place]})
                </li>
              ))}
            </ul>
          </div>
          <div>
            <p className="font-medium">What may still not work</p>
            <ul className={list}>
              {plan.risks.map((risk) => (
                <li key={risk}>{risk}</li>
              ))}
            </ul>
          </div>
          {build && build.adds.length > 0 && (
            <div>
              <p className="font-medium">Building it also does this to the app</p>
              <ul className={list}>
                {build.adds.map((adds) => (
                  <li key={adds}>{adds}</li>
                ))}
              </ul>
            </div>
          )}
          {build?.note && <p>{build.note}</p>}
          {build && <p>{build.estimate}</p>}
        </>
      ) : (
        <p>I don't know a way to build that in this app.</p>
      )}
      {plan.can && plan.note && <p>{plan.note}</p>}
      {building && (
        <p role="status">
          Building it. That can take many minutes. If any of it fails, the app is put back as it
          was.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {plan.can && onPart && (
          <Button disabled={busy} onClick={onPart}>
            Do the part you can
          </Button>
        )}
        {build && (
          <Button variant={plan.can ? "ghost" : "primary"} disabled={busy} onClick={onBuild}>
            Build the rest
          </Button>
        )}
        <Button variant="ghost" disabled={busy} onClick={onCancel}>
          Leave it
        </Button>
        {plan.report && <ReportThis of={{ id: plan.id, kind: "plan", scope }} />}
      </div>
    </div>
  );
}

/**
 * Free building paused (T746), said in Smith's place, not as an error: what happened, when it
 * continues in the person's own time, and that changes made by rule still work.
 */
export function pausedWords(paused: {
  fault?: boolean;
  creditEnded?: boolean;
  reason: "day" | "month" | "shared" | "change";
  until: string;
  invite?: string;
  expected?: number;
  left?: number;
}): string {
  if (paused.creditEnded)
    return "Your credit ended before this change could finish. Try again when your credit is filled.";
  if (paused.fault && paused.reason === "change")
    return "Smith stopped because of a fault on our side. We have been told. No credit was taken. Nothing was changed. Please try again.";
  if (paused.reason === "change")
    return "This change used as much AI as one change may, so it was stopped before it was done. Your app is as it was before. Try it in smaller steps.";
  // The date in full: a month's pause may lift weeks away.
  const until = new Date(paused.until).toLocaleString([], {
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  });
  if (paused.fault)
    return `Smith is paused ${paused.reason === "shared" ? "for everyone" : "for this account"} until ${until} because of a fault on our side. We have been told. No credit was taken for this request. Try again then.`;
  const { expected, left } = paused;
  const euros = (n: number) => (n < 0.01 ? "less than €0.01" : `€${n.toFixed(2)}`);
  const why =
    paused.reason === "shared"
      ? `Free building with a model is paused for everyone for a while. It continues ${until}.`
      : expected !== undefined && left !== undefined
        ? `This change is expected to use about ${euros(expected)} of your AI credit, and ${left ? euros(left) : "nothing"} is left. Nothing was started. Your credit is filled again ${until}.`
        : `You have used this ${paused.reason}'s free building with a model. It continues ${until}.`;
  return `${why} Changes I can make by rule, without a model, still work: try a plain one, like adding a field.${paused.invite ? ` Invite someone: ${paused.invite}` : ""}`;
}

/** What a proposed change does beside itself: what else it touches, and the kept rules it changes. */
export function Consequences({ all }: { all: Consequence[] }) {
  const codes = all.filter((c) => c.about === "custom-code");
  const code = codes.length > 0;
  // A rule the owner asked to keep: its own question, with an answer for each side of it (§6).
  const rules = all.filter((c) => c.about === "kept");
  const consequences = [
    ...all.filter((c) => c.about !== "custom-code" && c.about !== "kept"),
    ...(code
      ? [
          {
            about: "custom-code",
            says: "Code written for this app uses what changes; check it still works afterwards.",
            // The strictest undo of the grouped entries, so "cannot be undone" is never lost.
            undo: codes.some((c) => c.undo === "none") ? "none" : codes[0]?.undo,
          },
        ]
      : []),
  ];
  return (
    <>
      {consequences.length > 0 && (
        // What else it touches (change-verified.md §5.2), above Apply, in the owner's words:
        // the app's own code is one line, never its file names.
        <section
          aria-label="What else it touches"
          className="space-y-1 rounded-md bg-subtle px-3 py-2 text-sm"
        >
          <h4 className="font-medium">What else it touches</h4>
          <ul className="list-disc space-y-0.5 pl-5">
            {consequences.map((c) => (
              <li key={`${c.about}:${c.says}`}>
                {c.says}
                {c.undo === "none" && <span className="text-red-700"> (cannot be undone)</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {rules.length > 0 && (
        <section
          aria-label="Rules you keep"
          className="space-y-1 rounded-md bg-subtle px-3 py-2 text-sm ring-1 ring-accent/30"
        >
          <h4 className="font-medium">It changes a rule you asked to keep</h4>
          {rules.map((c) => (
            <p key={c.says}>{c.says}</p>
          ))}
          <p className="text-muted">
            If you change it, confirm the rule again under Behavior, beside its deadline in
            Capacity. Until then it is shown as an open question.
          </p>
        </section>
      )}
    </>
  );
}
