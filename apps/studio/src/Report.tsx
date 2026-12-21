// "Report this": the report of a failure, shown in full before it is sent (cli/src/report.ts).
// Sent to the service when hosted; self-hosted, a prefilled GitHub issue opens. Each report is
// sent by hand (legal-1.0 section 3); "Never ask" is remembered for the person.
import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { Button, DialogHeader } from "./ui";

export function ReportDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [preview, setPreview] = useState("");
  const [loadStatus, setLoadStatus] = useState("Loading the report…");
  const [loadError, setLoadError] = useState<string>();
  const [done, setDone] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  useEffect(() => {
    dialog.current?.showModal();
    api
      .report()
      .then((r) => {
        setPreview(r.text ?? "");
        setLoadStatus(r.text ? "" : "Nothing has failed, so there is nothing to report.");
      })
      .catch((e: Error) => {
        setLoadStatus("");
        setLoadError(e.message);
      });
  }, []);
  const close = () => {
    if (!sending.current) dialog.current?.close();
  };
  const send = async (choice?: "never") => {
    if (sending.current || (!choice && !preview)) return;
    sending.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const result = await api.sendReport(
        choice === "never" ? { send: false, choice } : { send: true, shown: preview },
      );
      if (!result.ok) {
        setError(result.message ?? "The report could not be sent.");
      } else if (choice === "never") {
        dialog.current?.close();
      } else if (result.url) {
        window.open(result.url, "_blank", "noopener");
        setDone("The issue opened on GitHub; attach the app's description there if you can.");
      } else {
        setDone(result.message ?? "Sent. Thank you.");
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : "The report could not be sent.");
    } finally {
      sending.current = false;
      setBusy(false);
    }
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
          <pre className="max-h-[50vh] overflow-auto rounded border border-line bg-surface p-2 text-xs whitespace-pre-wrap">
            {preview}
          </pre>
        )}
        {loadStatus && <p role="status">{loadStatus}</p>}
        {loadError && <p role="alert">{loadError}</p>}
        {busy && <p role="status">Finishing the report request…</p>}
        {error && <p role="alert">{error}</p>}
        {done ? (
          <p role="status" className="text-sm">
            {done}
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
              <Button disabled={busy || !preview} onClick={() => void send()}>
                Send report
              </Button>
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}
