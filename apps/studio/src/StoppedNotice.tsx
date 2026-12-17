// The notice for a change that stopped on Smithable's side (T4140): a plain sentence first, the
// technical text folded under it, and Report this beside Troubleshoot and Dismiss. A refusal of the
// person's own input has none of the three but Dismiss.
import { Button } from "./ui";

export const STOPPED_SENTENCE =
  "Smithable could not finish this change, so it was not applied. You can report it, and we will look at it.";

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
  onReport,
  onTroubleshoot,
  onDismiss,
}: {
  failure?: boolean;
  report?: "offer";
  onReport: () => void;
  onTroubleshoot: () => void;
  onDismiss: () => void;
}) {
  return (
    <>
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
