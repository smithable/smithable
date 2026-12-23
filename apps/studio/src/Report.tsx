// "Report this": the report of a failure, shown in full before it is sent (cli/src/report.ts).
// Sent to the service when hosted; self-hosted, a prefilled GitHub issue opens. Each report is
// sent by hand (legal-1.0 section 3); "Never ask" is remembered for the person.
import { useCallback, useEffect, useRef, useState } from "react";
import { api, StudioRequestError } from "./api";
import { GitHubNote } from "./Feedback";
import { Button, DialogHeader } from "./ui";

export function ReportDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const previewBox = useRef<HTMLPreElement>(null);
  const loadNotice = useRef<HTMLParagraphElement>(null);
  const focusAfterLoad = useRef(false);
  const loadVersion = useRef(0);
  const [preview, setPreview] = useState("");
  const [github, setGithub] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string>();
  const [stale, setStale] = useState(false);
  const [done, setDone] = useState<string>();
  const [issue, setIssue] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    setLoading(true);
    setLoadError(undefined);
    setPreview("");
    try {
      const { text, github } = await api.report();
      if (version !== loadVersion.current) return;
      setPreview(text ?? "");
      setGithub(github === true);
      setStale(false);
      setError(undefined);
    } catch (reason) {
      if (version !== loadVersion.current) return;
      setLoadError(reason instanceof Error ? reason.message : "The report could not be loaded.");
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    dialog.current?.showModal();
    void load();
    return () => {
      loadVersion.current++;
    };
  }, [load]);
  useEffect(() => {
    if (!loading && focusAfterLoad.current) {
      focusAfterLoad.current = false;
      (previewBox.current ?? loadNotice.current)?.focus();
    }
  }, [loading]);
  const close = () => {
    if (!sending.current) dialog.current?.close();
  };
  const send = async (choice?: "never") => {
    if (sending.current || (!choice && (loading || stale || !preview))) return;
    sending.current = true;
    setBusy(true);
    setError(undefined);
    let preferenceSaved = false;
    try {
      const result = await api.sendReport(
        choice === "never" ? { send: false, choice } : { send: true, shown: preview },
      );
      if (!result.ok) {
        setError(result.message ?? "The report could not be sent.");
      } else if (choice === "never") {
        preferenceSaved = true;
      } else if (result.url !== undefined) {
        const issueLinkError = "Studio could not open the GitHub issue link.";
        let url: URL;
        try {
          url = new URL(result.url);
        } catch {
          setError(issueLinkError);
          return;
        }
        if (
          url.origin !== "https://github.com" ||
          url.pathname !== "/smithable/smithable/issues/new" ||
          url.username ||
          url.password
        ) {
          setError(issueLinkError);
          return;
        }
        setIssue(url.href);
        setDone(
          "The link to GitHub is ready. The issue is not public until you submit it there. Attach the app's description if you can.",
        );
        window.open(url.href, "_blank", "noopener");
      } else {
        setDone(result.message ?? "Sent. Thank you.");
      }
    } catch (error) {
      if (!choice && error instanceof StudioRequestError && error.status === 409) {
        setStale(true);
        setError("The report changed. Reload it and review the new preview before sending.");
      } else {
        setError(error instanceof Error ? error.message : "The report could not be sent.");
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
    if (preferenceSaved) close();
  };
  return (
    <dialog
      ref={dialog}
      aria-label="Report this"
      onClose={() => {
        if (sending.current) dialog.current?.showModal();
        else onClose();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      className="m-auto w-[min(48rem,92vw)] rounded-lg bg-panel p-0 text-fg shadow-xl backdrop:bg-black/40"
    >
      <DialogHeader title="Report this" closeLabel="Close report" onClose={close} disabled={busy} />
      <div className="space-y-3 p-4">
        {/* The error report's notice, as legal-1.0 U6 words it. */}
        <p className="text-sm text-muted">
          Send this report to Smithable to investigate the failure. Review the attached prompt, spec
          and log excerpt below: it is everything the report sends, with no records, uploads or code
          of your own. It is retained for 90 days unless an identified dispute requires restricted
          retention. Sending is optional.
        </p>
        {preview && (
          <pre
            ref={previewBox}
            tabIndex={-1}
            className="max-h-[50vh] overflow-auto rounded border border-line bg-surface p-2 text-xs whitespace-pre-wrap"
          >
            {preview}
          </pre>
        )}
        {preview && github && <GitHubNote />}
        {loading && <p role="status">Loading the report…</p>}
        {!loading && !loadError && !preview && (
          <p ref={loadNotice} tabIndex={-1} role="status">
            Nothing has failed, so there is nothing to report.
          </p>
        )}
        {loadError && (
          <p ref={loadNotice} tabIndex={-1} role="alert">
            {loadError}
          </p>
        )}
        {busy && <p role="status">Finishing the report request…</p>}
        {error && <p role="alert">{error}</p>}
        {done ? (
          <p role="status" className="text-sm">
            {done}{" "}
            {issue && (
              <a
                href={issue}
                target="_blank"
                rel="noopener noreferrer"
                className="text-accent underline"
              >
                Open the issue on GitHub
              </a>
            )}
          </p>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2">
          {done ? (
            <Button onClick={close}>Close</Button>
          ) : (
            <>
              <Button variant="ghost" disabled={busy} onClick={() => void send("never")}>
                Never ask
              </Button>
              <Button variant="ghost" disabled={busy} onClick={close}>
                Cancel
              </Button>
              {(stale || loadError) && (
                <Button
                  disabled={loading || busy}
                  onClick={() => {
                    focusAfterLoad.current = true;
                    void load();
                  }}
                >
                  Reload report
                </Button>
              )}
              <Button disabled={busy || loading || stale || !preview} onClick={() => void send()}>
                Send report
              </Button>
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}
