// A change's verification in Studio (docs/design/change-verified.md §5.2, A 236): the one line,
// which opens the checks behind it and the consequences, and "Test it", which runs the next
// depth on the newest revision. Read from the result kept for the change's revision.
import type { Verification } from "@smithable/core";
import { useEffect, useState } from "react";
import { api, LOST } from "./api";
import { useCodeModeOn } from "./code-jump";
import { cx } from "./ui";
import {
  checkLines,
  KEPT_WAIT,
  nextDepth,
  resultPending,
  ruleLines,
  verifiedLine,
} from "./verified";

/**
 * The verification kept for each of these changes, by id, read again when they change, and while
 * the newest one has no result yet or its kept rules are still being checked. A change made since
 * has a run of its own.
 */
export function useVerified(
  ids: string[],
): [Record<string, Verification>, (id: string, v: Verification) => void, boolean] {
  const [found, setFound] = useState<Record<string, Verification>>({});
  const key = ids.join(",");
  // The changes whose first question has its answer: only then is the newest asked for again, so
  // that no slow first answer comes in the place of a newer one.
  const [asked, setAsked] = useState("");
  // biome-ignore lint/correctness/useExhaustiveDependencies: the ids' text is the signal
  useEffect(() => {
    setAsked("");
    if (!key) return;
    let current = true;
    api
      .verified(key.split(","))
      .then(
        (v) => current && setFound(v),
        () => undefined,
      )
      .finally(() => current && setAsked(key));
    return () => {
      current = false;
    };
  }, [key]);
  const newest = ids[0] ?? "";
  const shown = found[newest];
  const waiting = newest !== "" && asked === key && resultPending(shown);
  useEffect(() => {
    if (!waiting) return;
    const since = Date.now();
    const over = () => Date.now() - since > KEPT_WAIT;
    // One question at a time, and none answered after the wait is over: an older answer never
    // comes in the place of a newer one.
    let asking = false;
    let current = true;
    const timer = setInterval(() => {
      if (over()) return clearInterval(timer);
      if (asking) return;
      asking = true;
      api
        .verified([newest])
        .then(
          (v) => current && !over() && setFound((f) => (v[newest] ? { ...f, ...v } : f)),
          () => undefined,
        )
        .finally(() => {
          asking = false;
        });
    }, 2000);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [waiting, newest]);
  // The third: whether what is kept for these has been asked and answered.
  return [found, (id, v) => setFound((f) => ({ ...f, [id]: v })), asked === key];
}

const UNTESTED = "The app could not be tested.";

export function Verified({
  verification,
  newest = false,
  inReview = false,
  onTested,
}: {
  verification: Verification;
  /** The newest change: "Test it" runs the next depth on it. */
  newest?: boolean;
  /** In Review: the sentence in the size around it, "Test it" below, each check behind a press. */
  inReview?: boolean;
  onTested?: (v: Verification) => void;
}) {
  const codeMode = useCodeModeOn();
  const [open, setOpen] = useState(false);
  const depth = newest ? nextDepth(verification) : undefined;
  // Held here, so that a test under way is still shown after the checks are folded and opened.
  const test = useTest(verification.revision, onTested);
  const failed = verification.checks.some((c) => c.state === "failed");
  // In Review a failed check is never folded.
  const stands = inReview && (failed || ruleLines(verification).some((r) => r.failed));
  const line = verifiedLine(verification, codeMode);
  const tone = failed ? "text-red-700" : "text-muted";
  const button = depth && <TestButton depth={depth} {...test} />;
  return (
    <div data-verified className={inReview ? "space-y-1" : "text-xs"}>
      {inReview ? (
        <>
          <p className={tone}>{line}</p>
          {button && <div className="text-xs">{button}</div>}
          {!stands && (
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
              className="block text-accent hover:underline"
            >
              {open ? "Hide the checks" : "Show each check"}
            </button>
          )}
        </>
      ) : (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className={cx("text-left hover:underline", tone)}
        >
          {line}
        </button>
      )}
      {(open || stands) && (
        <div className={cx("mt-1 space-y-1", inReview && "text-xs")}>
          <ul aria-label="What was checked" className="space-y-0.5 text-muted">
            {checkLines(verification, codeMode).map((c) => (
              <li key={c.id} className={c.state === "failed" ? "text-red-700" : undefined}>
                {c.text}
              </li>
            ))}
          </ul>
          {ruleLines(verification).length > 0 && (
            <ul aria-label="Rules you keep" className="list-disc pl-4 text-muted">
              {ruleLines(verification).map((r) => (
                <li key={r.name} className={r.failed ? "text-red-700" : undefined}>
                  {r.text}
                </li>
              ))}
            </ul>
          )}
          {verification.consequences.length > 0 && (
            <ul aria-label="What it did" className="list-disc pl-4 text-muted">
              {verification.consequences.map((c) => (
                <li key={`${c.about}:${c.says}`}>{c.says}</li>
              ))}
            </ul>
          )}
          {!inReview && button}
        </div>
      )}
    </div>
  );
}

/** A test under way, and what came instead of a result when none did. */
function useTest(
  /** The revision the result belongs under; without one, whatever was tested is taken. */
  of: string | undefined,
  onTested: ((v: Verification) => void) | undefined,
) {
  const [testing, setTesting] = useState(false);
  // To an owner, and in Code mode as the command wrote it.
  const [said, setSaid] = useState<{ owner: string; code: string }>();
  const run = (depth: "tests" | "browser") => {
    setTesting(true);
    setSaid(undefined);
    void api
      .verify(depth)
      .then(
        (r) => {
          // Tested on the newest revision: filed under this change only when it is that.
          if (r.verification && (of === undefined || r.verification.revision === of))
            onTested?.(r.verification);
          else if (r.verification) {
            const newer = "A newer change came since; it was tested instead.";
            setSaid({ owner: newer, code: newer });
          } else setSaid({ owner: UNTESTED, code: r.output ?? "" });
        },
        (e: Error) => setSaid({ owner: e.message === LOST ? LOST : UNTESTED, code: e.message }),
      )
      .finally(() => setTesting(false));
  };
  return { testing, said, run };
}

function TestButton({
  depth,
  testing,
  said,
  run,
}: { depth: "tests" | "browser" } & ReturnType<typeof useTest>) {
  const codeMode = useCodeModeOn();
  return (
    <>
      <button
        type="button"
        disabled={testing}
        className="rounded border border-line px-2 py-0.5 text-accent hover:border-accent disabled:opacity-50"
        onClick={() => run(depth)}
      >
        {testing ? "Testing…" : "Test it"}
      </button>
      {said && <p className="text-red-700">{codeMode ? said.code : said.owner}</p>}
    </>
  );
}

/** "Test it" where nothing is kept to fold it under. */
export function TestIt({
  depth,
  of,
  onTested,
}: {
  depth: "tests" | "browser";
  of?: string;
  onTested?: (v: Verification) => void;
}) {
  return <TestButton depth={depth} {...useTest(of, onTested)} />;
}
