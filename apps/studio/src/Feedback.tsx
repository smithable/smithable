// "Leave feedback" (A 242): the person's words, and up to three things they choose to add, each
// off at first and shown in full before anything leaves: what they did in Studio this session
// (the Changes lines), the spec files as a report sends them, and the last failure's report. It
// goes where Report this goes (cli/src/report.ts): the service when hosted; otherwise a public
// GitHub issue the panel says is public, or a mail. No "always" or "never": each time a choice.
// Opened from Smith's plan or failure (docs/design/honest-plan.md §5) it says which kind it is and
// what always goes, in Smithable's own words; the person's words are then optional.
import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { useCodeModeOn } from "./code-jump";
import { Button, DialogHeader } from "./ui";

// The preview's headings without Code mode: what each part of the description is, not its file
// (T2072); what is sent is the same either way.
const PART_NAME: Record<string, string> = {
  "smithable.yml": "What the app does",
  "smithable.auth.yml": "Who can sign in and what they may do",
  "smithable.ux.yml": "How it looks",
  "smithable.content.yml": "Its words",
  "smithable.context.yml": "How it is built",
  "smithable.kept.yml": "The rules you keep checked",
};

/** What a report is of: Smith's plan, or a change he did not manage. */
export interface ReportOf {
  id: string;
  kind: "plan" | "failed";
  scope?: "reference-help";
}

type Part = "changes" | "specFiles" | "failure" | "asked" | "plan" | "error";
const NONE: Record<Part, boolean> = {
  changes: false,
  specFiles: false,
  failure: false,
  asked: false,
  plan: false,
  error: false,
};

/**
 * Said before the button where a report opens as an issue (a checkout, never a service): the text
 * is in the link itself, cut where it is too long, so GitHub has it before anything is submitted.
 */
export function GitHubNote({ mail = false }: { mail?: boolean }) {
  return (
    <p className="text-xs text-muted">
      This opens a link to GitHub with as much of the text as fits. Opening it already sends GitHub
      that text, before you submit the issue there. Once you submit it, anyone can read it.
      {mail && " You can send it by mail instead."}
    </p>
  );
}

/** Report this, beside a plan or a failure of Smith's: it opens the panel and sends nothing. */
export function ReportThis({ of }: { of: ReportOf }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" onClick={() => setOpen(true)}>
        Report this
      </Button>
      {open && <FeedbackDialog of={of} onClose={() => setOpen(false)} />}
    </>
  );
}

