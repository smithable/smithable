import { humanize, stageThemeSelection } from "@smithable/core";
import { LookEditor, type LookEditorHost } from "@smithable/look-editor";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type Project, type Result, StudioRequestError } from "./api";
import type { Run } from "./builder/ChangeForms";
import { ThemeSettings } from "./builder/Look";
import { PendingEdits, usePendingEdits } from "./builder/pending-edit";
import { UxSource } from "./builder/UxSource";
import type { Spec } from "./engine";
import {
  draftSettings,
  draftSteps,
  draftWords,
  type LookDraft,
  type LookSession,
} from "./first-look";
import { lookPage, type PreviewAt, previewSettled, waitForPreview } from "./look-page";
import { keptPage } from "./shared";
import { Tabs } from "./ui";
import "@smithable/look-editor/styles.css";

export default function LookEditorDialog({
  project: initialProject,
  liveProject,
  spec,
  run,
  liveBusy,
  onRefresh,
  initialTarget,
  path: openedAt,
  preview,
  fromLook,
  onClose,
}: {
  project: Project;
  liveProject: Project;
  spec: Spec;
  run: Run;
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
  fromLook?: { theme?: string; settings?: LookDraft; session: LookSession };
  onClose: (result?: { error?: string; undone?: boolean }) => void;
}) {
  const [project, setProject] = useState(initialProject);
  const [instance, setInstance] = useState(0);
  const [settingsInstance, setSettingsInstance] = useState(0);
  const [tab, setTab] = useState<"settings" | "customize">(
    fromLook?.theme ? "customize" : "settings",
  );
  const [target, setTarget] = useState<string | null>(initialTarget ?? null);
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
  >(() =>
    fromLook?.theme
      ? {
          theme: fromLook.theme,
          target: initialTarget ?? null,
          path: draftPath(initialTarget ?? null),
        }
      : undefined,
  );
  const draftTarget = useRef<string | null>(fromLook?.theme ? (initialTarget ?? null) : null);
  const labApplies = useRef(0);
  const edits = usePendingEdits();
  const dialog = useRef<HTMLDialogElement>(null);
  const dirty = useRef(false);
  const busy = useRef(false);
  const [isBusy, setBusy] = useState(false);
  const liveBusyRef = useRef(liveBusy);
  liveBusyRef.current = liveBusy;
  const livePending = useRef(0);
  const [liveRunning, setLiveRunning] = useState(false);
  const runLive: Run = async (...args) => {
    livePending.current++;
    setLiveRunning(true);
    try {
      return await run(...args);
    } finally {
      livePending.current--;
      setLiveRunning(livePending.current > 0);
    }
  };
  useEffect(() => {
    const previous = document.activeElement;
    dialog.current?.showModal();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  const close = () => {
    if (busy.current || liveBusy || livePending.current) return;
    if (
      (dirty.current || edits.pending() || unsaved) &&
      !window.confirm("Discard these unsaved look edits and close?")
    )
      return;
    dialog.current?.close();
    onClose();
  };
  const cancel = async () => {
    // Cancel says what it does: the draft and Look's changes go, without asking again.
    if (!fromLook || busy.current || liveBusy || livePending.current) return;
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
    if (!fromLook || !unsaved || savingSettings.current || busy.current) return;
    const steps = draftSteps(unsaved);
    const [only] = steps;
    if (!only) return;
    savingSettings.current = true;
    busy.current = true;
    setBusy(true);
    setSaveError(undefined);
    try {
      await fromLook.session.set(`look-settings-${++labApplies.current}`, "saved", (revision) =>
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
      );
      setUnsaved(undefined);
      await onRefresh();
      setSettingsInstance((value) => value + 1);
    } catch (reason) {
      setSaveError((reason as Error).message);
    } finally {
      savingSettings.current = false;
      busy.current = false;
      setBusy(false);
    }
  };
  const startDraft = (theme?: string) => {
    if (busy.current || liveBusy || livePending.current) return;
    if (
      draft &&
      dirty.current &&
      !window.confirm("Discard this unsaved look draft and start another?")
    )
      return;
    setProject(liveProject);
    draftTarget.current = target;
    setDraft({
      ...(theme ? { theme } : {}),
      target,
      path: draftPath(target),
    });
    setInstance((value) => value + 1);
    setTab("customize");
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
        if (busy.current || liveBusyRef.current || livePending.current) return false;
        if (
          (dirty.current || edits.pending()) &&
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
          setSettingsInstance((value) => value + 1);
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
            value.look = {
              ...value.look,
              uxText: stageThemeSelection(value.look, { ...settings, resets }).uxText,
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
          const tried = route === "/api/apply" ? unsavedNow.current : undefined;
          const args: Record<string, unknown> = tried
            ? (() => {
                const { settings, resets } = draftSettings(tried);
                return {
                  ...sent,
                  ...(Object.keys(settings).length ? { settings } : {}),
                  resets: [...((sent.resets as unknown[] | undefined) ?? []), ...resets],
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
              ? fromLook
                ? await asLookChange(fromLook.session, `lab-${++labApplies.current}`, applyNow)
                : await applyNow(undefined)
              : await api.applyLook("addTheme", args, project.lookProject ?? "");
          if (!result.ok)
            return Response.json(
              { ok: false, output: result.output, error: result.output },
              { status: 409 },
            );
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
    [path, draft?.path, project.lookProject, edits.pending, fromLook],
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
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line bg-panel p-2">
        <span className="min-w-0 text-sm font-medium wrap-break-word">
          Look · {tab === "settings" ? liveProject.name : project.name}
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {fromLook && (
            <button
              type="button"
              disabled={isBusy || liveBusy || liveRunning}
              onClick={() => void cancel()}
              className="rounded px-3 py-1 text-sm disabled:opacity-50"
            >
              Cancel
            </button>
          )}
          <button
            type="button"
            disabled={isBusy || liveBusy || liveRunning}
            onClick={close}
            className="rounded border border-line px-3 py-1 text-sm disabled:opacity-50"
          >
            Close look editor
          </button>
        </span>
      </div>
      <fieldset
        disabled={isBusy || liveBusy || liveRunning}
        className="shrink-0 border-b border-line px-3 py-2"
      >
        <Tabs
          tabs={[
            ["settings", "Theme and settings"],
            ["customize", "Customize"],
          ]}
          value={tab}
          onChange={(next) => {
            if (isBusy || liveBusy || livePending.current) return;
            if (next === "customize" && !draft) startDraft();
            else setTab(next);
          }}
        />
      </fieldset>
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
              disabled={isBusy || liveBusy || liveRunning}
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
      <PendingEdits.Provider value={edits.report}>
        <div hidden={tab !== "settings"} className="min-h-0 flex-1 overflow-auto">
          <fieldset disabled={isBusy || liveBusy || liveRunning}>
            <UxSource text={liveProject.files.ux} ux={spec.ux}>
              <ThemeSettings
                key={settingsInstance}
                spec={spec}
                run={runLive}
                themes={liveProject.themes}
                ownThemes={liveProject.ownThemes}
                target={target}
                onTarget={setTarget}
                onCustomize={startDraft}
              />
            </UxSource>
          </fieldset>
        </div>
        <div hidden={tab !== "customize"} className="min-h-0 flex-1">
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
      </PendingEdits.Provider>
    </dialog>
  );
}

/** The lab's Apply as one of Look's changes, so Cancel undoes it with them (T1195). */
async function asLookChange(
  session: LookSession,
  key: string,
  apply: (revision: string) => Promise<Result>,
): Promise<Result> {
  let result: Result | undefined;
  try {
    await session.set(key, "applied", async (revision) => {
      result = await apply(revision);
      return result;
    });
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
