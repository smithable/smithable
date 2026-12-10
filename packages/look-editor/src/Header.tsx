import { BUILT_IN_THEMES, type Diagnostic, type ThemeIR } from "@smithable/core";
import type { Dispatch, RefObject, SetStateAction } from "react";
import type { Start } from "./LookEditor";
import { openProjectLook } from "./project-look";
import { type DraftHistory, draftHistory, redoDraft, undoDraft } from "./theme-draft";

/** The lab's top: the app, the theme it starts from, the gallery, the name, Save, Apply, Undo. */
export function Header({
  STUDIO,
  PUBLIC,
  start,
  loadError,
  openingLook,
  applyBusy,
  saving,
  switchBusy,
  making,
  switchTo,
  startFrom,
  startingTheme,
  showGallery,
  gallery,
  setGallery,
  setBeside,
  name,
  set,
  signedIn,
  setPage,
  touring,
  toured,
  setReplay,
  theme,
  errors,
  save,
  download,
  targetPage,
  dirty,
  setHistory,
  setTargetPage,
  onTargetChange,
  setSaved,
  applyMode,
  apply,
  needsCopy,
  owned,
  copy,
  shared,
  history,
  setPendingModes,
  saved,
  setGuiding,
}: {
  STUDIO: boolean;
  PUBLIC: boolean;
  start: Start | undefined;
  loadError: string | undefined;
  openingLook: boolean;
  applyBusy: boolean;
  saving: boolean;
  switchBusy: boolean;
  making: string | undefined;
  switchTo: (name: string) => Promise<void>;
  startFrom: (value: string) => void;
  startingTheme: string;
  showGallery: boolean;
  gallery: boolean;
  setGallery: Dispatch<SetStateAction<boolean>>;
  setBeside: (beside: boolean) => void;
  name: string;
  set: (path: (string | number)[], value: unknown) => void;
  signedIn: boolean;
  setPage: (page: string | undefined) => void;
  touring: RefObject<boolean>;
  toured: RefObject<Set<string>>;
  setReplay: Dispatch<SetStateAction<number>>;
  theme: ThemeIR | undefined;
  errors: Diagnostic[];
  save: () => Promise<void>;
  download: () => void;
  targetPage: string | null;
  dirty: boolean;
  setHistory: Dispatch<SetStateAction<DraftHistory>>;
  setTargetPage: (page: string | null) => void;
  onTargetChange: ((page: string | null) => void) | undefined;
  setSaved: (saved: string | undefined) => void;
  applyMode: "select" | "update" | "create";
  apply: () => Promise<void>;
  needsCopy: boolean;
  owned: { name: string; text: string } | undefined;
  copy: () => void;
  shared: string[];
  history: DraftHistory;
  setPendingModes: (modes: undefined) => void;
  saved: string | undefined;
  setGuiding: (guiding: boolean) => void;
}) {
  return (
    <header inert={(!start && !loadError) || openingLook || applyBusy || saving || switchBusy}>
      {/* Studio's dialog carries the title; the lab says its own. */}
      {!STUDIO && <strong>Theme lab</strong>}
      {PUBLIC && (
        <span>
          Static previews — {start?.staticIdentities?.[start.starter ?? ""] ?? "loading export"}
        </span>
      )}
      {!!start?.starters.length && (
        <label>
          App{" "}
          <select
            aria-label="App"
            value={start.starter}
            disabled={!!making && !making.startsWith("Not ")}
            onChange={(e) => void switchTo(e.target.value)}
          >
            {start.starters.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
      )}
      <label data-guide="start">
        Start from theme{" "}
        <select
          aria-label="Start from theme"
          onChange={(e) => startFrom(e.target.value)}
          value={startingTheme}
        >
          <optgroup label="Built in">
            {BUILT_IN_THEMES.map((t) => (
              <option key={t.name}>{t.name}</option>
            ))}
          </optgroup>
          {!!start?.look?.themeFiles.length && (
            <optgroup label="Preview app's themes">
              {start.look.themeFiles.map((t) => (
                <option key={t.name} value={`shown:${t.name}`}>
                  {t.name}
                </option>
              ))}
            </optgroup>
          )}
          {!!start?.themes.length && !start?.canApply && (
            <optgroup label="Save destination's themes">
              {start.themes.map((t) => (
                <option key={t.name} value={`own:${t.name}`}>
                  {t.name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>
      {showGallery && (
        <button
          type="button"
          aria-expanded={gallery}
          onClick={() => {
            setGallery((value) => !value);
            setBeside(false);
          }}
        >
          Look gallery
        </button>
      )}
      <label>
        Name{" "}
        <input aria-label="Name" value={name} onChange={(e) => set(["name"], e.target.value)} />
      </label>
      <button
        type="button"
        disabled={!signedIn || !start}
        onClick={() => {
          setPage(start?.frames[0]?.id ?? start?.frames[0]?.label);
          touring.current = true;
          toured.current.clear();
          setReplay((n) => n + 1);
        }}
      >
        Show the motion
      </button>
      <button
        type="button"
        data-guide="save"
        disabled={!theme || errors.length > 0 || (!PUBLIC && (!start || Boolean(loadError)))}
        onClick={save}
      >
        {PUBLIC ? "Download" : start?.project ? "Save as new theme" : "Save theme"}
      </button>
      {!PUBLIC && (
        <button type="button" onClick={download}>
          Download draft
        </button>
      )}
      {start?.canApply && (
        <>
          <label>
            Apply theme to{" "}
            <select
              aria-label="Apply theme to"
              value={targetPage ?? ""}
              onChange={(e) => {
                const scope = e.target.value || null;
                if (
                  !start.look ||
                  (dirty && !window.confirm("Discard this draft and change its target?"))
                )
                  return;
                const source = openProjectLook(start.look, scope).text;
                setHistory(draftHistory(source));
                setTargetPage(scope);
                onTargetChange?.(scope);
                setSaved(undefined);
                if (scope) {
                  const route = start.look.ir.pages.find((p) => p.id === scope)?.route;
                  const frame = start.frames.find((f) => f.path === route);
                  if (frame) setPage(frame.id ?? frame.label);
                }
              }}
            >
              <option value="">Entire app</option>
              {start.look?.ir.pages
                .filter((p) => p.pattern.kind === "landing")
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {start.frames.find((f) => f.page === p.id && f.kind === "page")?.label ?? p.id}
                  </option>
                ))}
            </select>
          </label>
          <button
            type="button"
            disabled={
              !dirty || !theme || errors.length > 0 || needsCopy || applyBusy || Boolean(loadError)
            }
            onClick={apply}
          >
            {applyBusy
              ? "Applying…"
              : applyMode === "update"
                ? "Update theme and apply"
                : "Apply look"}
          </button>
          {(needsCopy || !!owned) && (
            <button type="button" onClick={copy}>
              Make a project copy
            </button>
          )}
          {needsCopy && (
            <span>
              This built-in look stays as it is: give your version a new name, or make a copy for
              this app, before applying.
            </span>
          )}
          {!!shared.length && (
            <span>
              Updating {name} also changes: {shared.join(", ")}. Make a copy to keep those pages
              unchanged.
            </span>
          )}
        </>
      )}
      <button
        type="button"
        disabled={!history.past.length}
        onClick={() => {
          setHistory(undoDraft);
          setSaved(undefined);
          setPendingModes(undefined);
        }}
      >
        Undo draft
      </button>
      <button
        type="button"
        disabled={!history.future.length}
        onClick={() => {
          setHistory(redoDraft);
          setSaved(undefined);
          setPendingModes(undefined);
        }}
      >
        Redo draft
      </button>
      {saved && <span role="status">{saved}</span>}
      <button type="button" className="guide-open" onClick={() => setGuiding(true)}>
        Guide
      </button>
    </header>
  );
}