export function FeedbackDialog({
  of,
  changes = [],
  prefill = "",
  onClose,
}: {
  /** A report of what Smith answered, in place of feedback on anything. */
  of?: ReportOf;
  /** This session's Changes lines, as Changes words them. */
  changes?: string[];
  /** Words already said to Smith ("feedback: …"). */
  prefill?: string;
  onClose: () => void;
}) {
  const codeMode = useCodeModeOn();
  const dialog = useRef<HTMLDialogElement>(null);
  const discard = useRef<HTMLDialogElement>(null);
  const sending = useRef(false);
  const closing = useRef(false);
  const initialComment = useRef(prefill.trim());
  const [comment, setComment] = useState(prefill);
  const [info, setInfo] = useState<{
    hosted: boolean;
    closed?: true;
    specFiles: Record<string, string>;
    failure?: string;
    always?: string;
    asked?: string;
    plan?: string;
    error?: string;
  }>();
  const [add, setAdd] = useState(NONE);
  const [about, setAbout] = useState<"broken" | "missing">(
    of?.kind === "plan" ? "missing" : "broken",
  );
  const title = of ? "Report this" : "Leave feedback";
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string>();
  const [error, setError] = useState<string>();
  const [link, setLink] = useState<string>();
  // By its values: the object is a new one each time the opener renders.
  const [ofId, scope] = [of?.id, of?.scope];
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    if (ofId !== undefined)
      api.smithReport(ofId, scope).then(
        (parts) => (parts.ok ? setInfo(parts) : setError(parts.message)),
        (e: Error) => setError(e.message),
      );
    else api.feedback().then(setInfo, () => setInfo({ hosted: false, specFiles: {} }));
  }, [ofId, scope]);
  const ready = Boolean(info && !info.closed && (of || comment.trim()));
  const hasDraft =
    !done && (comment.trim() !== initialComment.current || Object.values(add).some(Boolean));
  const close = () => {
    if (sending.current) return;
    if (hasDraft) discard.current?.showModal();
    else dialog.current?.close();
  };
  const send = async (via: "issue" | "mail") => {
    if (sending.current || !ready || !info || done) return;
    sending.current = true;
    setBusy(true);
    setError(undefined);
    const { changes: withChanges, failure, specFiles, ...smiths } = add;
    const result = await (of
      ? api.sendSmithReport({
          id: of.id,
          ...(of.scope ? { scope: of.scope } : {}),
          about,
          comment: comment.trim(),
          ...smiths,
          specFiles,
          via,
          shown: { specFiles: info.specFiles },
        })
      : api.sendFeedback(
          comment.trim(),
          {
            ...(withChanges ? { changes } : {}),
            ...(specFiles ? { specFiles: true } : {}),
            ...(failure ? { failure: true } : {}),
          },
          via,
          { specFiles: info.specFiles, failure: info.failure },
        )
    ).catch((e: Error) => ({ ok: false, message: e.message, url: undefined, sent: undefined }));
    sending.current = false;
    setBusy(false);
    if (!result.ok) {
      setError(result.message ?? "The feedback could not be sent.");
      return;
    }
    // Opened after a wait, a browser may block the new tab: the link stays in the panel too.
    if (result.url) {
      setLink(result.url);
      window.open(result.url, "_blank", "noopener");
    }
    setDone(
      result.url
        ? via === "mail"
          ? "It is ready in your mail program. Thank you."
          : "The link to GitHub is ready. The issue is not public until you submit it there. Thank you."
        : (result.message ?? "Sent to the Smithable team. Thank you."),
    );
  };
  const part = (key: Part, label: string, shown: string | undefined) =>
    shown === undefined ? null : (
      <div className="space-y-1">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={add[key]}
            disabled={busy || Boolean(done)}
            onChange={(e) => setAdd({ ...add, [key]: e.target.checked })}
          />
          {label}
        </label>
        <details className="pl-6 text-xs">
          <summary className="cursor-pointer text-accent">What this sends</summary>
          <pre className="mt-1 max-h-40 overflow-auto rounded border border-line bg-surface p-2 whitespace-pre-wrap">
            {shown}
          </pre>
        </details>
      </div>
    );
  return (
    <dialog
      ref={dialog}
      aria-label={title}
      onClose={(event) => {
        event.stopPropagation();
        // A platform dismiss can close without a cancelable event. Restore the editor in place.
        if (!closing.current && (sending.current || hasDraft)) {
          dialog.current?.showModal();
          if (!sending.current) close();
        } else onClose();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key !== "Escape" || discard.current?.open) return;
        event.preventDefault();
        close();
      }}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
      className="m-auto w-[min(40rem,92vw)] rounded-lg bg-panel p-0 text-fg shadow-xl backdrop:bg-black/40"
    >
      <DialogHeader
        title={title}
        closeLabel={of ? "Close report" : "Close feedback"}
        onClose={close}
        disabled={busy}
      />
      <div className="space-y-3 p-4">
        {of && (
          <fieldset className="flex flex-wrap gap-4 text-sm" disabled={busy || Boolean(done)}>
            <legend className="sr-only">What it is about</legend>
            {(
              [
                ["missing", "Something is missing"],
                ["broken", "Something is broken"],
              ] as const
            ).map(([kind, label]) => (
              <label key={kind} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="about"
                  checked={about === kind}
                  onChange={() => setAbout(kind)}
                />
                {label}
              </label>
            ))}
          </fieldset>
        )}
        {info?.always && (
          <div className="space-y-1 text-xs">
            <p className="text-muted">This is always sent, with which of the two it is:</p>
            <pre
              data-always
              className="rounded border border-line bg-surface p-2 whitespace-pre-wrap"
            >
              {info.always}
            </pre>
          </div>
        )}
        <textarea
          aria-label={of ? "Your own words, if you like" : "Your feedback"}
          value={comment}
          readOnly={busy || Boolean(done)}
          onChange={(e) => setComment(e.target.value)}
          maxLength={5000}
          rows={5}
          placeholder={
            of ? "Your own words, if you like" : "What works, what does not, what you wish it did"
          }
          aria-describedby={info?.hosted ? "feedback-leave-out" : undefined}
          className="block w-full resize-y rounded-md border border-line-strong bg-panel px-2 py-1.5 text-sm"
        />
        {info?.hosted && (
          <p id="feedback-leave-out" className="text-xs text-muted">
            Please leave out names, other people's details, health, beliefs, crimes, children and
            passwords.
          </p>
        )}
        <p className="text-xs text-muted">You may add, each only if you tick it:</p>
        {part("asked", "What I asked Smith", info?.asked)}
        {part("plan", "Smith's plan, which repeats what I asked in other words", info?.plan)}
        {part("error", "The error", info?.error)}
        {part(
          "changes",
          "What I did in Studio this session",
          changes.length ? changes.join("\n") : undefined,
        )}
        {part(
          "specFiles",
          "My app's description, all of it, as Studio keeps it",
          info && Object.keys(info.specFiles).length
            ? Object.entries(info.specFiles)
                .map(
                  ([name, text]) => `# ${codeMode ? name : (PART_NAME[name] ?? "More")}\n${text}`,
                )
                .join("\n")
            : undefined,
        )}
        {part("failure", "The last failure's report", info?.failure)}
        {info?.closed && <p role="status">This service takes no reports from here.</p>}
        {info && !info.hosted && !info.closed && <GitHubNote mail />}
        {busy && <p role="status">Finishing the feedback request…</p>}
        {error && <p role="alert">{error}</p>}
        {done && (
          <p role="status" className="text-sm">
            {done}{" "}
            {link && (
              <a href={link} target="_blank" rel="noreferrer" className="text-accent underline">
                {link.startsWith("mailto:") ? "Open the mail" : "Open the issue"}
              </a>
            )}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {done ? (
            <Button onClick={close}>Close</Button>
          ) : (
            <>
              <Button variant="ghost" disabled={busy} onClick={close}>
                Cancel
              </Button>
              {info && !info.hosted && !info.closed && (
                <Button variant="ghost" disabled={busy || !ready} onClick={() => void send("mail")}>
                  Send by mail
                </Button>
              )}
              <Button disabled={busy || !ready} onClick={() => void send("issue")}>
                {info?.hosted || info?.closed ? "Send" : "Open the issue"}
              </Button>
            </>
          )}
        </div>
      </div>
      <dialog
        ref={discard}
        aria-label="Discard feedback?"
        onCancel={(event) => event.stopPropagation()}
        onClose={(event) => event.stopPropagation()}
        className="m-auto w-[min(24rem,92vw)] rounded-lg bg-panel p-0 text-fg shadow-xl backdrop:bg-black/40"
      >
        <DialogHeader
          title="Discard feedback?"
          closeLabel="Close discard confirmation"
          onClose={() => discard.current?.close()}
        />
        <div className="flex flex-wrap justify-end gap-2 p-4">
          <Button variant="ghost" onClick={() => discard.current?.close()}>
            Keep editing
          </Button>
          <Button
            onClick={() => {
              closing.current = true;
              discard.current?.close();
              dialog.current?.close();
            }}
          >
            Discard changes
          </Button>
        </div>
      </dialog>
    </dialog>
  );
}
