// Studio's top bar: the wordmark, the address, and what acts on the app.

import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import type { PeopleState, Project } from "./api";
import smithCut from "./brand/smith/smith-cut.webp";
import wordmark from "./brand/wordmark.svg";
import wordmarkDark from "./brand/wordmark-dark.svg";
import type { AudioActivity } from "./builder/Ask";
import { MEDIA_LIBRARY } from "./builder/photo-library";
import type { useChanges } from "./changes";
import type { usePan } from "./pan";
import type { useReleaseReview } from "./ReleaseReview";
import { type Hint, StudioHint, type useStudioHint } from "./StudioHints";
import { callStartingNote } from "./speech/call-audio";
import { Button, cx } from "./ui";
import type { usePhoneSettings } from "./windows";

export function Toolbar({
  project,
  rowPan,
  busy,
  narrow,
  setAddressHost,
  undo,
  redo,
  selecting,
  shiftSelect,
  openPreviewWindow,
  stopSelecting,
  setSelecting,
  previewFrame,
  settingsAction,
  lookAction,
  helpAction,
  reviewLabel,
  reviewCount,
  closeRelease,
  release,
  setReleaseView,
  checkingPublish,
  checkPublish,
  hintAt,
  phone,
  setPhone,
  setPeopleOpen,
  people,
  setLabOpen,
  setFeedback,
  smithFace,
  questionWaiting,
  audioHidden,
  smithVisible,
  lookAlone,
  toggleSmith,
  speakingHidden,
  onCall,
  audio,
  listening,
  hint,
  foldedHint,
  changesView,
  setChangesView,
  pauseGuide,
  setOutbox,
  setMediaOpen,
}: {
  project: Project;
  rowPan: Pick<ReturnType<typeof usePan>, "handlers">;
  busy: boolean;
  narrow: boolean;
  setAddressHost: (host: HTMLDivElement | null) => void;
  undo: ReturnType<typeof useChanges>["undo"];
  redo: ReturnType<typeof useChanges>["redo"];
  selecting: boolean;
  shiftSelect: boolean;
  openPreviewWindow: () => void;
  stopSelecting: () => void;
  setSelecting: (on: boolean) => void;
  previewFrame: () => HTMLIFrameElement | null | undefined;
  settingsAction: ReactNode;
  lookAction: ReactNode;
  helpAction: ReactNode;
  reviewLabel: string;
  reviewCount: number | undefined;
  closeRelease: () => void;
  release: Pick<ReturnType<typeof useReleaseReview>, "reload">;
  setReleaseView: (view: "review") => void;
  checkingPublish: boolean;
  checkPublish: () => Promise<void>;
  hintAt: (at: Hint | readonly Hint[]) => ReactNode;
  phone: ReturnType<typeof usePhoneSettings>[0];
  setPhone: ReturnType<typeof usePhoneSettings>[1];
  setPeopleOpen: (open: boolean) => void;
  people: PeopleState | undefined;
  setLabOpen: (open: boolean) => void;
  setFeedback: (prefill: string) => void;
  smithFace: RefObject<HTMLButtonElement | null>;
  questionWaiting: boolean;
  audioHidden: boolean;
  smithVisible: boolean;
  lookAlone: boolean;
  toggleSmith: () => void;
  speakingHidden: boolean;
  onCall: boolean;
  audio: AudioActivity | undefined;
  listening: boolean;
  hint: Pick<ReturnType<typeof useStudioHint>, "active" | "dismiss">;
  /** "Need a hand? Ask Smith" beside the folded face (T3980), when it is due. */
  foldedHint: ReactNode;
  changesView: "history" | "details" | undefined;
  setChangesView: (view: "history" | undefined) => void;
  pauseGuide: () => void;
  setOutbox: (open: boolean) => void;
  setMediaOpen: (open: boolean) => void;
}) {
  useEffect(() => {
    const button = smithFace.current;
    if (!button || smithVisible) return;
    const still = () => button.removeAttribute("data-colours");
    const timer = setInterval(() => {
      if (!document.hidden && !matchMedia("(prefers-reduced-motion: reduce)").matches)
        button.setAttribute("data-colours", "");
    }, 60_000);
    button.addEventListener("animationend", still);
    button.addEventListener("animationcancel", still);
    return () => {
      clearInterval(timer);
      button.removeEventListener("animationend", still);
      button.removeEventListener("animationcancel", still);
      still();
    };
  }, [smithFace, smithVisible]);
  const undoArrow = <path d="M4 10a8 8 0 1 1 1 8M4 4v6h6" />;
  const undoHistory = (
    <>
      <ToolbarButton
        label="Undo"
        hint={!narrow ? hintAt("change-applied") : undefined}
        onClick={() => {
          hint.dismiss("change-applied");
          void undo();
        }}
        disabled={
          busy || Boolean(project.making) || !project.trace.some((t) => !t.undone && !t.isUndo)
        }
        text={narrow}
      >
        {undoArrow}
      </ToolbarButton>
      <ToolbarButton
        label="Changes"
        pressed={Boolean(changesView)}
        onClick={() => {
          pauseGuide();
          setChangesView(changesView ? undefined : "history");
        }}
        text={narrow}
      >
        <path d="M9 6h11M9 12h11M9 18h11M4 6h1M4 12h1M4 18h1" />
      </ToolbarButton>
      <ToolbarButton
        label="Redo"
        onClick={() => void redo()}
        disabled={busy || Boolean(project.making) || !project.canRedo}
        text={narrow}
      >
        <path d="M20 10a8 8 0 1 0-1 8M20 4v6h-6" />
      </ToolbarButton>
    </>
  );
  const outboxAction = (
    <ToolbarButton label="Outbox" onClick={() => setOutbox(true)} text={narrow}>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </ToolbarButton>
  );
  const mediaAction = (
    <ToolbarButton label={MEDIA_LIBRARY} text={narrow} onClick={() => setMediaOpen(true)}>
      <path d="M4 5h16v14H4zM4 15l4-4 4 4 3-3 5 5M15 9h.01" />
    </ToolbarButton>
  );
  return (
    <header
      data-studio-header
      className="relative shrink-0 border-b border-line bg-panel"
      // A swipe across the toolbar still moves between the phone's windows.
      style={narrow ? { touchAction: "pan-y" } : undefined}
      {...rowPan.handlers}
    >
      {!project.making && <span className="sr-only">Studio for {project.name}</span>}
      {busy && (
        <span role="status" className="sr-only">
          Working…
        </span>
      )}
      <div className="flex min-h-12 min-w-0 items-center gap-1 px-2 py-1.5 md:gap-2 md:px-4">
        <div
          className={cx(
            "shrink-0 border-r border-line pr-4",
            narrow && !project.making && "hidden",
          )}
        >
          {project.home ? (
            <a href={project.home}>
              <Wordmark />
            </a>
          ) : (
            <Wordmark />
          )}
        </div>
        <div ref={setAddressHost} className="min-w-0" />
        {project.making ? (
          <>
            <span className="text-sm text-quiet">Preparing the app…</span>
            <div className="ml-auto">
              <ToolbarButton label="Undo" onClick={() => void undo()} disabled>
                {undoArrow}
              </ToolbarButton>
            </div>
          </>
        ) : (
          <div className="ml-auto flex shrink-0 items-center gap-0.5 sm:gap-1">
            <ToolbarButton
              label="Select"
              pressed={selecting || shiftSelect}
              onClick={() => {
                openPreviewWindow();
                if (selecting) stopSelecting();
                else {
                  setSelecting(true);
                  requestAnimationFrame(() => previewFrame()?.focus());
                }
              }}
            >
              <path d="M11 20H4V4h16v7M12 11l8 4-4 1-1 4-3-9Z" />
            </ToolbarButton>
            {!narrow && (
              <>
                {undoHistory}
                {outboxAction}
                {settingsAction}
                {mediaAction}
                {lookAction}
              </>
            )}
            {/* Three groups (T1693): what acts on the app, then Review and Publish, then Help and More. */}
            <ToolbarDivider />
            <Button
              variant="ghost"
              data-review-launch
              aria-label={reviewLabel}
              title={reviewLabel}
              className="relative px-2"
              onClick={() => {
                closeRelease();
                void release.reload(true);
                setReleaseView("review");
              }}
            >
              <ToolbarGlyph>
                <path d="m3 7 2 2 3-4m-5 11 2 2 3-4m3-7h9m-9 9h9" />
              </ToolbarGlyph>
              {Boolean(reviewCount) && (
                <span
                  aria-hidden="true"
                  className="absolute -top-0.5 -right-0.5 rounded-full bg-accent px-1 text-[10px] text-panel"
                >
                  {reviewCount}
                </span>
              )}
            </Button>
            <Button
              variant="ghost"
              aria-label="Publish"
              title="Publish"
              className="px-2"
              disabled={checkingPublish}
              onClick={() => void checkPublish()}
            >
              <ToolbarGlyph>
                <path d="M7 17H6a4 4 0 1 1 1-8 6 6 0 0 1 11-.5 4 4 0 0 1 0 8.5h-1M12 21V12m-3 3 3-3 3 3" />
              </ToolbarGlyph>
            </Button>
            <ToolbarDivider />
            {!narrow && helpAction}
            <ToolbarMore
              hint={narrow ? hintAt(["selection", "change-applied", "look-kept"]) : undefined}
            >
              {narrow && (
                <>
                  {undoHistory}
                  {outboxAction}
                  {helpAction}
                  {settingsAction}
                  {mediaAction}
                </>
              )}
              {narrow && (
                <Button
                  variant="ghost"
                  className="justify-start"
                  aria-pressed={phone.changesUnderSmith}
                  onClick={() =>
                    setPhone({ ...phone, changesUnderSmith: !phone.changesUnderSmith })
                  }
                >
                  Changes under Smith
                </Button>
              )}
              {narrow && lookAction}

              <Button variant="ghost" className="justify-start" onClick={() => setPeopleOpen(true)}>
                Sample users{people?.running ? " (running)" : ""}
              </Button>
              {project.admin && (
                <Button variant="ghost" className="justify-start" onClick={() => setLabOpen(true)}>
                  Content lab
                </Button>
              )}
              <Button variant="ghost" className="justify-start" onClick={() => setFeedback("")}>
                Leave feedback
              </Button>
            </ToolbarMore>
            <div className="relative shrink-0">
              <button
                type="button"
                ref={smithFace}
                hidden={smithVisible}
                aria-label={questionWaiting ? "Smith, a question is waiting" : "Smith"}
                aria-describedby={audioHidden ? "smith-hidden-audio" : undefined}
                aria-pressed={smithVisible}
                disabled={lookAlone}
                title={smithVisible ? "Hide Smith" : "Show Smith"}
                onClick={toggleSmith}
                className={cx(
                  "smith-chip relative -my-1 size-10 shrink-0 items-center justify-center rounded-full border",
                  smithVisible ? "hidden" : "flex",
                  smithVisible
                    ? "border-accent bg-accent-soft"
                    : speakingHidden
                      ? "border-accent bg-accent-soft ring-2 ring-accent/40"
                      : "border-line hover:border-accent",
                )}
              >
                <img src={smithCut} alt="" className="smith-chip-face" />
                {questionWaiting && (
                  <span
                    data-question-waiting
                    aria-hidden="true"
                    className={cx(
                      "absolute right-0 top-0 grid size-4 place-items-center rounded-full bg-accent text-xs text-panel",
                      !onCall && "motion-safe:animate-[pulse_3s_infinite]",
                    )}
                  >
                    ?
                  </span>
                )}
              </button>
              {/* Under the header menus' layer (65): an open one covers the call, never the other way. */}
              <div className="absolute top-full right-0 z-[64] mt-2 w-max max-w-[80vw] space-y-1">
                {audioHidden && audio && (
                  <div className="flex items-center gap-2 rounded-md border border-line bg-panel px-3 py-2 text-sm shadow-lg">
                    <span id="smith-hidden-audio" role="status">
                      {speakingHidden
                        ? "Smith is speaking"
                        : audio.call === "starting"
                          ? callStartingNote
                          : listening
                            ? "Listening"
                            : "Call paused"}
                    </span>
                    {(onCall || listening) && (
                      <button
                        type="button"
                        className="shrink-0 rounded px-1 py-0.5 font-medium text-accent hover:bg-subtle"
                        onClick={() => {
                          if (onCall) audio.endCall();
                          else audio.stopListening();
                          hint.dismiss("smith-hidden");
                          smithFace.current?.focus();
                        }}
                      >
                        {audio.call === "starting"
                          ? "Cancel call start"
                          : onCall
                            ? "End call"
                            : "Stop listening"}
                      </button>
                    )}
                  </div>
                )}
                {/* Waits while a menu or a dialog is open (styles.css); the call above does not. */}
                <div data-smith-hint className="space-y-1">
                  {!audioHidden && hint.active !== "smith-hidden" && foldedHint}
                  <StudioHint
                    at="smith-hidden"
                    active={hint.active}
                    dismiss={hint.dismiss}
                    returnFocus={() => smithFace.current?.focus()}
                  />
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </header>
  );
}

function ToolbarGlyph({ children }: { children: ReactNode }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-4 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

export function ToolbarButton({
  label,
  onClick,
  children,
  text,
  disabled,
  pressed,
  hint,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  text?: boolean;
  disabled?: boolean;
  pressed?: boolean;
  hint?: ReactNode;
}) {
  const button = (
    <Button
      data-studio-hint-target={hint ? "" : undefined}
      variant={pressed ? "primary" : "ghost"}
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      className={text ? "justify-start" : "px-2"}
      disabled={disabled}
      onClick={onClick}
    >
      <ToolbarGlyph>{children}</ToolbarGlyph>
      {text && label}
    </Button>
  );
  return hint ? (
    <div className="relative" data-studio-hint-anchor>
      {button}
      <div className="absolute top-full right-0 z-[65] mt-2">{hint}</div>
    </div>
  ) : (
    button
  );
}

/** A thin line between the top bar's groups (T1693). */
function ToolbarDivider() {
  return (
    <span aria-hidden="true" data-toolbar-divider className="mx-1 h-5 w-px shrink-0 bg-line" />
  );
}

function ToolbarMore({ children, hint }: { children: ReactNode; hint?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLFieldSetElement>(null);
  const panelId = "studio-toolbar-more";
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeWithEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
      trigger.current?.focus();
    };
    const picked = (event: MouseEvent) => {
      if (!(event.target as Element).closest("button, a")) return;
      trigger.current?.focus();
      setOpen(false);
    };
    const group = panel.current;
    group?.addEventListener("click", picked);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", closeWithEscape);
    return () => {
      group?.removeEventListener("click", picked);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", closeWithEscape);
    };
  }, [open]);
  return (
    <div ref={root} className="relative" data-studio-hint-anchor>
      <button
        ref={trigger}
        type="button"
        data-studio-hint-target
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(!open)}
        aria-label="More"
        title="More"
        className="flex size-8 items-center justify-center rounded-md hover:bg-subtle"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4" fill="currentColor">
          <circle cx="5" cy="12" r="1.75" />
          <circle cx="12" cy="12" r="1.75" />
          <circle cx="19" cy="12" r="1.75" />
        </svg>
      </button>
      <div className="absolute top-full right-0 z-[65] mt-2" hidden={open}>
        {hint}
      </div>
      <fieldset
        ref={panel}
        id={panelId}
        aria-label="More Studio controls"
        hidden={!open}
        className="absolute top-full right-0 z-[65] mt-2 w-max max-w-[85vw] rounded-md border border-line bg-panel p-1 shadow-lg [&>button]:flex [&>button]:w-full"
      >
        {children}
      </fieldset>
    </div>
  );
}

/** The wordmark (docs/site/brand), 20 px tall; its light lettering on a dark page. */
function Wordmark() {
  return (
    <picture className="shrink-0">
      <source srcSet={wordmarkDark} media="(prefers-color-scheme: dark)" />
      <img src={wordmark} alt="Smithable" className="h-5 w-auto" />
    </picture>
  );
}
