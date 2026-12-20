import { humanize, stageThemeSelection } from "@smithable/core";
import { LookEditor, type LookEditorHost } from "@smithable/look-editor";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type Project, type Result, StudioRequestError } from "./api";
import type { Spec } from "./engine";
import {
  draftSettings,
  draftSteps,
  draftWords,
  type LookDraft,
  type LookSession,
  labKey,
  spendsLookDraft,
} from "./first-look";
import { lookPage, type PreviewAt, previewSettled, waitForPreview } from "./look-page";
import { keptPage } from "./shared";
import "@smithable/look-editor/styles.css";

export default function LookEditorDialog({
  project: initialProject,
  liveProject,
  spec,
  liveBusy,
  onRefresh,
  initialTarget,
  path: openedAt,
  preview,
  fromLook,
  onBack,
  onClose,
}: {
  project: Project;
  liveProject: Project;
  spec: Spec;
  liveBusy: boolean;
  /** Takes the project as it is now, after Look's settings are saved here. */
  onRefresh: () => Promise<void>;
  initialTarget?: string | null;
  path: string;
  /** Where the preview is: the editor's own frames load once it is up and signed in. */
  preview: PreviewAt;
  /**
   * Opened by Look's Customize (T1195): a draft of the theme tried on there, when one was, and
   * Look's changes still undoable, so Cancel here undoes them and the lab's own Apply together.
   */
  fromLook: {
    theme?: string;
    settings?: LookDraft;
    /** The landing page Look was on, when it was not the whole app: the settings are its own. */
    page?: string;
    session: LookSession;
  };
  /** Back to Look with its draft: it asks Look to drop the draft the lab itself kept (`applied`). */
  onBack?: (result: { applied: boolean }) => void;
  onClose: (result?: { error?: string; undone?: boolean }) => void;
}) {
  const [project, setProject] = useState(initialProject);
  const [instance, setInstance] = useState(0);
  // The page the preview ends up on, taken once: as this opened it may still have been starting,
  // and it may have moved on while the latest project was loaded.
  const [settledAt, setSettledAt] = useState(
    previewSettled(preview) ? lookPage(preview.path ?? openedAt) : undefined,
  );
  const waiting = useRef<ReturnType<typeof waitForPreview>>(undefined);
  useEffect(() => {
    if (settledAt !== undefined) return;
    // A preview that does not come up in time is not waited for: the editor says what is wrong.
    const wait = waitForPreview(() => setSettledAt(lookPage(keptPage())));
    waiting.current = wait;
    return wait.stop;
  }, [settledAt]);
  useEffect(() => waiting.current?.heard(preview), [preview]);
  const path = settledAt ?? lookPage(openedAt);
  const draftPath = (page: string | null) =>
    page ? spec.ir?.pages.find((p) => p.id === page)?.route : undefined;
  const [draft, setDraft] = useState<
    { theme?: string; target: string | null; path?: string } | undefined
  >(() => ({
    ...(fromLook.theme ? { theme: fromLook.theme } : {}),
    target: initialTarget ?? null,
    path: draftPath(initialTarget ?? null),
  }));
  const draftTarget = useRef<string | null>(initialTarget ?? null);
  // Whether the lab itself kept something (its Apply, or Save them): Look's draft is then spent.
  const kept = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const dirty = useRef(false);
  const busy = useRef(false);
  const [isBusy, setBusy] = useState(false);
  const liveBusyRef = useRef(liveBusy);
  liveBusyRef.current = liveBusy;
  useEffect(() => {
    const previous = document.activeElement;
    dialog.current?.showModal();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  const close = () => {
    if (busy.current || liveBusy) return;
    if (
      (dirty.current || unsaved) &&
      !window.confirm("Discard these unsaved look edits and close?")
    )
      return;
    dialog.current?.close();
    onClose();
  };
  // Back to Look: its draft stays as it was, and so do its changes; only an edit made in this editor is let go.
  const back = () => {
    if (busy.current || liveBusy) return;
    if (dirty.current && !window.confirm("Discard these unsaved look edits and go back to Look?"))
      return;
    dialog.current?.close();
    onBack?.({ applied: kept.current });
  };
  const cancel = async () => {
    // Cancel says what it does: the draft and Look's changes go, without asking again.
    if (busy.current || liveBusy) return;
    busy.current = true;
    setBusy(true);
    let error: string | undefined;
    try {
      await fromLook.session.finish(false, undefined, liveProject.revision);
    } catch (reason) {
      error = `Cancel could not restore the opening look: ${(reason as Error).message} Review the changes in Changes.`;
    }
    dialog.current?.close();
    onClose({ ...(error ? { error } : {}), undone: true });
  };
  // The font, density and color tried on in Look are not written: they wait here, shown, until
  // Save keeps them as one change (one Undo step) beside Look's, or Cancel and Close let them go.
  const [unsaved, setUnsaved] = useState<LookDraft | undefined>(fromLook?.settings);
  const unsavedNow = useRef(unsaved);
  unsavedNow.current = unsaved;
  const [saveError, setSaveError] = useState<string>();
  const savingSettings = useRef(false);
  const saveSettings = async () => {
    if (!unsaved || savingSettings.current || busy.current) return;
    const steps = draftSteps(unsaved, fromLook.page);
    const [only] = steps;
    if (!only) return;
    savingSettings.current = true;
    busy.current = true;
    setBusy(true);
    setSaveError(undefined);
    try {
      await fromLook.session.set(
        labKey("look-settings"),
        "saved",
        (revision) =>
          steps.length === 1
            ? api.lookChange(only.op, only.args, revision, project.lookProject ?? "")
            : api.lookChange(
                "batch",
                { operations: steps, label: "Apply the look" },
                revision,
                project.lookProject ?? "",
                undefined,
                true,
              ),
        fromLook.page,
      );
      setUnsaved(undefined);
      kept.current = true;
      await onRefresh();
    } catch (reason) {
      setSaveError((reason as Error).message);
    } finally {
      savingSettings.current = false;
      busy.current = false;
      setBusy(false);
    }
  };
  const host = useMemo<LookEditorHost>(
    () => ({
      kind: "studio",
      onDirtyChange(value) {
        dirty.current = value;
      },
      onBusyChange(value) {
        busy.current = value;
        setBusy(value);
      },
      async onReopenProject() {
        if (busy.current || liveBusyRef.current) return false;
        if (
          dirty.current &&
          !window.confirm("Discard these unsaved look edits and reopen the current project?")
        )
          return false;
        busy.current = true;
        setBusy(true);
        try {
          const current = await api.project();
          let scope = draftTarget.current;
          let previewPath = draft?.path ?? path;
          if (scope) {
            const context = await api.look(previewPath).catch((error) => {
              if (!(error instanceof StudioRequestError)) throw error;
              throw new Error("The current project could not be opened. Retry its connection.");
            });
            if (context.lookProject !== current.lookProject)
              throw new Error("The project changed again. Retry opening it.");
            const landing = context.look?.ir.pages.find(
              (page) => page.id === scope && page.pattern.kind === "landing",
            );
            if (!landing) {
              if (
                !window.confirm(
                  "This draft's landing page no longer exists. Open a new draft for the whole app instead?",
                )
              )
                return false;
              scope = null;
              previewPath = "/";
            } else previewPath = landing.route;
          }
          setProject(current);
          setDraft((value) => value && { target: scope, path: previewPath });
          draftTarget.current = scope;
          dirty.current = false;
          setInstance((value) => value + 1);
          return true;
        } finally {
          busy.current = false;
          setBusy(false);
        }
      },
      async request(route, init) {
        const context = async () => {
          const response = await fetch(
            `/api/look?path=${encodeURIComponent(draft?.path ?? path)}`,
            {
              signal: init?.signal,
            },
          );
          if (!response.ok) return response;
          const value = await response.json();
          // The font, density and color tried on in Look are in the preview, as written ones would be.
          const tried = unsavedNow.current;
          if (tried && value.look) {
            const { settings, resets } = draftSettings(tried);
            const page = fromLook.page;
            value.look = {
              ...value.look,
              uxText: stageThemeSelection(value.look, {
                ...(page ? { page } : {}),
                ...settings,
                resets: resets.map((reset) => ({ ...reset, ...(page ? { page } : {}) })),
              }).uxText,
            };
          }
          // The context's projectId is the preview's identity, for the frames; lookProject is
          // the project's, which must still be the one this dialog opened.
          return value.lookProject === project.lookProject
            ? Response.json(value)
            : Response.json(
                { error: "The project changed. Keep this draft or reopen the current project." },
                { status: 409 },
              );
        };
        if (route === "/api/start") return context();
        if (route === "/api/look-ticket")
          // With the project this dialog opened: a dialog left open from a replaced project
          // gets no ticket for the new one's frames.
          return fetch(route, {
            ...init,
            headers: { ...Object.fromEntries(new Headers(init?.headers)), "x-smithable": "1" },
            body: JSON.stringify({
              ...(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>),
              lookProject: project.lookProject,
            }),
          });
        if (route === "/api/apply" || route === "/api/save") {
          // The editor's precondition and request id travel beside the operation's arguments.
          const { expectedRevision, requestId, ...sent } = JSON.parse(
            String(init?.body ?? "{}"),
          ) as Record<string, unknown>;
          // The settings tried in Look are kept by the lab's own Apply: one change, one Undo.
          // Only in the scope Look was in: another page, or the whole app, is not what was tried.
          const tried =
            route === "/api/apply" && (sent.page ?? undefined) === fromLook.page
              ? unsavedNow.current
              : undefined;
          const args: Record<string, unknown> = tried
            ? (() => {
                const { settings, resets } = draftSettings(tried);
                return {
                  ...sent,
                  ...(Object.keys(settings).length ? { settings } : {}),
                  resets: [
                    ...((sent.resets as unknown[] | undefined) ?? []),
                    ...resets.map((reset) => ({
                      ...reset,
                      ...(fromLook.page ? { page: fromLook.page } : {}),
                    })),
                  ],
                };
              })()
            : sent;
          // From Look, the precondition is the revision Look's session left, so Cancel can undo it.
          const applyNow = (revision?: string) =>
            api.applyLook("applyTheme", args, project.lookProject ?? "", {
              ...(revision
                ? { expectedRevision: revision }
                : typeof expectedRevision === "string"
                  ? { expectedRevision }
                  : {}),
              ...(typeof requestId === "string" ? { requestId } : {}),
            });
          const result =
            route === "/api/apply"
              ? await asLookChange(
                  fromLook.session,
                  labKey("lab"),
                  applyNow,
                  typeof sent.page === "string" ? sent.page : undefined,
                )
              : await api.applyLook("addTheme", args, project.lookProject ?? "");
          if (!result.ok)
            return Response.json(
              { ok: false, output: result.output, error: result.output },
              { status: 409 },
            );
          // Only an Apply in the scope Look was in keeps what Look had tried on.
          if (route === "/api/apply" && spendsLookDraft(sent.page, fromLook.page))
            kept.current = true;
          if (tried) {
            unsavedNow.current = undefined;
            setUnsaved(undefined);
          }
          const fresh = await context();
          const value = await fresh.json();
          const generation =
            route === "/api/apply"
              ? // A refusal (the preview has no generation to give) leaves the Apply standing.
                await api.lookGeneration().catch((error) => {
                  if (error instanceof StudioRequestError) return undefined;
                  throw error;
                })
              : undefined;
          return route === "/api/apply"
            ? Response.json({ ...result, look: value.look, generation: generation?.generation })
            : Response.json({ saved: `themes/${String(args.name)}.yml` });
        }
        return Response.json(
          { error: "This editor uses the current Studio project." },
          { status: 404 },
        );
      },
    }),
    [path, draft?.path, project.lookProject, fromLook],
  );
  return (
    <dialog
      ref={dialog}
      className="look-editor-dialog"
      aria-label="Look"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-line bg-panel p-2">
        <span className="min-w-40 flex-1 text-sm font-medium wrap-break-word">
          Look · {project.name} · Customize
        </span>
        <span className="flex flex-wrap items-center gap-2">
          {onBack && (
            <button
              type="button"
              disabled={isBusy || liveBusy}
              onClick={back}
              className="rounded px-3 py-1 text-sm disabled:opacity-50"
            >
              Back to Look
            </button>
          )}
          <button
            type="button"
            disabled={isBusy || liveBusy}
            onClick={() => void cancel()}
            className="rounded px-3 py-1 text-sm disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isBusy || liveBusy}
            onClick={close}
            className="rounded border border-line px-3 py-1 text-sm disabled:opacity-50"
          >
            Close look editor
          </button>
        </span>
      </div>
      {unsaved && (
        <div
          role="status"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line bg-subtle px-3 py-2 text-sm"
        >
          <span>
            Not saved yet: {draftWords(unsaved, humanize)} tried in Look.{" "}
            {fromLook?.theme
              ? "Apply keeps them with the theme."
              : "Save keeps them; Cancel lets them go."}
          </span>
          {!fromLook?.theme && (
            <button
              type="button"
              disabled={isBusy || liveBusy}
              onClick={() => void saveSettings()}
              className="rounded border border-line px-3 py-1 text-sm disabled:opacity-50"
            >
              Save them
            </button>
          )}
        </div>
      )}
      {saveError && (
        <p role="alert" className="shrink-0 border-b border-line px-3 py-2 text-sm text-danger">
          {saveError}
        </p>
      )}
      <div className="min-h-0 flex-1">
        {draft && settledAt === undefined && (
          <p role="status" className="p-3 text-sm text-quiet">
            Waiting for the preview to start…
          </p>
        )}
        {draft && settledAt !== undefined && (
          <LookEditor
            key={instance}
            host={host}
            initialTheme={draft.theme}
            initialTarget={draft.target}
            showGallery={false}
            onTargetChange={(page) => {
              draftTarget.current = page;
            }}
          />
        )}
      </div>
    </dialog>
  );
}

/** The lab's Apply as one of Look's changes, so Cancel undoes it with them (T1195). */
async function asLookChange(
  session: LookSession,
  key: string,
  apply: (revision: string) => Promise<Result>,
  page?: string,
): Promise<Result> {
  let result: Result | undefined;
  try {
    await session.set(
      key,
      "applied",
      async (revision) => {
        result = await apply(revision);
        return result;
      },
      page,
    );
  } catch (reason) {
    if (!result) return { ok: false, output: (reason as Error).message };
    // Applied, but Look's session could not record it: say so rather than report a clean Apply.
    if (result.ok)
      return {
        ...result,
        output: `${result.output} Cancel can no longer undo Look's changes: review them in Changes.`,
      };
  }
  return result ?? { ok: false, output: "Look is closing: open the look editor again." };
}
