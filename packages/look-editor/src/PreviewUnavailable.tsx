import type { Dispatch, SetStateAction } from "react";
import type { LookEditorHost } from "./LookEditor";

/** In place of the frames while the start is read, or when the read failed: the draft is kept. */
export function PreviewUnavailable({
  loadError,
  keptDraft,
  setKeptDraft,
  setLoadAttempt,
  host,
  openingLook,
  applyBusy,
  saving,
  switchBusy,
  setOpeningLook,
  setLoadError,
}: {
  loadError: string | undefined;
  keptDraft: boolean;
  setKeptDraft: (kept: boolean) => void;
  setLoadAttempt: Dispatch<SetStateAction<number>>;
  host: LookEditorHost;
  openingLook: boolean;
  applyBusy: boolean;
  saving: boolean;
  switchBusy: boolean;
  setOpeningLook: (opening: boolean) => void;
  setLoadError: (error: string | undefined) => void;
}) {
  return (
    <section className="preview-unavailable" aria-label="Look preview">
      <h2>{loadError ? "Preview unavailable" : "Opening the saved look…"}</h2>
      {loadError ? (
        <>
          <p role="alert">{loadError}</p>
          <p role="status">
            {keptDraft
              ? "This draft is kept. You can edit or download it. Reopening the current project leaves this draft."
              : "Your draft is kept here. Retry the connection, or reopen the current project."}
          </p>
          <button type="button" onClick={() => setKeptDraft(true)}>
            Keep this draft
          </button>{" "}
          <button type="button" onClick={() => setLoadAttempt((n) => n + 1)}>
            Retry opening project
          </button>{" "}
          {host.onReopenProject && (
            <button
              type="button"
              disabled={openingLook || applyBusy || saving || switchBusy}
              onClick={async () => {
                try {
                  const reopened = host.onReopenProject?.();
                  setOpeningLook(true);
                  await reopened;
                } catch (error) {
                  setLoadError(error instanceof Error ? error.message : String(error));
                } finally {
                  setOpeningLook(false);
                }
              }}
            >
              Reopen current project
            </button>
          )}
        </>
      ) : (
        <p role="status">Connecting to the project's preview…</p>
      )}
    </section>
  );
}
