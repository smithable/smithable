import { type Diagnostic, diagnosticPlace } from "@smithable/core";
import { useCodeModeOn } from "./code-jump";
import { ownerReason, refusalReason } from "./refusal";
import { Button } from "./ui";

// Additive validator metadata; older engines still get a plain fallback and their Code details.
export type PresentedDiagnostic = Diagnostic & {
  plain?: { message: string; path: (string | number)[] };
};
const KINDS: Record<string, string> = {
  timers: "timer",
  models: "kind of record",
  pages: "page",
  actions: "action",
  outgoing: "message",
};

/**
 * The validator's errors. `refused`: they are why a change was not made, and the app is as it was;
 * without it they are in the app's own files.
 */
export function ValidationNotice({
  diagnostics,
  refused = false,
  code,
  onOpen,
  onDismiss,
}: {
  diagnostics: PresentedDiagnostic[];
  refused?: boolean;
  code: boolean;
  onOpen: (diagnostic: PresentedDiagnostic) => void;
  onDismiss?: () => void;
}) {
  const codeMode = useCodeModeOn();
  const said = (d: PresentedDiagnostic) =>
    d.plain?.message ??
    (refused
      ? refusalReason(d)
      : (ownerReason(d.message, d.file) ??
        "A setting in this app needs attention before it can run."));
  // One reason at several places is one reason to the person, unless each has its own way there.
  const shown =
    refused && !code
      ? diagnostics.filter(
          (d, i) =>
            d.plain?.path.length || diagnostics.findIndex((other) => said(other) === said(d)) === i,
        )
      : diagnostics;
  return (
    <div
      role="alert"
      data-validation-notice
      className="space-y-2 border-b border-red-200 bg-red-50 px-4 py-2 text-sm"
    >
      {refused && !code && <p>This change could not be made, so nothing was changed.</p>}
      {shown.map((d) => {
        const kind = KINDS[String(d.plain?.path[0])] ?? "setting";
        const details = `${diagnosticPlace(d)} — ${d.message}${d.hint ? `\n${d.hint}` : ""}`;
        return (
          <div
            data-validation-code={d.code}
            key={`${d.file}:${d.line}:${d.column}:${d.code}:${d.message}`}
            className="space-y-1"
          >
            <div className="flex flex-wrap items-center gap-3">
              <span className="min-w-0 flex-1 whitespace-pre-wrap">{code ? details : said(d)}</span>
              {d.plain?.path.length ? (
                <Button variant="ghost" onClick={() => onOpen(d)}>
                  Open {kind}
                </Button>
              ) : null}
            </div>
            {!code && codeMode && (
              <details>
                <summary className="cursor-pointer text-xs">Code details</summary>
                <p className="mt-1 whitespace-pre-wrap font-mono text-xs">{details}</p>
              </details>
            )}
          </div>
        );
      })}
      {onDismiss && (
        <Button variant="ghost" onClick={onDismiss}>
          Dismiss
        </Button>
      )}
    </div>
  );
}
