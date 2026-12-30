// The notice for a change that stopped on Smithable's side (T4140): a plain sentence first, the
// technical text folded under it, and Report this beside Troubleshoot and Dismiss. A refusal of the
// person's own input has none of the three but Dismiss.
import { Button } from "./ui";

export const STOPPED_SENTENCE = "Smithable could not finish this change, so it was not applied.";
/** Said only where a report is offered for this change (not for a person who chose never to report). */
export const REPORT_HINT = " You can report it, and we will look at it.";

/** What the update does to the app's records, said before the person presses the button. */
export const UPDATE_SENTENCE =
  "This app was made with an earlier version of Smithable and has to be updated before it can be changed. Your change was not made: make it again after the update. The update may change how the app's records are kept. It is tried on a copy of them first, and if it would delete or change anything in them, you are asked before that happens. Undo takes the update back, with the records as they were, until you make another change.";

/** Before the question of an update that is ready and only waits for a yes. */
export const ASKED_FIRST =
  "This app was made with an earlier version of Smithable and has to be updated before it can be changed. Your change was not made: make it again after the update.";

/** What Smith says of his change meanwhile: Studio's own bar has the words and the button. */
export const UPDATE_FIRST =
  "The app has to be updated before it can be changed. Update it from the message in Studio, then apply this again.";

/**
 * What a result says in the notice. A change that stopped on Smithable's side (failed) says the plain
 * sentence with the run's own text folded under it, and has Troubleshoot, also for a person who chose
 * never to report (then no offer, so no Report this); a refusal of the person's input says its own words.
 */
export function stoppedNotice(
  result: {
    ok: boolean;
    failed?: boolean;
    report?: "offer";
    updateNeeded?: true;
    updateAsks?: { digest: string; question: string };
  },
  text: string,
  canUpdate = false,
): {
  text: string;
  detail?: string;
  failure: boolean;
  report?: "offer";
  update?: true;
  /** The yes the button gives: to the question in the text. */
  agrees?: string;
} {
  if (!result.ok && result.updateAsks)
    return {
      text: `${ASKED_FIRST} ${result.updateAsks.question}`,
      failure: false,
      update: true,
      agrees: result.updateAsks.digest,
    };
  // Nothing went wrong: the app is only behind, and the person can bring it up to date.
  if (!result.ok && result.updateNeeded && canUpdate)
    return { text: UPDATE_SENTENCE, detail: text, failure: false, update: true };
  const failure = !result.ok && Boolean(result.failed || result.report);
  return failure
    ? {
        text: result.report ? STOPPED_SENTENCE + REPORT_HINT : STOPPED_SENTENCE,
        detail: text,
        failure,
        report: result.report,
      }
    : { text, failure, report: result.report };
}

export function StoppedText({ text, detail }: { text: string; detail?: string }) {
  return (
    <span className="min-w-[14rem] flex-1 whitespace-pre-wrap">
      {text}
      {detail && (
        <details className="mt-1 text-xs text-fg-soft">
          <summary className="cursor-pointer">Technical details</summary>
          <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap font-mono">{detail}</pre>
        </details>
      )}
    </span>
  );
}

export function StoppedActions({
  failure,
  report,
  update,
  busy,
  onUpdate,
  onReport,
  onTroubleshoot,
  onDismiss,
}: {
  failure?: boolean;
  report?: "offer";
  /** The app has to be updated first, and may be from here. */
  update?: boolean;
  busy?: boolean;
  onUpdate?: () => void;
  onReport: () => void;
  onTroubleshoot: () => void;
  onDismiss: () => void;
}) {
  return (
    <>
      {update && (
        <Button disabled={busy} onClick={onUpdate}>
          Update the app
        </Button>
      )}
      {failure && report === "offer" && (
        <Button variant="ghost" onClick={onReport}>
          Report this
        </Button>
      )}
      {failure && (
        <Button variant="ghost" onClick={onTroubleshoot}>
          Troubleshoot
        </Button>
      )}
      <Button variant="ghost" onClick={onDismiss}>
        Dismiss
      </Button>
    </>
  );
}
