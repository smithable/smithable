import type { Diagnostic } from "@smithable/core";
import type { Part, SummarySection } from "@smithable/index";
import type { Assumption } from "../api";
import { Button, cx } from "../ui";
import { CHIP, SMITHS } from "./chat-style";

/** What Smith answers by himself (studio-v3.md §2), from the app and its checks. */
export interface Ready {
  sections: SummarySection[];
  /** The presentation's parts (smith-first.md §3), from the app by rule. */
  parts?: Part[];
  /** The app's name, for the greeting. */
  appName?: string;
  /** The validator's notes: advice with its fix. */
  notes: Diagnostic[];
  /** Hosted: where the app is published and shared. */
  home?: string;
  /** The service's state, said at publishing (legal-1.0 U4), with its Acceptable Use Policy. */
  data?: "test" | "live";
  aup?: string;

  /** Applies a note's fix through the operation path, as any change. */
  apply: (op: string, args: Record<string, unknown>) => void;
}

export type ReadyPrompt = "next" | "publish" | "add" | "access" | "idea";

/** The ready prompts, under the box: resting while words are in it, and saying so. */
export function ReadyChips({
  open,
  setOpen,
  disabled,
  resting = false,
  onPick,
  leftOpen = [],
  onReask,
  history = [],
  onSay,
  onFeedback,
  ideas = false,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
  /** The chip that opens Leave feedback (A 242). */
  onFeedback?: () => void;
  /** The history's chips when a line is still in place (ask-flows.md §8), said as if typed. */
  history?: string[];
  onSay?: (text: string) => void;
  disabled: boolean;
  /** Off for the words in the box, which the person is told. */
  resting?: boolean;
  /** The draft's assumptions nobody answered: offered again ("You left open: …"). */
  leftOpen?: Assumption[];
  onReask?: (a: Assumption) => void;
  /** Whether Smith has ideas for whoever is here: the app's owner. */
  ideas?: boolean;
  onPick: (prompt: ReadyPrompt) => void;
}) {
  const chips: [ReadyPrompt, string][] = [
    ["access", "Who can do what?"],
    ["next", "What should I do next?"],
    ...(ideas ? [["idea", "Do you have an idea for my app?"] satisfies [ReadyPrompt, string]] : []),
    ["add", "Help me add…"],
    ["publish", "How do I publish?"],
  ];
  return (
    <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer text-xs font-medium text-muted">Suggested topics</summary>
      <fieldset
        aria-label="Ready prompts"
        disabled={disabled}
        className="mt-1.5 flex flex-wrap gap-1.5"
      >
        <legend className="sr-only">Ready prompts</legend>
        {chips.map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => onPick(id)}
            className={cx(CHIP, "disabled:pointer-events-none disabled:opacity-50")}
          >
            {label}
          </button>
        ))}
        {history.map((text) => (
          <button
            key={text}
            type="button"
            onClick={() => onSay?.(text)}
            className={cx(CHIP, "disabled:pointer-events-none disabled:opacity-50")}
          >
            {text}
          </button>
        ))}
        {onFeedback && (
          <button type="button" onClick={onFeedback} className={CHIP}>
            Leave feedback
          </button>
        )}
        {leftOpen.map((a) => (
          <button
            key={a.question}
            type="button"
            onClick={() => onReask?.(a)}
            className={cx(CHIP, "disabled:pointer-events-none disabled:opacity-50")}
          >
            You left open: {a.question}
          </button>
        ))}
        {resting && (
          <p className="w-full text-xs text-quiet">Send or clear the box to use these.</p>
        )}
      </fieldset>
    </details>
  );
}

/**
 * Who can do what, by rule: the presentation's parts on signing in, visitors and the signed in,
 * which the short presentation leaves for this question (Johan, 2026-12-05).
 */
export function accessWords(parts: Part[] = []): string {
  const said = parts.filter((p) => ["roles", "visitors", "signedIn"].includes(p.part));
  return said.length
    ? said.map((p) => p.text).join(" ")
    : "Nothing in the app says yet who can do what.";
}

/** The answer to the ready prompt picked, Smith's by rule, shown until another request. */
export function ReadyAnswer({ shown, ready }: { shown: "next" | "publish"; ready: Ready }) {
  return (
    <>
      {shown === "next" && (
        <section aria-label="What to do next" className={cx(SMITHS, "space-y-1")}>
          {ready.notes.length === 0 ? (
            <p>Nothing stands out: the app's checks have no advice. Try it in the preview.</p>
          ) : (
            ready.notes.slice(0, 5).map((n) => (
              <p key={`${n.line}:${n.message}`} className="flex items-baseline gap-2">
                <span className="flex-1">{n.message}</span>
                {n.fix && (
                  <Button
                    variant="ghost"
                    className="h-6 shrink-0"
                    onClick={() => n.fix && ready.apply(n.fix.op, n.fix.args)}
                  >
                    Apply
                  </Button>
                )}
              </p>
            ))
          )}
        </section>
      )}
      {shown === "publish" && (
        <section aria-label="How to publish" className={SMITHS}>
          {ready.home ? (
            <p>
              On smithable.ai it is one step:{" "}
              <a href={ready.home} className="text-accent underline">
                Publish and share
              </a>{" "}
              gives the app its address, with sign-in and backups.
            </p>
          ) : null}
          {ready.home && ready.data && <PublishState data={ready.data} aup={ready.aup} />}
          {ready.home ? null : (
            <p>
              On your own machine an app is published as a container:{" "}
              <a
                href="https://docs.smithable.ai/self-host.html"
                target="_blank"
                rel="noreferrer"
                className="text-accent underline"
              >
                Self-hosting
              </a>{" "}
              says how, with its Release checks.
            </p>
          )}
        </section>
      )}
    </>
  );
}

/**
 * The service's state at publishing, as it is (legal-1.0 U4): test hosting only while the service
 * refuses real data, or live within the Acceptable Use Policy.
 */
export function PublishState({ data, aup }: { data: "test" | "live"; aup?: string | undefined }) {
  const policy = aup ? (
    <a href={aup} target="_blank" rel="noreferrer" className="text-accent underline">
      Acceptable Use Policy
    </a>
  ) : (
    "Acceptable Use Policy"
  );
  return data === "test" ? (
    <p data-part="publish-state" data-state="test">
      Test hosting only. Use fictional data. Do not collect real bookings, customer records or
      mailbox messages. Public demo visitors may still generate technical logs, which are covered by
      the stated privacy arrangements.
    </p>
  ) : (
    <p data-part="publish-state" data-state="live">
      Visitors will be able to use the public pages and forms. Real data is permitted within the{" "}
      {policy}. Review access rules, your app's privacy notice and any AI features before
      publishing. This plan has no contractual uptime SLA. Keep an export of important data.
    </p>
  );
}
