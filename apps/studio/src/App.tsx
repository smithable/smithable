import { humanize, mediaPlaces } from "@smithable/core";
import { brief, describeChange, present, summarize, walk } from "@smithable/index";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  type Assumption,
  api,
  EXPECT_RELOAD,
  type Making as MakingState,
  type PeopleState,
  type Project,
  type StyleProposal,
  waking,
} from "./api";
import { Code, Guide, LookEditorDialog } from "./app-lazy";
import { askedId, readAsked } from "./asked";
import { keepNewerBeta } from "./beta-read";
import { Ask, asksIn, type SpeechInput, usePresentation, type WalkLine } from "./builder/Ask";
import { type AskDraft, askDraftKey, keepAskDraft, readAskDraft } from "./builder/ask-draft";
import { ContentLab } from "./builder/ContentLab";
import type { DraftClose } from "./builder/draft-close";
import { NoCode, OPEN_PART, type OpenPart } from "./builder/NoCode";
import { mailTemplates, OutgoingTemplate } from "./builder/OutgoingTemplate";
import { PhotoLibrary } from "./builder/PhotoLibrary";
import { ProjectRead } from "./builder/pending-edit";
import { pageForPreviewPath, whereShows } from "./builder/preview-follow";
import { SelectedButton, selectedButton } from "./builder/SelectedButton";
import {
  SelectedNavigation,
  selectedNavigation,
  selectedNavigationKey,
} from "./builder/SelectedNavigation";
import {
  beside,
  SECTION_FORM_WIDTH,
  SelectedSection,
  selectedSection,
} from "./builder/SelectedSection";
import { StyleBar, styleApplied } from "./builder/StyleBar";
import { SummaryTab } from "./builder/SummaryTab";
import { ASK_SMITH } from "./builder/Wizard";
import { CutOffQuestion } from "./CutOffQuestion";
import { anyway, type Pending, useChanges } from "./changes";
import { closerStore } from "./closer";
import { type CodeJump, CodeModeContext, SHOW_CODE } from "./code-jump";
import { readSpec, type Spec, useSpec } from "./engine";
import { FeedbackDialog } from "./Feedback";
import { FirstLook } from "./FirstLook";
import {
  FirstLookReload,
  keepLook,
  type LookChange,
  type LookDraft,
  LookSession,
  lookSeed,
} from "./first-look";
import {
  checkFollowed,
  keepFollowed,
  keptFollowed,
  onFollowedElsewhere,
  refreshPeople,
} from "./followed";
import type { GuideLine, ShownChange } from "./GuideTour";
import { guideOff, TOURS } from "./guide";
import { grouped, line } from "./history";
import { InkWashNotice } from "./InkWashNotice";
import { keepWaiting } from "./keep-waiting";
import { LookPanel } from "./LookPanel";
import { logStore } from "./logs";
import { PREVIEW_STARTING, previewAt, previewSettled, waitForPreview } from "./look-page";
import { Making } from "./Making";
import { type NoticesSeen, noticeShown, noticeStep } from "./notice";
import { ApplyVersionDialog, OldVersion } from "./OldVersion";
import { OutboxDialog } from "./Outbox";
import { useOldVersion } from "./old-version";
import { OnLatest } from "./open-latest";
import { PeoplePanel } from "./People";
import { PhoneArrow, PhoneRow } from "./PhoneRow";
import { PreviewArrows } from "./PreviewArrows";
import { usePan } from "./pan";
import {
  backgroundPreview,
  clearPreviewSelection,
  isPreviewMessage,
  type Place,
  previewEdit,
  reselectInPreview,
  revealPreviewSelection,
  type Selection,
  touched,
  touchesPage,
} from "./preview";
import {
  backgroundChange,
  changesSince,
  type SectionBackground,
  sectionBackground,
} from "./preview-background";
import { type PreviewWait, previewWait } from "./preview-wait";
import { projectShown } from "./project-shown";
import { usePublishCheck } from "./publish-check";
import { Opening, whyFailed } from "./ReadFailed";
import { PublishConfirmation, ReleaseReview } from "./ReleaseReview";
import { ReportDialog } from "./Report";
import { type RuntimeProgress, readRuntimeProgress } from "./RuntimeProgress";
import { plainRefusal } from "./refusal";
import { brokenRules, needsLook, releaseProgress, trustedRelease } from "./release-review";
import { SmithHint } from "./SmithHint";
import { type Bounds, type LayerMode, SmithLayer, sideFor, useSmithPlace } from "./SmithLayer";
import { StoppedActions, StoppedText } from "./StoppedNotice";
import { StudioHelp } from "./StudioHelp";
import { type Hint, StudioHint, useStudioHint } from "./StudioHints";
import { StudioOverlay } from "./StudioOverlay";
import {
  finishOnboarding,
  onboardingProject,
  restoreLocalOnboarding,
  seenOnboarding,
} from "./seen";
import { keptPage, Preview, Trace } from "./shared";
import { area, windowsIn } from "./slots";
import { guideIsDone, smithHintEligible } from "./smith-hint";
import { useSpeech } from "./speech/useSpeech";
import { streamOpened } from "./stream-opened";
import { useStudioQuestion } from "./studio-questions";
import { Toolbar, ToolbarButton } from "./Toolbar";
import { TroubleshootDialog } from "./Troubleshoot";
import { Button, cx, Panel, Tabs, useMedia } from "./ui";
import { useIdeas } from "./useIdeas";
import { VersionHistory } from "./VersionHistory";
import { type PresentedDiagnostic, ValidationNotice } from "./validation-notice";
import {
  completeVoiceWelcome,
  linkVoiceWelcomeProject,
  readVoiceWelcome,
  readVoiceWelcomeProject,
  voiceWelcome,
  welcomeInputPaused,
} from "./voice-welcome";
import { Welcome } from "./Welcome";
import { stayAt } from "./walk-time";
import {
  gridOf,
  isManualView,
  type ManualView,
  type PhoneWindow,
  phoneWindows,
  type SlotContent,
  useChangesBesideSmith,
  useCodeMode,
  useManualView,
  usePhoneSettings,
  useSettingsOpen,
  WINDOW_NAMES,
  type WindowId,
} from "./windows";

// The map's views and their drawing libraries load when the map is first shown.
const Visualize = lazy(() => import("./builder/Visualize").then((m) => ({ default: m.Visualize })));

type ReadProject = Project & { readAfterTextSave?: number };

/** The questions a draft left for Smith to ask, and the app they are about. */
interface SmithAsks {
  app: string;
  assumptions: Assumption[];
}
const NOTHING_ASKED: Assumption[] = [];
const readSmithAsks = (): SmithAsks | undefined => {
  try {
    const kept = JSON.parse(sessionStorage.getItem("smithable:assumptions") ?? "null");
    return Array.isArray(kept?.assumptions) ? kept : undefined;
  } catch {
    return undefined;
  }
};

export function App() {
  const [latest, setProject] = useState<Project>();
  const [whichAiOpen, setWhichAiOpen] = useState(false);
  const lastShown = useRef<Project>(undefined);
  const arrivingBuild = useRef<{ location: string; since: string }>(undefined);
  const project: ReadProject | undefined = projectShown(lastShown.current, latest, whichAiOpen);
  // After the commit: a render React drops must not count as shown.
  useLayoutEffect(() => {
    lastShown.current = project;
  });
  const hint = useStudioHint();
  const { reveal, clear: clearHint } = hint;
  const [lookWasKept, setLookWasKept] = useState(false);
  // How many times the look editor kept what Look had tried on: Look's draft is spent then.
  const [labKept, setLabKept] = useState(0);
  const {
    releaseView,
    setReleaseView,
    releaseNotice,
    checkingPublish,
    release,
    closeRelease,
    checkPublish,
    publishReviewed,
  } = usePublishCheck({ project, hint, reveal, setProject });
  const [codeMode, setCodeMode] = useCodeMode();
  const [chosenManual, saveManual] = useManualView();
  const manual = codeMode ? chosenManual : "nocode";
  const setManual = (view: typeof chosenManual) => {
    if (view !== manual) clearHint();
    saveManual(view);
  };
  const [settingsOpen, setSettingsOpen] = useSettingsOpen();
  const [leftClosed, setLeftClosed] = useState(false);
  const [changesBeside, setChangesBeside] = useChangesBesideSmith();
  // A change's notice offers to undo it; errors stay until dismissed, other notices fade.
  const [message, setMessage] = useState<{
    ok: boolean;
    text: string;
    change?: string;
    report?: "offer";
    /** Something went wrong (not a change refused): the bar offers Troubleshoot. */
    failure?: boolean;
    /** The technical text of a failure, folded under its plain sentence. */
    detail?: string;
    /** Left for Studio by the making or the daemon (a description that could not be used): its id. */
    notice?: string;
    diagnostics?: PresentedDiagnostic[];
  }>();
  const [reporting, setReporting] = useState(false);
  // Studio keeps its one-time notice in every read of the project until Builder says it showed it,
  // so whichever read comes first here (the page loading, a reconnect, the catch-up after a change)
  // shows it, and a read that is not the page's does not take it (T1599).
  // The notices put on the page, and those whose acknowledgement failed (notice.ts, T1602).
  // Said seen as it is put on the page: a message that replaces the banner before it renders
  // does not leave it unsaid, to come back with the next read.
  const noticesSeen = useRef<NoticesSeen>({ shown: new Set(), failed: new Set() });
  const acknowledge = useCallback((id: string) => {
    const seen = noticesSeen.current;
    seen.shown.add(id);
    seen.failed.delete(id);
    api.noticeSeen(id).catch(() => {
      seen.failed.add(id);
    });
  }, []);
  const noticed = useCallback(
    (next: Project) => {
      restoreLocalOnboarding(next);
      const { notice, noticeId } = next;
      const step = notice ? noticeStep(noticesSeen.current, noticeId) : "none";
      if (step === "show" && notice && noticeId) {
        noticeShown(noticesSeen.current, noticeId);
        setMessage({ ok: false, text: notice, notice: noticeId });
      }
      if (step !== "none" && noticeId) acknowledge(noticeId);
      return next;
    },
    [acknowledge],
  );
  // The order of the first-look picker's suggested looks, when Studio's caller gives one.
  const [firstLookSeed] = useState(() => lookSeed(window.location.search));
  // A held fix opened from the service's link, ?fix=<id> (A 245): read once, then gone from the address.
  const [fixLine, setFixLine] = useState<{ text: string; code?: string }>();
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("fix");
    if (!id) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("fix");
    window.history.replaceState(null, "", url);
    const couldNotOpen = "The fix could not be opened.";
    api.openFix(id).then(
      (r) =>
        setFixLine(
          r.ok
            ? r.replaced
              ? {
                  text: "The saved fix has been replaced. You can finish and publish the repair you opened.",
                  code: `You are on the branch ${r.branch}, as you left it. Its held version is no longer kept, most likely because a newer fix replaced it: publish what you repaired here, or delete the branch once you no longer need its changes.`,
                }
              : {
                  text: r.newer
                    ? "A newer version of this fix is available. Open Code to bring it into your repair before publishing."
                    : "The fix is open. Make your repair in Code, then publish it.",
                  code: `You are on the fix ${id} (the branch ${r.branch}): repair src/custom/ until the app works, then publish.${r.newer ? ` A newer held version came since you began: merge refs/smithable/fix/${id} into this branch, or delete the branch and open the fix again.` : ""}`,
                }
            : { text: couldNotOpen, code: r.message },
        ),
      (e: Error) => setFixLine({ text: couldNotOpen, code: e.message }),
    );
  }, []);
  // A request offered by the hosting service, ?ask=<id> (asked.ts): read once, then gone from the
  // address. It waits here for Smith's box; with words of the person's own there, it is only shown.
  const [asked, setAsked] = useState<string>();
  const [askedLine, setAskedLine] = useState<string>();
  useEffect(() => {
    const id = askedId(window.location.search);
    const url = new URL(window.location.href);
    if (!url.searchParams.has("ask")) return;
    url.searchParams.delete("ask");
    window.history.replaceState(null, "", url);
    if (id) void readAsked(id).then(setAsked);
  }, []);
  // The description a starter came instead of goes back into the box, unsent, to try again.
  const described = project?.described;
  useEffect(() => {
    if (described) setAsked(described);
  }, [described]);
  // Leave feedback (A 242): open with what was said to Smith, if anything; this session's changes.
  const [feedback, setFeedback] = useState<string>();
  const [sessionStart] = useState(() => new Date().toISOString());
  const [editingLook, setEditingLook] = useState<{
    project: Project;
    path: string;
    /** Opened with no Look panel behind it (an app without a look file): no way back. */
    standalone?: boolean;
    /** Opened by Look's Customize: a draft of this theme, Look's changes still undoable. */
    fromLook: { theme?: string; settings?: LookDraft; page?: string; session: LookSession };
  }>();
  const [pickingLook, setPickingLook] = useState<{
    project: Project;
    preset: string;
  }>();
  const [lookFinished, setLookFinished] = useState<string>();
  // The guide ran to its end here, kept in memory too: a browser that refuses the mark still says so.
  const [guideFinished, setGuideFinished] = useState<string>();
  // The Look panel (T1145): the whole app's look beside the preview, opened from the toolbar.
  const [lookOpen, setLookOpen] = useState(false);
  const closeLookFromToolbar = useRef<() => void>(undefined);
  // The media library from the top bar, to manage files without changing a page (T1814).
  const [mediaOpen, setMediaOpen] = useState(false);
  const afterMediaClose = useRef<() => void>(undefined);
  useEffect(() => {
    if (mediaOpen) return;
    const show = afterMediaClose.current;
    afterMediaClose.current = undefined;
    show?.();
  }, [mediaOpen]);
  const [troubleshooting, setTroubleshooting] = useState(false);
  const wakingNow = useSyncExternalStore(waking.subscribe, waking.get);
  const [outbox, setOutbox] = useState(false);
  const [help, setHelp] = useState(false);
  const [changesView, setChangesView] = useState<"history" | "details">();
  const [addressHost, setAddressHost] = useState<HTMLDivElement | null>(null);
  // The sample users' panel, their state as the daemon last said, and a page for the preview (Follow).
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [labOpen, setLabOpen] = useState(false);
  const [people, setPeople] = useState<PeopleState>();
  const [go, setGo] = useState<{ path: string; key: number }>();
  // Where the preview is, from its own messages: Look waits for it to be up and signed in.
  const [previewIs, hearPreview] = useReducer(previewAt, PREVIEW_STARTING);
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (isPreviewMessage(e)) hearPreview(e.data);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);
  // The sample user the preview was last signed in as by Follow, said beside its address (T1687).
  // Kept for the project, as the preview's session is: a reload still knows them (T3805).
  const [followed, setFollowedNow] = useState<string>();
  const followKey = project ? onboardingProject(project) : "";
  const setFollowed = useCallback(
    (id?: string) => {
      setFollowedNow(id);
      keepFollowed(followKey, id);
    },
    [followKey],
  );
  // With the project, so before the preview's first page can say that its session is gone.
  useEffect(() => {
    if (!followKey) return;
    setFollowedNow(keptFollowed(followKey));
    return onFollowedElsewhere(followKey, setFollowedNow);
  }, [followKey]);
  const previewingAs = people?.people.find((p) => p.id === followed);
  // Not said once it may be untrue: the person is gone from the sample users, or the preview
  // is on a sign-in page (the door refused, or they signed out of a page that needs a session).
  // Each read is bounded and only a whole one, for this project and this person, says they are gone;
  // with no answer the badge says it does not know and offers to check again (T3990).
  const [unsure, setUnsure] = useState(false);
  const [recheck, setRecheck] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: recheck is the person's ask to look again
  useEffect(() => {
    setUnsure(false);
    if (!followed || !people || previewingAs) return;
    let current = true;
    void checkFollowed(
      followKey,
      followed,
      async () => {
        const fresh = await api.people();
        return {
          project: onboardingProject(await api.project()),
          ids: fresh.people.map((p) => p.id),
          state: fresh,
        };
      },
      () => current,
    ).then(({ now, fresh }) => {
      if (now === "stale") return;
      if (now === "unsure") return setUnsure(true);
      if (now === "here" && fresh) return setPeople(fresh.state);
      // Another tab signed out, or in as someone else: that stays, and nobody is signed in over it.
      if (now === "elsewhere") {
        const kept = keptFollowed(followKey);
        return kept === followed ? setUnsure(true) : setFollowedNow(kept);
      }
      setFollowed(undefined);
      // The preview's session is still the removed person's: its sign-in page, opened for the owner,
      // signs in as the administrator again (T3786). Without ?redirect=, which a session goes straight on to.
      setGo((g) => ({ path: "/sign-in?__sm_owner=1", key: (g?.key ?? 0) + 1 }));
    });
    return () => {
      current = false;
    };
  }, [followed, people, previewingAs, setFollowed, followKey, recheck]);
  // The sample users are read again after each change while one is followed: the panel reads them
  // only while open, and a change made with it closed (removeSampleUser) must still clear this.
  // Keyed on the revision, which every change moves: the sample users (samples/people.yml) are
  // not among the spec files in project.files.
  const revision = project?.revision;
  // biome-ignore lint/correctness/useExhaustiveDependencies: recheck is the person's ask to look again
  useEffect(() => {
    if (!followed || !revision) return;
    // Only the latest revision's answer counts: an older one arriving last would bring back a removed user.
    let current = true;
    // A read that fails is tried again a few times, so a removed user does not stay on the badge
    // until some later change (T1752).
    // The list is not trusted when no read answers: the badge says so and offers to look again (T3990).
    void refreshPeople(api.people, () => current).then((got) => {
      if ("people" in got) setPeople(got.people);
      else if ("unsure" in got) setUnsure(true);
    });
    return () => {
      current = false;
    };
  }, [followed, revision, recheck]);
  useEffect(() => {
    if (!followed) return;
    const onMessage = (e: MessageEvent) => {
      if (!isPreviewMessage(e)) return;
      // Signed out on a public page stays on it: the preview says so itself (T1705).
      if (e.data.type === "signed-out") return setFollowed(undefined);
      if (e.data.type !== "navigated") return;
      const at = new URL(e.data.path, "http://preview");
      if (["/sign-in", "/sign-up"].includes(at.pathname) && !at.searchParams.has("as"))
        setFollowed(undefined);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [followed, setFollowed]);
  // Whether No code's editors open the preview's page as it changes (the link beside the address).
  const [following, setFollowingState] = useState(() => {
    try {
      return localStorage.getItem("smithable:follows-preview") !== "0";
    } catch {
      return true;
    }
  });
  const setFollowing = (on: boolean) => {
    setFollowingState(on);
    try {
      localStorage.setItem("smithable:follows-preview", on ? "1" : "0");
    } catch {}
  };
  const [holding, setHolding] = useState(false);
  useEffect(() => {
    if (!message?.ok || holding) return;
    const timer = setTimeout(() => setMessage(undefined), 8000);
    return () => clearTimeout(timer);
  }, [message, holding]);
  const [pending, setPending] = useState<Pending>();
  const [previewVersion, setVersion] = useState({ version: 0, quiet: false });
  const firstLookReload = useRef<FirstLookReload>(undefined);
  // A change went through and the preview will reload with it (EXPECT_RELOAD), until "changed".
  const [wait, setWait] = useState<PreviewWait>("none");
  const [waiting] = useState(() => previewWait(setWait));
  const [checkingRuntime, setCheckingRuntime] = useState(false);
  const [runtimeProgress, setRuntimeProgress] = useState<RuntimeProgress | null>(null);
  useEffect(() => {
    window.addEventListener(EXPECT_RELOAD, waiting.expect);
    return () => {
      window.removeEventListener(EXPECT_RELOAD, waiting.expect);
      waiting.stop();
    };
  }, [waiting]);
  const [busy, setBusy] = useState(false);
  // The preview's Select, and where the person was in each window (kept for the tab's session).
  const [selecting, setSelecting] = useState(false);
  const [shiftSelect, setShiftSelect] = useState(false);
  const [selectedPart, setSelectedPart] = useState<Selection>();
  // A style rule Smith proposed, shown in the preview with its bar until Apply or Discard (T3060).
  const [styleShown, setStyleShown] = useState<{ style: StyleProposal; request: string }>();
  // The section form's own height as drawn (SelectedSection measures it), to place it wholly on the screen.
  const [sectionHeight, setSectionHeight] = useState(260);
  const [selectionHost, setSelectionHost] = useState<HTMLDivElement | null>(null);
  // Closing a part's form ends that selection only: Select stays on for the next click (T1684).
  const clearSelection = useCallback(() => {
    setSelectedPart(undefined);
    clearPreviewSelection();
  }, []);
  const closeSelectionFromStudio = useRef<DraftClose>(undefined);
  const stopSelecting = useCallback(() => {
    const stop = () => {
      clearSelection();
      setSelecting(false);
    };
    if (closeSelectionFromStudio.current) closeSelectionFromStudio.current.request(stop);
    else stop();
  }, [clearSelection]);
  const escapeSelection = useCallback(() => {
    if (closeSelectionFromStudio.current) return closeSelectionFromStudio.current.request();
    clearSelection();
    return true;
  }, [clearSelection]);
  const selectedNow = useRef(selectedPart);
  selectedNow.current = selectedPart;
  const changeSelection = useCallback((show: (guarded: boolean) => void) => {
    const previous = selectedNow.current;
    const guard = closeSelectionFromStudio.current;
    if (previous && guard?.hasDraft?.()) {
      if (!guard.request(() => show(true))) reselectInPreview(previous.concept);
    } else show(false);
  }, []);
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest("input, textarea, select, [contenteditable=true], [role=textbox]")
      )
        return;
      if (event.key === "Shift") setShiftSelect(true);
      // Escape lets go of the part first, then of Select.
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        document.querySelector("dialog:modal")
      )
        return;
      if (selectedPart) escapeSelection();
      else if (selecting) stopSelecting();
    };
    const keyup = (event: KeyboardEvent) => {
      if (event.key === "Shift") setShiftSelect(false);
    };
    // A Shift let go outside the window, or the window hidden, never leaves selecting on (T1238).
    const blur = () => setShiftSelect(false);
    const hidden = () => document.hidden && setShiftSelect(false);
    window.addEventListener("keydown", keydown);
    window.addEventListener("keyup", keyup);
    window.addEventListener("blur", blur);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("keydown", keydown);
      window.removeEventListener("keyup", keyup);
      window.removeEventListener("blur", blur);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [escapeSelection, stopSelecting, selectedPart, selecting]);
  const [place, setPlace] = useState<Place>(() => {
    try {
      const kept = JSON.parse(sessionStorage.getItem("smithable:place") ?? "") as Place;
      return kept.nocode && kept.code ? kept : { nocode: {}, code: {} };
    } catch {
      return { nocode: {}, code: {} };
    }
  });
  useEffect(() => {
    try {
      sessionStorage.setItem("smithable:place", JSON.stringify(place));
    } catch {}
  }, [place]);
  const nocodePlace = (next: Place["nocode"]) =>
    setPlace((p) => ({ ...p, nocode: { ...p.nocode, ...next } }));
  const codePlace = (next: Place["code"]) =>
    setPlace((p) => ({ ...p, code: { ...p.code, ...next } }));
  // What the newest change touched (not an undo), for the preview to flash once it has it.
  const last = project?.trace[0];
  const changeKey = last && !last.isUndo && !last.undone ? `${last.at}:${last.description}` : "";
  const concepts = changeKey ? touched(last?.operation).join("\n") : "";
  const highlight = useMemo(
    () => (changeKey && concepts ? { key: changeKey, concepts: concepts.split("\n") } : undefined),
    [changeKey, concepts],
  );
  // A phone shows one window at a time (studio-v3.md §8), chosen in the header or by a swipe
  // across it: Smith, the preview, No code and Code, Changes as its settings say
  // (smith-first.md §6). It opens on the preview.
  const narrow = useMedia("(max-width: 1023px)");
  // The effects of the overlay and the guide (smith-first.md §12.2), off when the system asks.
  const motion = !useMedia("(prefers-reduced-motion: reduce)");
  // Smith floating over the preview, or docked as the left window (smith-first.md §12.3); a
  // phone has him in its row of windows.
  const [smithAt, setSmithAt] = useSmithPlace();
  const floating = !narrow && smithAt === "floating";
  const [panelOpen, setPanelOpen] = useState(false);
  // Spent only by the person's own opening of Smith while it was due, never by one Studio makes.
  const [smithHintSpent, setSmithHintSpent] = useState<string>();
  // Counts the times the person opened the floating Smith themselves (focus goes in, T3977).
  const [smithAsked, setSmithAsked] = useState(0);
  const [smithHidden, setSmithHidden] = useState(false);
  const smithFace = useRef<HTMLButtonElement>(null);
  // The preview's edges on the screen, which the floating panel hangs between.
  const [previewBox, setPreviewBox] = useState<HTMLDivElement | null>(null);
  const revealSelection = useCallback(
    (sheetTop: number) => {
      const frame = previewBox?.querySelector('iframe[title="App preview"]');
      if (frame) revealPreviewSelection(sheetTop - frame.getBoundingClientRect().top - 12);
    },
    [previewBox],
  );
  const [over, setOver] = useState<Bounds>();
  useEffect(() => {
    const box = previewBox;
    if (!box) return;
    const measure = () => {
      const r = box.getBoundingClientRect();
      setOver(r.width > 0 ? { left: r.left, right: r.right, top: r.top } : undefined);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    window.addEventListener("resize", measure);
    return () => {
      watch.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [previewBox]);
  const [phone, setPhone] = usePhoneSettings();
  const phoneList = phoneWindows;
  const phoneWindow: PhoneWindow = phoneList.includes(place.window as PhoneWindow)
    ? (place.window as PhoneWindow)
    : place.window === "changes" && phone.changesUnderSmith
      ? "smith"
      : isManualView(place.window)
        ? "manual"
        : "preview";
  const [phoneSmithSheet, setPhoneSmithSheet] = useState(false);
  const showWindow = (window: WindowId | PhoneWindow) => {
    const next =
      window === "changes" && phone.changesUnderSmith
        ? "smith"
        : isManualView(window)
          ? "manual"
          : window;
    if (next !== place.window || window === "changes" || phoneSmithSheet) clearHint();
    setPhoneSmithSheet(false);
    if (window === "changes" && !phone.changesUnderSmith) {
      setChangesView("details");
      return;
    }
    if (window === "smith" || window === "changes") setPhoneSub(window);
    if (isManualView(window)) setManual(window);
    setPlace((p) => ({ ...p, window: next }));
  };
  // A content draft not yet built opens on its proposal (T2344): No code, Content. Only in a
  // session with no place of its own, so a person who moved on is never moved back.
  const fresh = useRef(sessionStorage.getItem("smithable:place") === null);
  const placeNow = useRef(place);
  placeNow.current = place;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, at the first load.
  useEffect(() => {
    if (!fresh.current) return;
    fresh.current = false;
    const asked = placeNow.current;
    api
      .proposal()
      .then((p) => {
        // A person who went somewhere while it was asked stays there.
        if (!p.draft || placeNow.current !== asked) return;
        nocodePlace({ sub: "content" });
        showWindow("nocode");
      })
      .catch(() => {});
  }, []);
  // Smith's window on a phone: Smith or, under him, Changes, chosen by the tabs or a swipe.
  const [phoneSub, setPhoneSub] = useState<"smith" | "changes">("smith");
  const [changesAt, setChangesAt] = useState<{ id: string; at: number }>();
  const {
    old,
    opening,
    closingOld,
    oldCloseError,
    versionApply,
    setVersionApply,
    applyingVersion,
    setApplyingVersion,
    viewingOld,
    seeVersion,
    backToCurrent,
    showOldTab,
  } = useOldVersion({
    project,
    // Both declared further down.
    latest: () => catchUp(),
    words: (op, args, proposed) => words(op, args, proposed),
    setMessage,
  });
  const leftContent = floating ? "changes" : changesBeside ? "smith+changes" : "smith";
  const slots: SlotContent[] = narrow
    ? phoneList.map((window) =>
        window === "smith" && phone.changesUnderSmith ? "smith+changes" : window,
      )
    : [leftContent, "preview", "manual"];
  const leftVisible =
    !leftClosed && (!floating || changesBeside) && (!smithHidden || changesBeside);
  const shown: (0 | 1 | 2)[] = narrow
    ? [0, 1, 2]
    : [...(leftVisible ? ([0] as const) : []), 1, ...(settingsOpen ? ([2] as const) : [])];
  const mountedSlots: (0 | 1 | 2)[] = !narrow && !floating && !leftVisible ? [0, ...shown] : shown;
  // The first-look picker leaves the other panes mounted and shows only the preview.
  const lookAlone = Boolean(pickingLook);
  const phoneIndex = Math.max(0, phoneList.indexOf(lookAlone ? "preview" : phoneWindow));
  /**
   * The slot a window is drawn in among those shown (the first that names it), or none. No code
   * and Code are in the view's slot when it shows them.
   */
  const placed = (window: WindowId) =>
    !narrow && smithHidden && window === "smith"
      ? undefined
      : shown.find(
          (s) =>
            slots[s] === window ||
            (slots[s] === "smith+changes" && (window === "smith" || window === "changes")) ||
            (slots[s] === "manual" && window === manual),
        );
  /** The slot a window is on screen in, or none: on a phone, only the window the row shows. */
  const slotOf = (window: WindowId) => {
    const at = placed(window);
    return narrow && at !== phoneIndex ? undefined : at;
  };
  const phoneNeighbor = (direction: 1 | -1) => {
    const current = phoneSmithSheet ? 0 : phoneIndex;
    return phoneList[(current + direction + phoneList.length) % phoneList.length] as PhoneWindow;
  };
  const showPhonePane = (window: PhoneWindow) => {
    const leaveSmith =
      window !== "smith" && (phoneSmithSheet || (phoneWindow === "smith" && phoneSub === "smith"));
    showWindow(window);
    if (window === "manual" && phoneWindow !== "manual") reveal("settings-opened");
    else if (leaveSmith && window === "preview") reveal("smith-hidden");
  };
  const rowPan = usePan({
    enabled: narrow && !project?.making && !lookAlone,
    follows: () => !phoneSmithSheet,
    onRelease: (direction) => showPhonePane(phoneNeighbor(direction)),
  });
  // The creation wizard's "Ask Smith for help": Smith comes into view to take the words.
  const smithRef = useRef(() => {});
  smithRef.current = () => guideStop("change");
  useEffect(() => {
    const handed = () => smithRef.current();
    window.addEventListener(ASK_SMITH, handed);
    return () => window.removeEventListener(ASK_SMITH, handed);
  }, []);
  // Offered words (below) bring him into view too, once; what that takes is known further down.
  const askedShown = useRef(false);
  const showAsked = useRef(() => {});
  useEffect(() => showAsked.current());
  // Requests typed while the app was made are taken by Smith: he comes into view for them.
  const waitingNow = (project?.waiting?.length ?? 0) > 0 && !project?.making;
  // biome-ignore lint/correctness/useExhaustiveDependencies: when requests start waiting
  useEffect(() => {
    if (waitingNow) guideStop("change");
  }, [waitingNow]);
  // A guide's stop brings its window on screen: the first window shows it when no slot does.
  const guideStop = (anchor: string) => {
    const window: WindowId | undefined =
      anchor === "preview"
        ? "preview"
        : anchor === "change"
          ? "smith"
          : anchor === "changes"
            ? "changes"
            : anchor === "behavior"
              ? "nocode"
              : undefined;
    if (floating && window === "smith") return setPanelOpen(true);
    if (!window || slotOf(window) !== undefined) return;
    if (narrow) showWindow(window);
    else workIn(window);
  };
  // A setting another window names (Who can's Why?): the Code window on screen, beside No code
  // and not over the preview where there is room, and the setting shown there.
  const [codeJump, setCodeJump] = useState<CodeJump>();
  const [partToOpen, setPartToOpen] = useState<OpenPart>();
  const forgetJump = useCallback(() => setCodeJump(undefined), []);
  useEffect(() => {
    const onShow = (e: Event) => {
      const { file, path } = (e as CustomEvent<Omit<CodeJump, "at">>).detail;
      setCodeJump({ file, path, at: Date.now() });
      if (narrow) showWindow("code");
      else workIn("code");
    };
    window.addEventListener(SHOW_CODE, onShow);
    return () => window.removeEventListener(SHOW_CODE, onShow);
  });

  const workIn = (window: WindowId) => {
    clearHint();
    if (isManualView(window)) {
      setManual(window);
      setSettingsOpen(true);
    } else if (window === "changes") {
      setChangesBeside(true);
      setLeftClosed(false);
    } else if (window === "smith") {
      if (floating) setPanelOpen(true);
      else {
        setSmithHidden(false);
        setLeftClosed(false);
      }
    }
  };
  // The spec the preview shows now, for what a change touches (refresh).
  const shownSpec = useRef<Spec>({});
  // The newest change the preview has had: a "changed" without a new one (a file edited by hand,
  // a restart) always loads it again.
  const seen = useRef<string>(undefined);
  const previewRead = useRef<Project>(undefined);
  const previewedChanges = useRef(new Set<string>());
  // Beta events seen so far: a project read that was asked for before the last one carries the
  // beta file as it was, and must not bring back an intro its deletion took away (T2423).
  const betaEvents = useRef(0);
  const lastBeta = useRef<Project["beta"] | null>(null);
  const lastTextSave = useRef(0);
  const lastRead = useRef<ReadProject>(undefined);
  // Why the project could not be read the first time ("" when nothing said why).
  const [unread, setUnread] = useState<string>();
  const projectReads = useRef({ asked: 0, accepted: 0 });
  const readProject = useCallback(async () => {
    // Sample before requesting the project: a late answer to an older read proves nothing.
    const readAfterTextSave = lastTextSave.current;
    const asked = ++projectReads.current.asked;
    const next = await api.project();
    if (asked < projectReads.current.accepted && lastRead.current) return lastRead.current;
    projectReads.current.accepted = asked;
    const project = readAfterTextSave ? { ...next, readAfterTextSave } : next;
    lastRead.current = project;
    return project;
  }, []);
  const sinceAsked = useCallback(
    (asked: number) => (next: Project) =>
      keepNewerBeta(next, betaEvents.current === asked ? undefined : { beta: lastBeta.current }),
    [],
  );
  const refresh = useCallback(
    async (quiet = false, eventChange?: string) => {
      const asked = betaEvents.current;
      // While the daemon restarts, what is shown stays; the next event brings it up to date.
      // The first time nothing is shown yet, so a read that failed is said.
      const next = await readProject().catch((error) => {
        if (!lastRead.current) setUnread(whyFailed(error));
      });
      if (!next) return;
      noticed(next);
      setProject((p) => keepWaiting(p, sinceAsked(asked)(next)));
      // The preview loads again only when the change touches the page it shows (studio-v2 §2):
      // another kind of record's field leaves it, and the person's place in it, as it is.
      const change = next.trace[0];
      const previous = previewRead.current;
      previewRead.current = next;
      if (
        previous &&
        (previous.lookProject !== next.lookProject || previous.localDir !== next.localDir)
      )
        backgroundPreview.reset();
      // A project without changes yet has "" as its newest, so its first change is a new one too
      // and reloads the preview only when it touches the page shown (A 121).
      const key = change?.id ?? "";
      const fresh = seen.current !== undefined && key !== seen.current;
      seen.current = key;
      const path = keptPage();
      const eventEntry = eventChange
        ? next.trace.find(({ id }) => id.startsWith(eventChange))
        : undefined;
      const alreadyShown = eventEntry && previewedChanges.current.delete(eventEntry.id);
      const changes =
        !quiet && fresh && previous && eventEntry ? changesSince(previous, next) : undefined;
      const hasBackground = changes?.some(backgroundChange);
      let reconciled = false;
      if (hasBackground && changes && previous && shownSpec.current.plugins) {
        const plugins = shownSpec.current.plugins;
        const before = readSpec(previous.files, undefined, plugins, previous.ownThemes);
        const after = readSpec(next.files, undefined, plugins, next.ownThemes);
        const patches: SectionBackground[] = [];
        reconciled = changes.every((entry) => {
          const target = backgroundChange(entry);
          if (!target)
            return !touchesPage(
              entry.isUndo ? undefined : entry.operation,
              path,
              before.ir,
              entry.rewritten,
            );
          if (!before.ir || pageForPreviewPath(before.ir, path) !== target.page) return false;
          const prior = sectionBackground(before, target);
          const patch = sectionBackground(after, target);
          if (!prior || !patch || !backgroundPreview.canConfirm(patch)) return false;
          patches.push(patch);
          return true;
        });
        if (reconciled) {
          for (const patch of patches) backgroundPreview.confirm(patch);
          // A read can see further commits whose own events have not arrived.
          for (const entry of changes)
            if (entry.id !== eventEntry?.id) previewedChanges.current.add(entry.id);
        }
      }
      // An undo is reloaded as a change without an operation, unless it only changed words.
      if (
        !reconciled &&
        !(!quiet && alreadyShown && !fresh) &&
        (quiet ||
          !fresh ||
          !change ||
          hasBackground ||
          touchesPage(
            change.isUndo ? undefined : change.operation,
            path,
            shownSpec.current.ir,
            change.rewritten,
          ))
      ) {
        previewedChanges.current.clear();
        backgroundPreview.reload();
        setVersion(({ version }) => ({ version: version + 1, quiet }));
      }
      waiting.arrived();
    },
    [noticed, readProject, sinceAsked, waiting],
  );

  useEffect(() => {
    const catchUp = () => {
      const asked = betaEvents.current;
      readProject().then(
        (next) => setProject(sinceAsked(asked)(noticed(next))),
        () => {},
      );
    };
    const opened = streamOpened(catchUp);
    const stop = api.events((event, data) => {
      if (event === "changed") {
        const { change } = (data ?? {}) as { change?: string };
        if (!firstLookReload.current?.changed(change)) void refresh(false, change);
      } else if (event === "runtime") setCheckingRuntime(data === true);
      else if (event === "runtime-progress") setRuntimeProgress(readRuntimeProgress(data));
      else if (event === "disconnect") {
        setCheckingRuntime(false);
        setRuntimeProgress(null);
      }
      // The final "changed" brings the replacement project. Keep the making state until that
      // read, so Studio never introduces the placeholder in the gap between the two events.
      else if (event === "making") {
        if (data) {
          arrivingBuild.current = undefined;
          setProject((p) => p && { ...p, making: data as MakingState });
        } else {
          const previous = lastShown.current;
          if (previous?.making && previous.making.stage !== "failed")
            arrivingBuild.current = {
              location: previous.localDir ?? "studio",
              since: previous.making.since,
            };
        }
      } else if (event === "waiting")
        setProject((p) => p && { ...p, waiting: (data as string[] | null) ?? undefined });
      // The hosted beta's facts, written at a sandbox's hand-over (smith-first.md §8).
      else if (event === "beta") {
        betaEvents.current++;
        lastBeta.current = (data as Project["beta"] | null) ?? null;
        setProject((p) => p && { ...p, beta: (data as Project["beta"] | null) ?? undefined });
      }
      // After a reconnect: the project as it is now, without reloading the preview.
      else if (event === "open") opened.open();
      else if (event === "at") opened.at(String(data));
      else if (event === "people") setPeople(data as PeopleState);
      else if (event === "closer") closerStore.set(String(data));
      else logStore.push(String(data));
    });
    void refresh().then(() => opened.read(lastRead.current?.at));
    api.logs().then(logStore.set, () => {});
    return stop;
  }, [refresh, noticed, readProject, sinceAsked]);

  const spec = useSpec(project);
  const selectingCode = slotOf("code") !== undefined && slotOf("nocode") === undefined;
  useEffect(() => {
    const receiveSelection = (event: MessageEvent) => {
      if (!isPreviewMessage(event)) return;
      // The page lets go of its part (Escape there, the part gone, another page), or, with
      // nothing selected, Escape there ends Select.
      if (event.data.type === "selection-cleared") {
        const part = selectedNow.current;
        if (part && event.data.escape) {
          if (!escapeSelection()) reselectInPreview(part.concept);
        } else if (part && !closeSelectionFromStudio.current?.hasDraft?.()) clearSelection();
        else if (event.data.escape) stopSelecting();
      }
      // Shift held in the page selects for as long as it is held: the Select button shows it (T1238).
      if (event.data.type === "shift") setShiftSelect(event.data.on === true);
      // A page loaded again while Shift was held never says it was let go.
      if (event.data.type === "ready") setShiftSelect(false);
      // A page loading again ends a selection, except a section's: its look changed, and its form stays.
      if (event.data.type === "ready")
        setSelectedPart((part) => {
          if (!part) return undefined;
          if (
            !part.concept.startsWith("section:") &&
            !closeSelectionFromStudio.current?.hasDraft?.()
          )
            return undefined;
          reselectInPreview(part.concept);
          return part;
        });
      if (event.data.type === "selection-moved") {
        const { anchor } = event.data;
        setSelectedPart((part) => part && { ...part, anchor });
      }
      if (
        event.data.type === "select" &&
        typeof event.data.concept === "string" &&
        /^(action|field|model|navigation|page|section|text):[\w.-]+$/.test(event.data.concept)
      ) {
        const next: Selection = event.data;
        if (!selectingCode && selectedNow.current?.concept !== next.concept) {
          changeSelection((guarded) => {
            clearHint();
            setSelectedPart(next);
            if (guarded) reselectInPreview(next.concept);
            reveal("selection");
          });
        } else {
          if (!selectingCode) setSelectedPart(next);
          reveal("selection");
        }
      }
    };
    window.addEventListener("message", receiveSelection);
    return () => window.removeEventListener("message", receiveSelection);
  }, [
    changeSelection,
    clearSelection,
    escapeSelection,
    stopSelecting,
    clearHint,
    reveal,
    selectingCode,
  ]);
  const projectKey = project ? onboardingProject(project) : "";
  const welcomeOriginProject = project?.localDir ?? "studio";
  const welcomeKey = JSON.stringify([welcomeOriginProject, project?.name]);
  const welcomeBuildingKey = JSON.stringify([welcomeOriginProject]);
  const [welcomed, setWelcomed] = useState(readVoiceWelcome);
  const [welcomeProject, setWelcomeProject] = useState(readVoiceWelcomeProject);
  const [welcomeInMaking, setWelcomeInMaking] = useState<{
    location: string;
    since: string;
    ready?: string;
  }>();
  const buildingWelcome = welcomed === welcomeBuildingKey;
  const makingSince = project?.making?.since;
  const welcomeBuild = Boolean(
    welcomeInMaking &&
      welcomeInMaking.location === welcomeOriginProject &&
      (welcomeInMaking.since === makingSince ||
        welcomeInMaking.ready === welcomeKey ||
        (!makingSince && arrivingBuild.current?.since === welcomeInMaking.since)),
  );
  const onboarding = !guideOff();
  const welcome = voiceWelcome({
    completed: buildingWelcome ? (welcomeProject ?? welcomeKey) : welcomed,
    key: welcomeKey,
    making: project?.making,
    asMade: Boolean(project?.asMade || welcomeBuild),
    known:
      !welcomeBuild &&
      (seenOnboarding("welcome", projectKey) ||
        seenOnboarding("guide", projectKey) ||
        seenOnboarding("look", projectKey)),
    enabled: Boolean(project) && onboarding,
  });
  const making = Boolean(project?.making);
  useEffect(() => {
    if (makingSince && welcome.pending)
      setWelcomeInMaking({ location: welcomeOriginProject, since: makingSince });
  }, [makingSince, welcome.pending, welcomeOriginProject]);
  useEffect(() => {
    if (buildingWelcome && project && !making && !welcomeProject) {
      linkVoiceWelcomeProject(welcomeKey);
      setWelcomeProject(welcomeKey);
    }
  }, [buildingWelcome, project, making, welcomeProject, welcomeKey]);
  const firstVisit =
    project && !project.making && onboarding && !seenOnboarding("guide", projectKey);
  const [layer, setLayer] = useState<LayerMode>();
  const overlaid = layer === "overlay" || layer === "closing";
  const [presentedProject, setPresented] = useState<string>();
  const presented = presentedProject === projectKey;
  // Smith's walk through the preview after Show me the app (T3184): the stop he is at, until it
  // ends or the person acts; the look picker and the guide wait for it.
  const [walkAt, setWalkAt] = useState<number>();
  const walking = walkAt !== undefined;
  const walkWanted = useRef(false);
  // The walk ran: the guide opens Behavior as it starts, after the look picker if that comes.
  const walked = useRef(false);
  const initialLook = Boolean(
    project &&
      !project.making &&
      !overlaid &&
      !walking &&
      !welcome.pending &&
      (welcome.lookFirst || presented || !firstVisit) &&
      project.lookProject &&
      project.revision &&
      spec.ux &&
      // Only a new app, read from its history: never an app changed since it was made (T1163).
      project.asMade &&
      !guideOff() &&
      !seenOnboarding("look", projectKey) &&
      lookFinished !== projectKey,
  );
  const showLookPreview = useRef(showWindow);
  showLookPreview.current = showWindow;
  useEffect(() => {
    if (initialLook && !pickingLook && !editingLook && spec.ux && project) {
      showLookPreview.current("preview");
      setPickingLook({ project, preset: spec.ux.theme.preset });
    }
  }, [initialLook, pickingLook, editingLook, spec.ux, project]);
  const messageErrors = (message?.diagnostics ?? []).filter((d) => d.severity === "error");
  const validationErrors = messageErrors.length
    ? messageErrors
    : (spec.diagnostics ?? []).filter((d) => d.severity === "error");
  shownSpec.current = spec;
  // Smith's presentation of the app (smith-first.md §3).
  const parts = useMemo(
    () => (spec.ir ? present(spec.ir, spec.auth, spec.content) : []),
    [spec.ir, spec.auth, spec.content],
  );
  // What Smith presents: the app very shortly (Johan, 2026-12-05); the parts above answer the rest.
  const briefParts = useMemo(
    () => (spec.ir ? brief(spec.ir, spec.auth, spec.content) : []),
    [spec.ir, spec.auth, spec.content],
  );
  const walkStops = useMemo(
    () => (spec.ir ? walk(spec.ir, spec.auth, spec.content) : []),
    [spec.ir, spec.auth, spec.content],
  );
  const sections = useMemo(
    () => (spec.ir ? summarize(spec.ir, spec.auth, spec.content, spec.plugins, spec.ux) : []),
    [spec],
  );
  // A change in the words Changes and Smith use ("Customers: added a website").
  const words = (op: string, args: Record<string, unknown>, proposed?: boolean) =>
    spec.ir ? describeChange(op, args, spec.ir, spec.content, proposed) : undefined;
  // The pages the preview's address offers: each page's address and title, and sign-in.
  const pages = useMemo(
    (): [string, string][] => [
      ...(spec.ir?.pages ?? []).map((p): [string, string] => [
        p.route,
        spec.content?.pages[p.id]?.title ?? humanize(p.id),
      ]),
      ...(spec.auth ? [["/sign-in", "Sign in"] as [string, string]] : []),
    ],
    [spec],
  );

  // After a change went through: the spec as it is now, before the app has restarted with it
  // ("changed" later reloads the preview), so the left side never shows the old state.
  const guideDemo = useRef(false);
  // The tour's own Undo is on its way: a question it asks first does not end the tour.
  const [guideUndoes, setGuideUndoes] = useState(false);
  const catchUp = async (onRead?: (read: number) => void) => {
    if (onRead) onRead(++lastTextSave.current);
    const next = await readProject().catch(() => undefined);
    if (next) {
      noticed(next);
      if (guideDemo.current) {
        const last = next.trace[0];
        guideChange.current =
          last && !last.isUndo && !last.undone ? `${last.at}:${last.description}` : "";
      }
      setProject((p) => keepWaiting(p, next));
    }
    return next;
  };
  const refreshLook = async () => {
    await catchUp();
  };

  const keepFirstLook = async (
    revision: string,
    steps: ((revision: string) => Promise<LookChange>)[],
    pictures: boolean,
  ) => {
    if (!steps.length) return false;
    const reload = new FirstLookReload((quiet) => void refresh(quiet));
    firstLookReload.current = reload;
    let saved = false;
    try {
      await keepLook(revision, steps, (change) => {
        reload.record(change);
        saved = true;
      });
    } catch (error) {
      void reload.finish(false);
      throw error;
    }
    await reload.finish(true, pictures);
    return saved;
  };
  const keptLookReady = useCallback(() => firstLookReload.current?.ready(), []);

  const checkVersion = async (commit: string, revision: string) => {
    const target = { commit, revision };
    setVersionApply(target);
    const result = await api.checkVersion(commit, revision).catch((error: Error) => ({
      ok: false as const,
      output: error.message,
    }));
    setVersionApply((open) => (open === target ? { ...open, result } : open));
    if (!result.ok && !("plan" in result)) await catchUp();
  };

  const { run, undo, undoChanges, redo, applyVersion, sectionTurn } = useChanges({
    project,
    spec,
    old,
    catchUp,
    backToCurrent,
    // Declared further down, with the guide.
    pauseGuide: () => pauseGuide(),
    reveal,
    setBusy,
    setMessage,
    setPending,
    setVersionApply,
    setApplyingVersion,
  });

  // Ctrl+Z (Cmd+Z) undoes the last change, outside text fields, here and in the preview;
  // Ctrl+Shift+Z or Ctrl+Y makes it again.
  const runKey = useRef(run);
  runKey.current = run;
  const undoKey = useRef(() => {});
  undoKey.current = () => {
    if (!busy && !viewingOld) void undo();
  };
  const redoKey = useRef(() => {});
  redoKey.current = () => {
    if (!busy && !viewingOld && project?.canRedo) void redo();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (welcome.visible || document.querySelector("dialog.look-editor-dialog[open]")) return;
      const t = e.target;
      const typing =
        t instanceof HTMLElement &&
        (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z" && !typing) {
        e.preventDefault();
        undoKey.current();
      }
      const redoing =
        (e.shiftKey && e.key.toLowerCase() === "z") || (!e.shiftKey && e.key.toLowerCase() === "y");
      if ((e.ctrlKey || e.metaKey) && redoing && !typing) {
        e.preventDefault();
        redoKey.current();
      }
    };
    const onMessage = (e: MessageEvent) => {
      if (welcome.visible || !isPreviewMessage(e)) return;
      if (e.data.type === "undo") undoKey.current();
      const edit = previewEdit(e.data);
      if (edit) void runKey.current(edit.op, edit.args);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("message", onMessage);
    };
  }, [welcome.visible]);

  // The guide, once per project in this browser (docs/design/studio-guide.md): after the making
  // screen, never with ?guide=off; Guide in the header shows it again. Code's tour when Code is
  // the first window.
  const [guiding, setGuiding] = useState(false);
  const [guideStarted, setGuideStarted] = useState(false);
  const [guided, setGuided] = useState(false);
  const guideChange = useRef(changeKey);
  const guideBlocked =
    welcome.pending ||
    making ||
    message?.ok === false ||
    Boolean(pending && !(guideUndoes && pending.undoes)) ||
    spec.diagnostics?.some((d) => d.severity === "error");
  const tour = manual === "code" && slotOf("code") !== undefined && !narrow ? "code" : "nocode";
  // The first tour waits for the preview's page (its second stop points at the running app),
  // or twenty seconds when the preview is slow to start.
  const [previewUp, setPreviewUp] = useState(false);
  // The preview's page has said it is there: the overlay's way out (smith-first.md §12.1).
  const [previewRuns, setPreviewRuns] = useState(false);
  // It did not come after its tries: the overlay offers Studio without it (T5409).
  const [previewStuck, setPreviewStuck] = useState(false);
  useEffect(() => {
    if (previewRuns) return;
    const ready = (e: MessageEvent) => {
      if (isPreviewMessage(e) && e.data.type === "ready") setPreviewRuns(true);
    };
    window.addEventListener("message", ready);
    return () => window.removeEventListener("message", ready);
  }, [previewRuns]);
  useEffect(() => {
    if (previewUp) return;
    if (previewRuns) return setPreviewUp(true);
    const ready = (e: MessageEvent) => {
      if (isPreviewMessage(e) && e.data.type === "ready") setPreviewUp(true);
    };
    const late = setTimeout(() => setPreviewUp(true), 20_000);
    window.addEventListener("message", ready);
    return () => {
      clearTimeout(late);
      window.removeEventListener("message", ready);
    };
  }, [previewUp, previewRuns]);
  // The tour visits every window: one not shown as it starts would be left out of it, so the
  // third window comes into view in the same render the tour starts in.
  // A phone shows each stop's window as the tour reaches it, and the preview after it (A 161).
  // Floating, the screen as it was before the tour comes back after it (the preview alone).
  const beforeGuide = useRef<{
    settingsOpen: boolean;
    leftClosed: boolean;
    changesBeside: boolean;
    manual: ManualView;
  }>(undefined);
  // The tour as it started: the shown change opens Code on the way, which is not Code's tour.
  const [touring, setTouring] = useState<keyof typeof TOURS>("nocode");
  const startGuide = () => {
    if (guideBlocked) return;
    const wanted = guideStarted ? touring : tour;
    if (!guideStarted) setTouring(wanted);
    guideChange.current = changeKey;
    setGuideStarted(true);
    if (!narrow && !guideStarted)
      beforeGuide.current = { settingsOpen, leftClosed, changesBeside, manual };
    // The view with No code and Code comes into view for the tour's stops in it.
    if (wanted === "nocode" && !narrow) workIn("nocode");
    // Floating, Smith's panel opens for his lines, and the window he left comes on screen for its
    // stop.
    setPanelOpen(true);
    if (floating) workIn("changes");
    setGuiding(true);
  };
  // Smith says the stops in his thread when he is on the screen (smith-first.md §7); a phone, or
  // an arrangement without him, shows the cards.
  const [guideLine, setGuideLine] = useState<GuideLine>();
  // The lit place of the guide's stop, which the floating panel moves off (smith-first.md §12.3).
  const [lit, setLit] = useState<{ anchor: string; box: DOMRect }>();
  const skipGuide = useRef<() => void>(null);
  const pauseGuide = () => {
    setGuiding(false);
    setGuideUndoes(false);
    setGuideLine(undefined);
    setLit(undefined);
  };
  // Every way into Look: the panel, or, with no readable look file, what is wrong (T4298).
  const openLook = () => {
    clearHint();
    pauseGuide();
    showWindow("preview");
    if (spec.ux) setLookOpen(true);
    // An app without a look file of its own has no Look panel: the look editor opens on its own.
    else if (project)
      setEditingLook({
        project,
        path: keptPage(),
        standalone: true,
        fromLook: {
          session: new LookSession(
            { values: {}, revision: project.revision ?? "" },
            (change, revision, keepNewerLook) =>
              api.undoThemeChoice(change, revision, project.lookProject ?? "", keepNewerLook),
          ),
        },
      });
  };
  const endGuide = (completed = true) => {
    if (completed) {
      finishOnboarding("guide", projectKey);
      setGuideFinished(projectKey);
      setGuided(true);
    }
    pauseGuide();
    setGuideStarted(false);
    if (beforeGuide.current) {
      setSettingsOpen(beforeGuide.current.settingsOpen);
      setLeftClosed(beforeGuide.current.leftClosed);
      setChangesBeside(beforeGuide.current.changesBeside);
      setManual(beforeGuide.current.manual);
    }
    beforeGuide.current = undefined;
    if (narrow) showWindow("smith");
  };
  // Its Undo is done, or its question was answered no: changes from here on are not the tour's.
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked when the work or the question ends
  useEffect(() => {
    if (!busy && !pending) setGuideUndoes(false);
  }, [busy, pending]);
  // Close before an editor's click is handled, keeping Guide mounted with its current stop.
  // Programmatic focus during a tour is not editing; Tab into a control or typing is.
  // biome-ignore lint/correctness/useExhaustiveDependencies: listeners live only during the active tour
  useEffect(() => {
    if (!guiding) return;
    let tabbing = false;
    const interact = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key === "Tab") {
        tabbing = true;
        return;
      }
      if (event.type === "focusin" && !tabbing) return;
      tabbing = false;
      const target = event.target instanceof Element ? event.target : undefined;
      if (!target || target.closest("[data-guide-card]")) return;
      const manual = target.closest(
        '[data-window="manual"], [data-window="nocode"], [data-window="code"]',
      );
      const editable = target.closest(
        'input, textarea, select, [contenteditable="true"], [role="textbox"]',
      );
      const activate =
        event instanceof KeyboardEvent && (event.key === "Enter" || event.key === " ");
      if (manual && (event.type === "pointerdown" || editable || activate)) pauseGuide();
    };
    document.addEventListener("pointerdown", interact, true);
    document.addEventListener("keydown", interact, true);
    document.addEventListener("focusin", interact, true);
    return () => {
      document.removeEventListener("pointerdown", interact, true);
      document.removeEventListener("keydown", interact, true);
      document.removeEventListener("focusin", interact, true);
    };
  }, [guiding]);
  // The visible error and the guide never share a frame. A committed change also ends the tour's turn.
  // biome-ignore lint/correctness/useExhaustiveDependencies: pause only when the blocking state changes
  useEffect(() => {
    if (!guiding) return;
    const its = guideDemo.current || guideUndoes;
    if (guideBlocked || (!its && changeKey !== guideChange.current)) pauseGuide();
    else if (its) guideChange.current = changeKey;
  }, [guiding, guideBlocked, changeKey]);
  // On a phone too: the guide switches to a stop's window and says it at the window's foot.
  const smithSays = narrow || floating || slotOf("smith") !== undefined;
  // What the draft assumed (smith-first.md §4), kept from the making for Smith to ask at its
  // part, for the browser tab's session.
  // Kept with the app's name: another app opened in the same tab has its own.
  const app = project?.name;
  const [smithAsks, setSmithAsks] = useState(readSmithAsks);
  const assumptions = smithAsks && smithAsks.app === app ? smithAsks.assumptions : NOTHING_ASKED;
  const keepSmithAsks = (next: SmithAsks) => {
    setSmithAsks(next);
    try {
      sessionStorage.setItem("smithable:assumptions", JSON.stringify(next));
    } catch {}
  };
  const madeAssumptions = project?.making?.assumptions;
  // biome-ignore lint/correctness/useExhaustiveDependencies: kept when a making gives them
  useEffect(() => {
    if (app !== undefined && madeAssumptions?.length)
      keepSmithAsks({ app, assumptions: madeAssumptions });
  }, [madeAssumptions]);
  const speechInput = useRef<SpeechInput | undefined>(undefined);
  const sharedDraft = useRef<AskDraft | undefined>(undefined);
  const draftKey = askDraftKey(welcomeOriginProject, project?.name ?? "", making);
  const speechPaused = Boolean(
    guiding ||
      making ||
      welcome.pending ||
      initialLook ||
      pickingLook ||
      (welcome.lookFirst &&
        firstVisit &&
        !guided &&
        welcomeInputPaused({ overlaid, walking, presented, guideStarted })),
  );
  const audio = useSpeech(
    project?.speech ?? [],
    (text) => speechInput.current?.final(text),
    (heard) => speechInput.current?.end(heard),
    speechPaused,
    welcome.visible,
    (heard) => speechInput.current?.interim(heard),
  );
  const identity = project?.lookProject ?? projectKey;
  const previousProject = useRef<{
    identity: string;
    app: string | undefined;
    location: string;
    draftKey: string;
    makingSince: string | undefined;
  }>(undefined);
  const previous = previousProject.current;
  const arrival = arrivingBuild.current;
  const expectedArrival = Boolean(
    project &&
      !making &&
      arrival &&
      previous?.makingSince === arrival.since &&
      previous.location === arrival.location &&
      welcomeOriginProject === arrival.location,
  );
  const draftFrom = expectedArrival ? previous?.draftKey : undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a transition between projects, not a change to the live speech object
  useLayoutEffect(() => {
    const previous = previousProject.current;
    previousProject.current = {
      identity,
      app,
      location: welcomeOriginProject,
      draftKey,
      makingSince,
    };
    if (!previous?.identity) return;
    if (expectedArrival && draftFrom) {
      if (welcomeInMaking && welcomeInMaking.since === previous.makingSince)
        setWelcomeInMaking({ ...welcomeInMaking, ready: welcomeKey });
      arrivingBuild.current = undefined;
      const text =
        sharedDraft.current?.key === draftFrom ? sharedDraft.current.text : readAskDraft(draftFrom);
      sharedDraft.current = {
        key: draftKey,
        text,
        ...(sharedDraft.current?.key === draftFrom && sharedDraft.current.heard
          ? { heard: sharedDraft.current.heard }
          : {}),
      };
      keepAskDraft(draftKey, text);
      keepAskDraft(draftFrom, "");
      // The draft's questions came under the name of the app it replaces.
      if (app !== undefined && smithAsks && smithAsks.app === previous.app)
        keepSmithAsks({ ...smithAsks, app });
      return;
    }
    if (previous.identity === identity && Boolean(previous.makingSince) === making) return;
    arrivingBuild.current = undefined;
    audio.stopSpeaking();
    audio.endCall();
    audio.stopListening();
  }, [identity, welcomeOriginProject, draftKey, makingSince, making, expectedArrival, draftFrom]);

  const studioQuestion = useStudioQuestion({
    app: project?.name,
    spec: project?.files.spec,
    auth: project?.files.auth,
    content: project?.files.content,
    ready:
      !project?.making &&
      !welcome.pending &&
      !guideOff() &&
      !overlaid &&
      !guiding &&
      !firstVisit &&
      !initialLook &&
      !pickingLook,
    onUseZone: async (timezone) => (await run("setApp", { timezone })) !== false,
    onChooseZone: () => {
      nocodePlace({ sub: "behavior" });
      if (narrow) showWindow("nocode");
      else workIn("nocode");
    },
    onSetAdmins: async (admins) => (await run("setAdmins", { admins })) !== false,
    onOpenFirm: () => {
      setPartToOpen({ file: "smithable.content.yml", path: ["business"] });
      if (narrow) showWindow("nocode");
      else workIn("nocode");
    },
  });
  const questionWaiting =
    Boolean(studioQuestion) &&
    (floating
      ? !panelOpen
      : narrow
        ? !phoneSmithSheet &&
          (phoneWindow !== "smith" || (phone.changesUnderSmith && phoneSub !== "smith"))
        : slotOf("smith") === undefined);
  const show = usePresentation(briefParts, assumptions, layer === "overlay");
  useEffect(() => {
    if (
      !lookWasKept ||
      pickingLook ||
      editingLook ||
      overlaid ||
      (firstVisit && (!presented || guiding || !guideStarted))
    )
      return;
    setLookWasKept(false);
    reveal("look-kept");
  }, [
    lookWasKept,
    pickingLook,
    editingLook,
    overlaid,
    firstVisit,
    presented,
    guiding,
    guideStarted,
    reveal,
  ]);
  const decided = useRef<string>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the app is read
  useEffect(() => {
    if (
      !firstVisit ||
      welcome.pending ||
      (welcome.lookFirst && initialLook) ||
      pickingLook ||
      decided.current === projectKey ||
      !spec.ir
    )
      return;
    decided.current = projectKey;
    if (!briefParts.length || seenOnboarding("welcome", projectKey))
      return setPresented(projectKey);
    setLayer("overlay");
    show.start();
  }, [
    firstVisit,
    welcome.pending,
    welcome.lookFirst,
    initialLook,
    spec.ir,
    pickingLook,
    projectKey,
  ]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once the preview is up, the overlay is closed and Smith's walk is over
  useEffect(() => {
    if (
      welcome.pending ||
      !firstVisit ||
      !previewUp ||
      !presented ||
      walking ||
      initialLook ||
      pickingLook
    )
      return;
    // After Smith's walk the guide starts in Behavior (Johan, 2026-12-05; T3184).
    if (walked.current) {
      walked.current = false;
      nocodePlace({ sub: "behavior" });
    }
    startGuide();
  }, [welcome.pending, firstVisit, previewUp, presented, walking, initialLook, pickingLook]);
  // The preview running behind: said with the next part.
  // biome-ignore lint/correctness/useExhaustiveDependencies: when it starts to run
  useEffect(() => {
    if (previewRuns && layer === "overlay") show.markRuns();
  }, [previewRuns]);
  // Closing: the parts not said are not said; the thread moves to Smith's place while the
  // backdrop lifts.
  // Show me the app (or Enter on the last part) walks through the preview after; Skip does not.
  const closeOverlay = (walkAfter = false) => {
    if (layer !== "overlay") return;
    // With no preview there is nothing to walk through.
    walkWanted.current = walkAfter && previewRuns && !narrow;
    if (project) finishOnboarding("welcome", projectKey);
    show.stop();
    setPanelOpen(true);
    setLayer("closing");
  };
  // A failure behind the overlay closes it to Studio, with the failure's own notice; a change
  // refused (an answer to a question) is Smith's to say on the overlay.
  // biome-ignore lint/correctness/useExhaustiveDependencies: when a failure is said
  useEffect(() => {
    if ((message?.failure || message?.notice) && layer === "overlay") closeOverlay();
  }, [message]);
  // Where the closing takes the thread: the panel's place, or the left window docked.
  const dockedAt = () => {
    const box = document.querySelector("[data-smith-dock]")?.getBoundingClientRect();
    return box && box.width > 0
      ? { top: box.top, left: box.left, width: box.width, height: box.height }
      : undefined;
  };
  // After the guide, the floating panel folds into his face when nothing happens in it a while.
  const dock = () => {
    setSmithHidden(false);
    setLeftClosed(false);
    setSmithAt("docked");
  };
  const undock = () => {
    setPanelOpen(true);
    setSmithAt("floating");
    setLeftClosed(true);
  };

  // The guide keeps the change as offered and acts on Studio as it is when the steps run.
  const live = useRef({ run, undo, workIn, nocodePlace, showWindow, narrow });
  live.current = { run, undo, workIn, nocodePlace, showWindow, narrow };
  // The walk's end, run out or stopped: the look picker or the guide comes next (T3184).
  const endWalk = () => {
    setWalkAt(undefined);
    walked.current = true;
  };
  // A new app's preview signs in as it starts: until then it shows the sign-in page at every stop,
  // whatever he says it is (T3212). One that does not get past it has no pages to walk through.
  const [walkReady, setWalkReady] = useState(false);
  const previewNow = useRef(previewIs);
  previewNow.current = previewIs;
  const walkWait = useRef<ReturnType<typeof waitForPreview>>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each walk
  useEffect(() => {
    if (!walking) return setWalkReady(false);
    const wait = waitForPreview(() =>
      previewSettled(previewNow.current) ? setWalkReady(true) : endWalk(),
    );
    walkWait.current = wait;
    return wait.stop;
  }, [walking]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a walk that starts hears where it is
  useEffect(() => walkWait.current?.heard(previewIs), [walking, previewIs]);
  // Each stop once the preview is up: the preview opens its page, and the walk goes on when his
  // line has been said and has had time to be read.
  const stay = useRef<ReturnType<typeof stayAt>>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each stop once
  useEffect(() => {
    if (walkAt === undefined || !previewUp || !walkReady) return;
    const stop = walkStops[walkAt];
    if (!stop) return endWalk();
    if (slotOf("preview") === undefined) workIn("preview");
    setGo((previous) => ({ path: stop.path, key: (previous?.key ?? 0) + 1 }));
    const here = stayAt(stop.text, () => setWalkAt((at) => (at === undefined ? at : at + 1)));
    stay.current = here;
    return here.stop;
  }, [walkAt, previewUp, walkReady]);
  // Its line's time starts once the preview shows its page, not
  // while that is still loading: a slow page was passed before it showed (T4520).
  // biome-ignore lint/correctness/useExhaustiveDependencies: each stop, and each page the preview reports
  useEffect(() => {
    const stop = walkAt === undefined ? undefined : walkStops[walkAt];
    if (!stop || previewIs.path === undefined) return;
    const pathOf = (path: string) => new URL(path, "http://preview").pathname;
    if (pathOf(previewIs.path) === pathOf(stop.path)) stay.current?.shown();
  }, [walkAt, previewUp, walkReady, previewIs]);
  // A stop that starts hears too of a voice that is speaking already.
  // biome-ignore lint/correctness/useExhaustiveDependencies: each stop, and each change of the voice
  useEffect(
    () => stay.current?.voice(Boolean(audio?.speaking)),
    [walkAt, previewUp, walkReady, audio?.speaking],
  );
  // With Smith's panel closed or folded there is no line to see or hear: the walk is over (T3212).
  const smithOpen = smithSays && (!floating || panelOpen);
  // biome-ignore lint/correctness/useExhaustiveDependencies: when his panel goes
  useEffect(() => {
    if (walking && previewUp && !smithOpen) endWalk();
  }, [walking, previewUp, smithOpen]);
  // Any act of the person stops the walk: a click or a key in Studio (not on the walk's line or
  // Smith's voice), or a click into the preview, which takes the focus from Studio (a link or a
  // key there needs that focus first). The preview's own reports of where it is are not used:
  // the walk's navigation and the app's redirects report pages too.
  // biome-ignore lint/correctness/useExhaustiveDependencies: listeners live only during the walk
  useEffect(() => {
    if (!walking) return;
    const act = (event: Event) => {
      const target = event.target instanceof Element ? event.target : undefined;
      if (!target?.closest("[data-walk-card], [data-sound]")) endWalk();
    };
    // The focus reaches the preview's frame just after the blur, not always during it.
    let late: ReturnType<typeof setTimeout> | undefined;
    const left = () => {
      clearTimeout(late);
      late = setTimeout(() => {
        if (document.activeElement instanceof HTMLIFrameElement) endWalk();
      }, 0);
    };
    document.addEventListener("pointerdown", act, true);
    document.addEventListener("keydown", act, true);
    window.addEventListener("blur", left);
    return () => {
      clearTimeout(late);
      document.removeEventListener("pointerdown", act, true);
      document.removeEventListener("keydown", act, true);
      window.removeEventListener("blur", left);
    };
  }, [walking]);
  // A preview that stops running ends the walk: there is nothing to show (the guide waits too).
  // biome-ignore lint/correctness/useExhaustiveDependencies: when the preview stops
  useEffect(() => {
    if (walking && !previewRuns) endWalk();
  }, [walking, previewRuns]);
  const walkStop = walkAt === undefined || !previewUp || !walkReady ? undefined : walkStops[walkAt];
  const walkLine: WalkLine | undefined =
    walkStop && walkAt !== undefined
      ? {
          text: walkStop.text,
          at: walkAt,
          count: walkStops.length,
          chips: [
            {
              label: walkStops[walkAt + 1] ? `See ${walkStops[walkAt + 1]?.name}` : "Open Behavior",
              main: true,
              act: () => setWalkAt(walkAt + 1),
            },
            { label: "Stop", act: endWalk },
          ],
        }
      : undefined;
  // Changes opened from Smith's answer (ask-flows.md §8): at a line, or at the top.
  const showChanges = (id?: string) => {
    const at = id ?? project?.trace[0]?.id;
    if (at) setChangesAt({ id: at, at: Date.now() });
    pauseGuide();
    setChangesView("details");
  };
  const ideas = useIdeas({
    identity,
    change: project?.trace[0]?.id,
    run,
    taken:
      !project ||
      guideBlocked ||
      guiding ||
      busy ||
      checkingRuntime ||
      Boolean(old || fixLine || feedback !== undefined || project.beta?.limit) ||
      project.beta?.release?.staging === "failed" ||
      document.querySelector("dialog[open]") !== null,
  });
  if (!project)
    return (
      <Opening
        unread={unread}
        again={() => {
          setUnread(undefined);
          void refresh();
        }}
      />
    );
  const button = selectedButton(selectedPart, spec);
  const navigation = selectedNavigation(selectedPart, spec, project.files.ux ?? "");
  const section = selectedSection(selectedPart, spec, project.ownThemes);
  const selectionAnchor = selectedPart?.anchor;
  const previewFrame = () =>
    previewBox?.querySelector<HTMLIFrameElement>('iframe[title="App preview"]');
  const selectionFrame = selectionAnchor && previewFrame()?.getBoundingClientRect();
  const within = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
  // A section's form goes beside its box on the screen, never joined to it by a line.
  const sectionPosition =
    section && selectionAnchor && selectionFrame
      ? beside(
          {
            // What shows of it: a section scrolled partly out of the preview counts only inside it.
            left: within(
              selectionFrame.left + selectionAnchor.left,
              selectionFrame.left,
              selectionFrame.right,
            ),
            right: within(
              selectionFrame.left + selectionAnchor.right,
              selectionFrame.left,
              selectionFrame.right,
            ),
            top: within(
              selectionFrame.top + selectionAnchor.top,
              selectionFrame.top,
              selectionFrame.bottom,
            ),
            bottom: within(
              selectionFrame.top + selectionAnchor.bottom,
              selectionFrame.top,
              selectionFrame.bottom,
            ),
          },
          { width: window.innerWidth, height: window.innerHeight, top: 64 },
          SECTION_FORM_WIDTH,
          sectionHeight,
        )
      : undefined;
  const selectionPosition =
    selectionAnchor &&
    selectionFrame &&
    [selectionAnchor.left, selectionAnchor.right, selectionAnchor.top].every(Number.isFinite)
      ? {
          left: Math.max(
            12,
            Math.min(window.innerWidth - 344, selectionFrame.left + selectionAnchor.right + 12),
          ),
          top: Math.max(
            64,
            Math.min(window.innerHeight - 260, selectionFrame.top + selectionAnchor.top),
          ),
        }
      : { right: 12, top: 64 };
  // Smith's thread, wherever it is: on the overlay, in the floating panel, or in a window.
  const layerOn = !project.making && (overlaid || floating);
  const smith = (stage: "overlay" | "panel" | "window") => (
    <div data-guide="change" className="flex h-full min-h-0 flex-col">
      {smithVisible && stage !== "overlay" && button && (
        <div
          ref={setSelectionHost}
          className="max-h-[50vh] shrink-0 overflow-auto border-b border-line"
        />
      )}
      <Ask
        key={identity}
        {...(project.ai ? { ai: project.ai } : {})}
        {...(project.aiUnread ? { aiUnread: project.aiUnread } : {})}
        {...(project.aiEu ? { aiEu: true } : {})}
        {...(project.aiPrivacy ? { aiPrivacy: project.aiPrivacy } : {})}
        stage={stage}
        show={show}
        previewRuns={previewRuns}
        previewStuck={previewStuck}
        onClose={() => closeOverlay(true)}
        peopleRunning={people?.running}
        guiding={guiding && !guideBlocked}
        onSkipGuide={() => {
          if (skipGuide.current) skipGuide.current();
          else endGuide();
        }}
        guide={
          guiding && !guideBlocked && guideInSmith && (!narrow || phoneWindow === "smith")
            ? guideLine
            : undefined
        }
        {...(walkLine && guideInSmith ? { walk: walkLine } : {})}
        assumptions={assumptions}
        improvements={project.improvements}
        {...(project.beta ? { beta: project.beta } : {})}
        words={words}
        showMe={(operation) => {
          const path = whereShows(operation, spec.ir);
          if (!path) return undefined;
          return () => {
            openPreviewWindow();
            setGo((previous) => ({ path, key: (previous?.key ?? 0) + 1 }));
          };
        }}
        waiting={project.waiting}
        selection={selectedPart?.concept}
        place={(() => {
          // The section selected, else the page the preview shows: where a style rule may apply.
          const section = /^section:([^.]+)\.([^@][^.]*)$/.exec(selectedPart?.concept ?? "");
          if (section) return { page: section[1], section: section[2] };
          const page = spec.ir && pageForPreviewPath(spec.ir, keptPage());
          return page ? { page } : {};
        })()}
        onStyle={(style, request) => {
          openPreviewWindow();
          setStyleShown({ style, request });
        }}
        onLook={() => openLook()}
        trace={project.trace}
        onShowChanges={showChanges}
        onFeedback={setFeedback}
        speech={audio}
        speechInput={speechInput}
        speechPaused={speechPaused}
        asked={asked}
        onAsked={(put) => {
          if (!put) setAskedLine(asked);
          setAsked(undefined);
        }}
        introduced={welcome.lookFirst}
        sharedDraft={sharedDraft}
        draftKey={draftKey}
        draftFrom={draftFrom}
        // A milestone named or an undo from Smith: the windows read the history again.
        onDone={() => void refresh()}
        onChangeApplied={() => reveal("change-applied")}
        onBeginChange={pauseGuide}
        studioQuestion={studioQuestion}
        questionVisible={stage === "overlay" || smithVisible}
        // A sandbox's guest is not the app's owner.
        {...(project.beta?.until ? {} : { ideas })}
        ready={{
          sections,
          parts,
          appName: project.name,
          notes: (spec.diagnostics ?? []).filter((d) => d.severity === "note"),
          ...(project.home ? { home: project.home } : {}),
          ...(project.beta?.data ? { data: project.beta.data } : {}),
          ...(project.beta?.aup ? { aup: project.beta.aup } : {}),
          apply: (op, args) => void run(op, args),
        }}
      />
    </div>
  );
  // The floating panel's side for the guide's stop: off its place, or folded for it.
  const side =
    guiding && !narrow
      ? sideFor(lit?.anchor, lit?.box, window.innerWidth, window.innerHeight, over)
      : "right";
  const smithVisible =
    making || lookAlone
      ? false
      : floating
        ? panelOpen && side !== "fold"
        : narrow
          ? phoneSmithSheet ||
            (phoneWindow === "smith" && (!phone.changesUnderSmith || phoneSub === "smith"))
          : slotOf("smith") !== undefined;
  const onCall = Boolean(audio && audio.call !== "idle");
  const listening = audio.listening || (audio.call === "active" && !speechPaused);
  const speakingHidden = !smithVisible && Boolean(audio?.speaking);
  const audioHidden = !smithVisible && (onCall || listening || speakingHidden);
  const hideSmith = () => {
    if (floating) setPanelOpen(false);
    else if (narrow) showWindow("preview");
    else setSmithHidden(true);
    hint.reveal("smith-hidden");
  };
  // "Need a hand? Ask Smith" beside the folded face (T3980): due once the first look and the guide
  // are over and nothing else has the person's attention.
  const smithHintDue = smithHintEligible({
    folded: !smithVisible,
    making,
    busy: busy || Boolean(pending),
    welcome: welcome.pending,
    guideDone: guideIsDone({
      off: guideOff(),
      finished: guideFinished,
      project: projectKey,
      stored: seenOnboarding("guide", projectKey),
    }),
    guiding,
    guideStarted,
    // The picker is off with the guide (?guide=off), which is a look skipped.
    lookDone:
      guideOff() ||
      seenOnboarding("look", projectKey) ||
      lookFinished === projectKey ||
      !(project?.asMade && project.lookProject && project.revision && spec.ux),
    looking: Boolean(pickingLook || editingLook),
    walking,
    overlaid,
    dialog: Boolean(
      feedback !== undefined ||
        reporting ||
        troubleshooting ||
        outbox ||
        peopleOpen ||
        labOpen ||
        whichAiOpen ||
        help ||
        versionApply ||
        releaseView,
    ),
    question: Boolean(studioQuestion) || questionWaiting,
  });
  const toggleSmith = () => {
    if (smithVisible) {
      hideSmith();
      return;
    }
    if (smithHintDue) setSmithHintSpent(projectKey);
    hint.dismiss("smith-hidden");
    if (floating) {
      setPanelOpen(true);
      setSmithAsked((n) => n + 1);
    } else if (narrow) {
      setPhoneSub("smith");
      showWindow("preview");
      setPhoneSmithSheet(true);
    } else {
      workIn("smith");
    }
  };
  const guideInSmith = smithSays && (!floating || (panelOpen && side !== "fold"));
  // Smith comes into view once for offered words, when the app is there to be worked on.
  showAsked.current = () => {
    if (asked === undefined || askedShown.current) return;
    if (making || welcome.pending || overlaid) return;
    askedShown.current = true;
    if (!smithVisible) toggleSmith();
  };
  // One change shown three ways after "Ask me" (smith-first.md §12.5): a notes field on the first
  // kind of record without one, by Smith, then by hand and in the text, kept or undone.
  const bare = spec.ir?.models.find((m) => !m.fields.some((f) => f.name === "notes"));
  const showing: ShownChange | undefined = bare && {
    label: spec.content?.models?.[bare.name]?.label ?? humanize(bare.name),
    apply: async () => {
      const now = live.current;
      guideDemo.current = true;
      try {
        if (
          !(await now.run(
            "addField",
            { model: bare.name, field: "notes", type: "text" },
            false,
            undefined,
            undefined,
            { fromGuide: true },
          ))
        )
          return false;
      } finally {
        guideDemo.current = false;
      }
      const form = spec.ir?.pages.find(
        (p) => p.pattern.kind === "crud" && p.pattern.model === bare.name,
      );
      if (form) setGo((g) => ({ path: `${form.route}/new`, key: (g?.key ?? 0) + 1 }));
      if (now.narrow) now.showWindow("preview");
      return true;
    },
    byHand: () => {
      const now = live.current;
      now.nocodePlace({ sub: "behavior" });
      if (now.narrow) now.showWindow("nocode");
      else now.workIn("nocode");
      // Once No code is on screen to hear it.
      setTimeout(
        () => window.dispatchEvent(new CustomEvent(OPEN_PART, { detail: `model:${bare.name}` })),
        150,
      );
    },
    // With Code mode off the change is shown by Smith and by hand only (T2407).
    ...(codeMode && {
      inCode: () =>
        window.dispatchEvent(
          new CustomEvent(SHOW_CODE, {
            detail: { file: "smithable.yml", path: `models.${bare.name}.fields.notes` },
          }),
        ),
    }),
    end: (keep) => {
      const now = live.current;
      if (!keep) {
        setGuideUndoes(true);
        guideDemo.current = true;
        void now.undo().finally(() => {
          guideDemo.current = false;
        });
      }
      // The completed tour restores the layout after the remaining top-bar stops.
      setManual("nocode");
      if (now.narrow) now.showWindow("preview");
    },
    places: {
      smith: '[data-guide="preview"]',
      byHand: `[data-path='${JSON.stringify(["models", bare.name, "fields", "notes"])}']`,
      code: '[data-guide="files"]',
    },
  };
  const presentAgain = () => {
    show.start();
    if (narrow) showWindow("smith");
    else workIn("smith");
  };
  // Look opens on the left, or on the right when Smith is docked as the left window.
  const lookRight = !narrow && !floating && slotOf("smith") === 0;
  const hintsPaused = Boolean(
    welcome.pending ||
      (welcome.lookFirst && ((!guided && firstVisit) || overlaid || pickingLook || guiding)),
  );
  const shownHint = hintsPaused ? undefined : hint.active;
  const hintAt = (at: Hint | readonly Hint[]) => (
    <StudioHint at={at} active={shownHint} dismiss={hint.dismiss} />
  );
  const publishHint = shownHint === "publish-opened" ? hintAt("publish-opened") : undefined;
  const lookAction = project.lookProject && (
    <ToolbarButton
      label="Look"
      hint={!narrow ? hintAt("look-kept") : undefined}
      text={narrow}
      pressed={lookOpen}
      disabled={!lookOpen && (busy || Boolean(pickingLook) || !spec.plugins)}
      onClick={() => {
        if (lookOpen) return closeLookFromToolbar.current?.();
        hint.dismiss("look-kept");
        openLook();
      }}
    >
      <path d="M12 3a9 9 0 1 0 0 18c.9 0 1.5-.7 1.5-1.5 0-.4-.1-.7-.4-1-.2-.3-.4-.6-.4-1 0-.8.7-1.5 1.5-1.5H16a5 5 0 0 0 5-5c0-4.4-4-8-9-8Z" />
      <path d="M7.5 11.5h.01M10 7.5h.01M15 7.5h.01" strokeWidth="2.6" />
    </ToolbarButton>
  );
  const reviewCount = release.review
    ? needsLook(release.review, { hosted: Boolean(project.home) })
    : undefined;
  const reviewLabel = release.error
    ? "Review (unavailable)"
    : reviewCount === undefined
      ? "Review (reading…)"
      : reviewCount
        ? `Review (${reviewCount} open ${reviewCount === 1 ? "item" : "items"})`
        : "Review";
  const releaseStep = trustedRelease(project.beta?.release, project.home);
  const openPreviewWindow = () => (narrow ? showWindow("preview") : workIn("preview"));
  const openSettings = () => {
    if (narrow ? phoneWindow === "manual" : settingsOpen) {
      clearHint();
      if (narrow) showWindow("preview");
      else setSettingsOpen(false);
      return;
    }
    if (narrow) showWindow("nocode");
    else workIn("nocode");
    reveal("settings-opened");
  };
  const changeTrace = () => (
    <div data-guide="changes" className="min-h-0 flex-1 overflow-auto">
      <Trace
        entries={project.trace}
        words={words}
        plugins={spec.plugins}
        onUndo={(ids) => void undoChanges(ids)}
        onSee={
          project.oldVersions
            ? (id) => {
                const entry = project.trace.find((item) => item.id === id);
                if (entry) void seeVersion(entry);
              }
            : undefined
        }
        {...(changesAt ? { openAt: changesAt } : {})}
        onMilestone={async (id, name) => {
          const named = await api
            .milestone(id, name)
            .catch((e: Error) => ({ ok: false, output: e.message }));
          if (!named.ok) setMessage({ ok: false, text: plainRefusal(named) });
          await refresh();
        }}
      />
    </div>
  );
  const helpAction = (
    <ToolbarButton label="Help" pressed={help} onClick={() => setHelp(!help)} text={narrow}>
      <circle cx="12" cy="12" r="9" />
      <path d="M9 9a3 3 0 0 1 6 0c0 2-3 2-3 4m0 3h.01" />
    </ToolbarButton>
  );
  const settingsAction = (
    <ToolbarButton
      label="All settings"
      hint={!narrow ? hintAt("selection") : undefined}
      pressed={slotOf(manual) !== undefined}
      disabled={lookAlone}
      onClick={openSettings}
      text={narrow}
    >
      <path d="M4 6h16M4 12h16M4 18h16M8 4v4M16 10v4M10 16v4" />
    </ToolbarButton>
  );
  const workspace = (
    <CodeModeContext.Provider value={codeMode}>
      <div className={cx("h-full", motion && "motion")}>
        {mediaOpen && (
          <OnLatest load={refreshLook}>
            <PhotoLibrary
              close={() => setMediaOpen(false)}
              places={mediaPlaces({ content: project?.files.content })}
              // A use opens its section's form, as a click on the section in the preview does (T1818).
              show={([, page, name, ...rest]) => {
                const concept = `section:${page}.${name}`;
                // Remove the library's inert layer before asking about an editor underneath it.
                afterMediaClose.current = () =>
                  changeSelection(() => {
                    setSelectedPart({
                      type: "select",
                      concept,
                      // The section's own picture opens at its picture; an item's or a video's at the form.
                      part: rest.length === 1 ? "picture" : null,
                      page: page ?? null,
                      columns: null,
                    });
                    reselectInPreview(concept);
                    reveal("selection");
                  });
                setMediaOpen(false);
              }}
            />
          </OnLatest>
        )}
        {/* Behind the overlay Studio loads as ever, taking no click or key (smith-first.md §12.1). */}
        <div
          inert={overlaid || undefined}
          className={cx("flex h-full flex-col", pickingLook && "first-look-workspace")}
        >
          <Toolbar
            project={project}
            rowPan={rowPan}
            busy={busy}
            narrow={narrow}
            setAddressHost={setAddressHost}
            undo={undo}
            redo={redo}
            selecting={selecting}
            shiftSelect={shiftSelect}
            openPreviewWindow={openPreviewWindow}
            stopSelecting={stopSelecting}
            setSelecting={setSelecting}
            previewFrame={previewFrame}
            settingsAction={settingsAction}
            lookAction={lookAction}
            helpAction={helpAction}
            reviewLabel={reviewLabel}
            reviewCount={reviewCount}
            closeRelease={closeRelease}
            release={release}
            setReleaseView={setReleaseView}
            checkingPublish={checkingPublish}
            checkPublish={checkPublish}
            hintAt={hintAt}
            phone={phone}
            setPhone={setPhone}
            setPeopleOpen={setPeopleOpen}
            people={people}
            setLabOpen={setLabOpen}
            setFeedback={setFeedback}
            smithFace={smithFace}
            questionWaiting={questionWaiting}
            audioHidden={audioHidden}
            smithVisible={smithVisible}
            lookAlone={lookAlone}
            toggleSmith={toggleSmith}
            speakingHidden={speakingHidden}
            guiding={guiding}
            onCall={onCall}
            audio={audio}
            listening={listening}
            hint={{ active: shownHint, dismiss: hint.dismiss }}
            foldedHint={
              <SmithHint
                key={projectKey}
                project={projectKey}
                eligible={smithHintDue}
                opened={smithHintSpent === projectKey}
                onOpen={toggleSmith}
              />
            }
            changesView={changesView}
            setChangesView={setChangesView}
            pauseGuide={pauseGuide}
            setOutbox={setOutbox}
            setMediaOpen={setMediaOpen}
          />
          {help && (
            <StudioHelp
              narrow={narrow}
              onClose={() => setHelp(false)}
              {...(!guideOff() && {
                onGuide: () => {
                  setHelp(false);
                  startGuide();
                },
              })}
              {...(!guideOff() &&
                parts.length > 0 && {
                  onPresent: () => {
                    setHelp(false);
                    presentAgain();
                  },
                })}
              onResetHints={() => {
                hint.reset();
                setHelp(false);
              }}
              onFeedback={() => {
                setHelp(false);
                setFeedback("");
              }}
            />
          )}
          {changesView && (
            <StudioOverlay
              name="changes"
              title="Changes"
              narrow={narrow}
              onClose={() => setChangesView(undefined)}
            >
              <OnLatest
                load={refreshLook}
                waiting={<p className="p-3 text-sm text-quiet">Reading…</p>}
              >
                {changesView === "history" ? (
                  <VersionHistory
                    entries={project.trace}
                    words={words}
                    onSee={project.oldVersions ? (entry) => void seeVersion(entry) : undefined}
                    onApply={
                      project.oldVersions && project.revision
                        ? (entry) => {
                            if (project.revision) void checkVersion(entry.id, project.revision);
                          }
                        : undefined
                    }
                  />
                ) : (
                  changeTrace()
                )}
              </OnLatest>
              {project.trace.length > 0 && (
                <div className="sticky bottom-0 border-t border-line bg-panel px-2 py-1">
                  <Button
                    variant="ghost"
                    onClick={() =>
                      changesView === "history" ? showChanges() : setChangesView("history")
                    }
                  >
                    {changesView === "history" ? "Change details" : "Version history"}
                  </Button>
                </div>
              )}
            </StudioOverlay>
          )}
          {fixLine && (
            <p
              role="status"
              className="border-b border-line bg-accent-soft px-4 py-1.5 text-xs whitespace-pre-wrap"
            >
              {manual === "code" ? (fixLine.code ?? fixLine.text) : fixLine.text}
            </p>
          )}
          {askedLine && (
            <p role="status" className="border-b border-line bg-accent-soft px-4 py-1.5 text-xs">
              Your own words are in Smith's box, so this was not put there: “{askedLine}”{" "}
              <button type="button" className="underline" onClick={() => setAskedLine(undefined)}>
                Close
              </button>
            </p>
          )}
          {wakingNow && (
            // A hosted workspace waking (B 58): a bar that goes by itself once it answers.
            <div role="status" className="border-b border-line bg-accent-soft px-4 py-1.5 text-xs">
              <div className="mb-1 h-1 overflow-hidden rounded bg-panel">
                <div className="h-full w-1/3 animate-pulse rounded bg-accent" />
              </div>
              {wakingNow === "busy"
                ? "Every workspace is busy; yours starts as soon as one is free."
                : wakingNow === "preparing"
                  ? "Your workspace is starting; its packages are installed first, which takes about half a minute."
                  : "Your workspace is starting…"}
            </div>
          )}
          {validationErrors.length > 0 && (
            <ValidationNotice
              diagnostics={validationErrors}
              refused={messageErrors.length > 0}
              code={manual === "code"}
              onDismiss={messageErrors.length ? () => setMessage(undefined) : undefined}
              onOpen={(diagnostic) => {
                if (!diagnostic.plain?.path.length) return;
                pauseGuide();
                setPartToOpen({ file: diagnostic.file, path: diagnostic.plain.path });
                if (narrow) showWindow("nocode");
                else workIn("nocode");
              }}
            />
          )}
          {project.lookProject &&
            project.revision &&
            !project.making &&
            spec.ux?.pictures?.style === "ink-wash" && (
              <InkWashNotice
                key={project.revision}
                project={project.lookProject}
                revision={project.revision}
                onApplied={() => void refresh()}
              />
            )}
          {(message || pending) &&
            (!validationErrors.length || pending || !messageErrors.length) && (
              // Hovering or focusing the notice keeps it while it is read.
              // biome-ignore lint/a11y/noStaticElementInteractions: a status or alert, which pauses its fading
              <div
                role={message?.ok === false || pending ? "alert" : "status"}
                onMouseEnter={() => setHolding(true)}
                onMouseLeave={() => setHolding(false)}
                onFocus={() => setHolding(true)}
                onBlur={() => setHolding(false)}
                className={cx(
                  "flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2 text-sm",
                  pending
                    ? "border-amber-200 bg-amber-50"
                    : message?.ok
                      ? "border-green-200 bg-green-50"
                      : "border-red-200 bg-red-50",
                )}
              >
                {pending ? (
                  <span className="min-w-[14rem] flex-1 whitespace-pre-wrap">{pending.impact}</span>
                ) : (
                  <StoppedText text={message?.text ?? ""} detail={message?.detail} />
                )}
                {pending ? (
                  <>
                    <Button
                      variant="danger"
                      disabled={busy}
                      onClick={() =>
                        pending.redo
                          ? redo(pending.redo)
                          : pending.undo
                            ? undoChanges(pending.undo, true, pending.undoConfirmation)
                            : pending.undoConfirmation
                              ? undo(pending.undoes, pending.undoConfirmation)
                              : run(
                                  pending.name,
                                  pending.args,
                                  true,
                                  pending.file,
                                  pending.envelope,
                                )
                      }
                    >
                      {anyway(pending)}
                    </Button>
                    <Button variant="ghost" onClick={() => setPending(undefined)}>
                      Cancel
                    </Button>
                  </>
                ) : message?.change ? (
                  // Exactly this change: when another came since, the undo is refused.
                  <Button variant="ghost" disabled={busy} onClick={() => void undo(message.change)}>
                    Undo this change
                  </Button>
                ) : (
                  <>
                    <StoppedActions
                      failure={message?.failure}
                      report={message?.report}
                      onReport={() => setReporting(true)}
                      onTroubleshoot={() => setTroubleshooting(true)}
                      onDismiss={() => setMessage(undefined)}
                    />
                  </>
                )}
              </div>
            )}
          {reporting && <ReportDialog onClose={() => setReporting(false)} />}
          {labOpen && project.admin && (
            <ContentLab version={project.revision} onClose={() => setLabOpen(false)} />
          )}
          {feedback !== undefined && (
            <FeedbackDialog
              prefill={feedback}
              changes={grouped(
                project.trace.filter((t) => Date.parse(t.at) >= Date.parse(sessionStart)),
              )
                .reverse()
                .map((g) => line(g, words))}
              onClose={() => setFeedback(undefined)}
            />
          )}
          {troubleshooting && message && (
            <TroubleshootDialog
              error={[message.text, message.detail].filter(Boolean).join("\n\n")}
              canUndo={project.trace.some((t) => !t.undone && !t.isUndo)}
              onReport={message.report === "offer" ? () => setReporting(true) : undefined}
              onUndo={() => void undo()}
              onClose={() => setTroubleshooting(false)}
            />
          )}
          {outbox && (
            <OutboxDialog
              narrow={narrow}
              templates={mailTemplates(spec.ir).map((entry) => entry.name)}
              editTemplate={(entry, onBack) =>
                spec.ir && (
                  <OnLatest key={entry} load={refreshLook}>
                    <OutgoingTemplate
                      entry={entry}
                      ir={spec.ir}
                      auth={spec.auth}
                      contentText={project.files.content}
                      samples={project.samples ?? {}}
                      run={run}
                      onClose={onBack}
                      fromOutbox
                    />
                  </OnLatest>
                )
              }
              onClose={() => setOutbox(false)}
            />
          )}
          {peopleOpen && (
            <OnLatest load={refreshLook}>
              <PeoplePanel
                state={people}
                auth={spec.auth}
                onState={setPeople}
                followed={previewingAs?.id}
                onFollow={(id) => {
                  setFollowed(id);
                  setGo((g) => ({
                    path: `/sign-in?as=${encodeURIComponent(id)}&redirect=/`,
                    key: (g?.key ?? 0) + 1,
                  }));
                }}
                onClose={() => setPeopleOpen(false)}
              />
            </OnLatest>
          )}
          {guideStarted && !project.making && (
            // Made again for the other way's tour, which finds its own places.
            <Suspense fallback={null}>
              <Guide
                key={`${projectKey}:${touring}`}
                skipRef={skipGuide}
                active={guiding && !guideBlocked}
                stops={TOURS[touring]}
                onEnd={endGuide}
                onStop={guideStop}
                onPlace={(anchor, box) => setLit({ anchor, box })}
                cards={!guideInSmith}
                {...(showing ? { shown: showing } : {})}
                asLine={smithSays ? setGuideLine : undefined}
              />
            </Suspense>
          )}
          {project.making ? (
            // Until the described app is in place: what is being made, not the placeholder.
            <main className="min-h-0 flex-1 overflow-auto">
              <Making
                making={project.making}
                project={project}
                onWhichAi={setWhichAiOpen}
                sharedDraft={sharedDraft}
                draftKey={draftKey}
              />
            </main>
          ) : (
            // The windows in one grid (studio-v3.md §1, §8). The preview is always its first child
            // and only placed, so its frame is made once and keeps its page whatever moves; a window
            // in no slot shown is not drawn, except the preview, hidden.
            <PhoneRow narrow={narrow} pan={rowPan.handlers}>
              <main
                className={cx(
                  "relative grid min-h-0 flex-1 divide-line *:min-h-0 *:min-w-0",
                  narrow && "h-full",
                )}
                style={
                  narrow
                    ? {
                        gridTemplateAreas: `"${slots.map((_, i) => area(i)).join(" ")}"`,
                        gridTemplateColumns: `repeat(${slots.length}, minmax(0, 1fr))`,
                        gridTemplateRows: "minmax(0, 1fr)",
                        width: `${slots.length * 100}%`,
                        transform: `translateX(calc(${(-phoneIndex * 100) / slots.length}% + ${rowPan.dx}px))`,
                        transition: rowPan.dx ? "none" : "transform 250ms ease-out",
                      }
                    : {
                        ...gridOf(lookAlone ? [1] : shown, slots),
                        // The windows make room for Look beside them (T1145).
                        ...(lookOpen && spec.ux
                          ? { [lookRight ? "marginRight" : "marginLeft"]: "var(--look-width)" }
                          : {}),
                      }
                }
              >
                <div
                  key="preview"
                  ref={setPreviewBox}
                  data-guide-view
                  className={cx(
                    "relative flex flex-col border-line bg-panel",
                    placed("preview") === undefined && "hidden",
                  )}
                  style={{ gridArea: area(placed("preview")) }}
                >
                  <Preview
                    url={project.preview}
                    version={previewVersion.version}
                    quiet={previewVersion.quiet}
                    onQuietReady={keptLookReady}
                    onStuck={setPreviewStuck}
                    updating={wait === "updating" || busy}
                    late={wait === "late" && !busy}
                    // Only "changed" says the change is in: a reload alone leaves the note.
                    onReload={() =>
                      setVersion(({ version }) => ({ version: version + 1, quiet: false }))
                    }
                    onDismiss={waiting.arrived}
                    checkingRuntime={checkingRuntime}
                    runtimeProgress={runtimeProgress}
                    selecting={selecting}
                    shiftSelecting={shiftSelect}
                    inCode={selectingCode}
                    addressHost={addressHost}
                    onShowPage={openPreviewWindow}
                    highlight={highlight}
                    pages={pages}
                    go={go}
                    previewingAs={previewingAs}
                    unsureWho={unsure ? () => setRecheck((n) => n + 1) : undefined}
                    following={following}
                    onFollowing={
                      // Behavior and Layout follow the preview; Who can and Content have no page
                      // to follow, so the link is not offered then (T907).
                      slotOf("nocode") !== undefined &&
                      ["behavior", "layout", "look", undefined].includes(place.nocode.sub)
                        ? setFollowing
                        : undefined
                    }
                  />
                  {styleShown && (
                    <StyleBar
                      key={`${styleShown.style.hash} ${styleShown.style.revision}`}
                      style={styleShown.style}
                      request={styleShown.request}
                      pages={spec.ir?.pages.map((page) => page.id) ?? []}
                      onClose={(applied) => {
                        setStyleShown(undefined);
                        if (applied) setMessage(styleApplied(styleShown.style, applied));
                      }}
                    />
                  )}
                  {!narrow && !lookAlone && (
                    <PreviewArrows
                      left={{
                        hidden: !leftVisible,
                        toggle: () => {
                          if (leftVisible) {
                            setLeftClosed(true);
                            if (!floating && !smithHidden) hint.reveal("smith-hidden");
                          } else workIn(floating ? "changes" : "smith");
                        },
                      }}
                      right={{
                        hidden: !settingsOpen,
                        toggle: openSettings,
                      }}
                    />
                  )}
                </div>
                {mountedSlots.map((s) => {
                  const content = slots[s] as SlotContent;
                  const windows = windowsIn(content, manual);
                  const first = windows[0] as WindowId;
                  const slot = !narrow && first === "smith" ? 0 : placed(first);
                  if (content === "preview" || slot !== s) return null;
                  const smithSheet = narrow && phoneSmithSheet && first === "smith";
                  return (
                    <div
                      key={s}
                      data-window={content}
                      data-phone-sheet={smithSheet ? "smith" : undefined}
                      className={cx(
                        "flex flex-col border-line",
                        !narrow && s === 0 && !leftVisible && "hidden",
                        s > 0 && "border-l",
                        smithSheet &&
                          "z-40 mx-1.5 mb-1.5 h-[min(68dvh,36rem)] self-end overflow-hidden rounded-2xl border bg-panel shadow-2xl",
                        // Docked Smith stays above the guide's dimming (smith-first.md §12.4).
                        guiding &&
                          !narrow &&
                          (content === "smith" || content === "smith+changes") &&
                          "relative z-50 bg-panel",
                      )}
                      style={{
                        gridArea: area(smithSheet ? placed("preview") : s),
                        display:
                          (!narrow && smithHidden && content === "smith") ||
                          (lookAlone && (!narrow || smithSheet))
                            ? "none"
                            : undefined,
                      }}
                    >
                      {smithSheet && (
                        <div
                          aria-hidden="true"
                          className="mx-auto mt-3 h-1 w-9 shrink-0 rounded-full bg-line-strong"
                        />
                      )}
                      {narrow && !smithSheet && content === "smith+changes" && (
                        // A phone: Smith or Changes, by these tabs or a swipe in the window.
                        <div
                          data-subtabs
                          className="shrink-0 border-b border-line bg-panel px-3 py-1.5"
                        >
                          <Tabs
                            tabs={[
                              ["smith", WINDOW_NAMES.smith],
                              ["changes", "Changes"],
                            ]}
                            value={phoneSub}
                            onChange={(next) => {
                              if (next !== phoneSub) clearHint();
                              setPhoneSub(next);
                            }}
                          />
                        </div>
                      )}
                      {content === "manual" && (
                        // No code and Code: the view's two sub-tabs (smith-first.md §6).
                        <div
                          data-studio-hint-anchor
                          data-subtabs
                          className="shrink-0 border-b border-line bg-panel px-3 py-1.5"
                        >
                          <div className="flex items-center gap-3">
                            {codeMode && (
                              <Tabs
                                tabs={[
                                  ["nocode", WINDOW_NAMES.nocode],
                                  ["code", WINDOW_NAMES.code],
                                ]}
                                value={manual}
                                onChange={setManual}
                              />
                            )}
                            <label className="ml-auto flex items-center gap-1.5 text-xs text-quiet">
                              <input
                                type="checkbox"
                                data-part="code-mode"
                                checked={codeMode}
                                onChange={(event) => {
                                  clearHint();
                                  setCodeMode(event.target.checked);
                                }}
                              />
                              Code mode, for developers
                            </label>
                          </div>
                          {slotOf(manual) !== undefined && (
                            <div className="relative z-40">
                              <div className="absolute top-2 left-0">
                                {hintAt("settings-opened")}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                      {windows.map((w) => {
                        const made =
                          w === "nocode" ? (
                            <ProjectRead.Provider key={w} value={project.readAfterTextSave ?? 0}>
                              <NoCode
                                project={project}
                                refresh={refreshLook}
                                spec={spec}
                                run={run}
                                place={place.nocode}
                                onPlace={nocodePlace}
                                target={partToOpen}
                                onTargetOpened={() => setPartToOpen(undefined)}
                                onLook={openLook}
                                followingBlocked={
                                  busy || guideStarted || Boolean(editingLook) || show.going
                                }
                                following={following}
                              />
                            </ProjectRead.Provider>
                          ) : w === "code" ? (
                            <ProjectRead.Provider key={w} value={project.readAfterTextSave ?? 0}>
                              <Suspense
                                fallback={<p className="p-3 text-sm text-quiet">Opening Code…</p>}
                              >
                                <Code
                                  project={project}
                                  spec={spec}
                                  run={run}
                                  place={place.code}
                                  onPlace={codePlace}
                                  jumpTo={codeJump}
                                  onJumped={forgetJump}
                                  refresh={refresh}
                                  onLook={openLook}
                                />
                              </Suspense>
                            </ProjectRead.Provider>
                          ) : w === "smith" ? (
                            <Panel
                              key={w}
                              title="Ask Smith"
                              className={cx("min-h-0 flex-[3]", !narrow && smithHidden && "hidden")}
                              scroll={false}
                              actions={
                                <div className="flex items-center gap-2">
                                  {!narrow && (
                                    <ToolbarButton label="Undock Smith" onClick={undock}>
                                      <path d="M14 4h6v6m0-6-8 8m7 1v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5" />
                                    </ToolbarButton>
                                  )}
                                  <button
                                    type="button"
                                    onClick={hideSmith}
                                    aria-label="Close Smith"
                                    className="size-6 rounded text-muted hover:bg-subtle hover:text-fg"
                                  >
                                    ×
                                  </button>
                                </div>
                              }
                            >
                              {/* While the overlay is on, the thread is there; this is where it comes. */}
                              {layerOn ? (
                                <div data-smith-dock className="h-full" />
                              ) : (
                                smith("window")
                              )}
                            </Panel>
                          ) : (
                            <Panel
                              key={w}
                              title="Changes"
                              actions={
                                !narrow && (
                                  <Button
                                    variant="ghost"
                                    aria-label="Close Changes"
                                    onClick={() => setChangesBeside(false)}
                                  >
                                    ×
                                  </Button>
                                )
                              }
                              className={cx(
                                "min-h-0",
                                content === "smith+changes" ? "flex-[2] border-t" : "flex-1",
                                Boolean(changesView) && "hidden",
                              )}
                            >
                              {changeTrace()}
                            </Panel>
                          );
                        // On a phone Smith and Changes share a window: the one not shown stays,
                        // hidden, so Smith's presentation and the guide's line go on.
                        return narrow && content === "smith+changes" ? (
                          <div key={w} className={w === phoneSub ? "contents" : "hidden"}>
                            {made}
                          </div>
                        ) : (
                          made
                        );
                      })}
                    </div>
                  );
                })}
              </main>
              {narrow && !lookAlone && (
                <>
                  <PhoneArrow side="left" window={phoneNeighbor(-1)} show={showPhonePane} />
                  <PhoneArrow side="right" window={phoneNeighbor(1)} show={showPhonePane} />
                </>
              )}
              {narrow && guiding && !guideBlocked && guideLine && phoneWindow !== "smith" && (
                // The guide's line where Smith's thread is not on screen: at the window's foot, its
                // text whole and its chips under it (A 172; cut short, it hid what the stop says).
                <div
                  data-guide-card={guideLine.stop.anchor}
                  className="absolute inset-x-0 bottom-0 z-30 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-panel px-3 py-2 text-sm"
                >
                  <span className="min-w-0 basis-full">
                    {guideLine.stop.title}: {guideLine.stop.text}
                  </span>
                  {guideLine.chips.map((chip) => (
                    <Button
                      key={chip.label}
                      variant={chip.main ? undefined : "ghost"}
                      onClick={chip.act}
                    >
                      {chip.label}
                    </Button>
                  ))}
                </div>
              )}
            </PhoneRow>
          )}
        </div>
        {viewingOld && (
          <OldVersion
            description={old?.description ?? opening ?? ""}
            open={old}
            closing={closingOld}
            error={oldCloseError}
            onBack={() => void backToCurrent()}
            onOpenAgain={showOldTab}
            onApply={
              old?.revision && !closingOld
                ? () => {
                    if (old.revision) void checkVersion(old.commit, old.revision);
                  }
                : undefined
            }
          />
        )}
        {versionApply && (
          <ApplyVersionDialog
            result={versionApply.result}
            applying={applyingVersion}
            onClose={() => setVersionApply(undefined)}
            onApply={(plan) => {
              setApplyingVersion(true);
              void applyVersion(versionApply.commit, versionApply.revision, plan);
            }}
          />
        )}
        {pickingLook && (
          <OnLatest load={refreshLook}>
            <FirstLook
              // The project as it is now, not as it was when the picker opened: its revision and
              // look project move with the app, and a Keep refused on old ones is refused for good.
              project={project?.name === pickingLook.project.name ? project : pickingLook.project}
              spec={spec}
              preset={spec.ux?.theme.preset ?? pickingLook.preset}
              aiBadge={spec.ux?.aiBadge}
              {...(firstLookSeed !== undefined ? { seed: firstLookSeed } : {})}
              onRefresh={refreshLook}
              onKeep={keepFirstLook}
              onClose={({ error, kept }) => {
                const finishedApp = onboardingProject(pickingLook.project);
                finishOnboarding("look", finishedApp);
                setLookFinished(finishedApp);
                setPickingLook(undefined);
                if (kept) setLookWasKept(true);
                if (error) setMessage({ ok: false, text: error });
              }}
            />
          </OnLatest>
        )}
        {lookOpen && spec.ux && (
          <OnLatest key={project.lookProject} load={refreshLook}>
            <LookPanel
              project={project}
              spec={spec}
              place={narrow ? "sheet" : lookRight ? "right" : "left"}
              previewPath={previewIs.path ?? keptPage()}
              onVisit={(path) => setGo((previous) => ({ path, key: (previous?.key ?? 0) + 1 }))}
              onRefresh={refreshLook}
              away={Boolean(editingLook)}
              spent={labKept}
              onCustomize={(fromLook) => setEditingLook({ project, path: keptPage(), fromLook })}
              closeFromToolbar={closeLookFromToolbar}
              onClose={({ error, kept }) => {
                setLookOpen(false);
                if (kept) reveal("look-kept");
                if (error) setMessage({ ok: false, text: error });
              }}
            />
          </OnLatest>
        )}
        {editingLook && (
          <Suspense fallback={<p role="status">Opening look editor…</p>}>
            <OnLatest waiting={<p role="status">Opening look editor…</p>} load={refreshLook}>
              <LookEditorDialog
                project={editingLook.project}
                liveProject={project}
                spec={spec}
                liveBusy={busy}
                onRefresh={refreshLook}
                initialTarget={editingLook.fromLook.page ?? null}
                path={editingLook.path}
                preview={previewIs}
                fromLook={editingLook.fromLook}
                // Back to Look as it was, its draft too; one the lab itself kept is spent.
                {...(editingLook.standalone
                  ? {}
                  : {
                      onBack: ({ applied }: { applied: boolean }) => {
                        setEditingLook(undefined);
                        if (applied) setLabKept((count) => count + 1);
                      },
                    })}
                // Cancel ends the entire try-on. A standalone lab closes directly.
                onClose={(result) => {
                  const { session } = editingLook.fromLook;
                  setEditingLook(undefined);
                  setLookOpen(false);
                  if (!result?.undone && session.changed) setLookWasKept(true);
                  if (result?.undone) void refreshLook();
                  if (result?.error) setMessage({ ok: false, text: result.error });
                }}
              />
            </OnLatest>
          </Suspense>
        )}
        {layerOn && (
          // Hidden, not taken away, while the look picker is open (T1163): his thread stays.
          <div className={lookAlone ? "hidden" : "contents"}>
            <SmithLayer
              mode={layer ?? "panel"}
              appName={project.name}
              lighter={previewRuns}
              phone={narrow}
              motion={motion}
              movable={floating && !guiding}
              open={panelOpen && side !== "fold"}
              {...(over ? { over } : {})}
              side={side === "left" ? "left" : "right"}
              {...(layer === "closing" && !floating
                ? { target: narrow ? undefined : dockedAt() }
                : {})}
              {...(guided && !guiding && !show.going ? { foldAfter: 90_000 } : {})}
              activity={project.trace.length}
              onNext={() =>
                show.said >= briefParts.length
                  ? // An open question of the last part is answered before the app is shown.
                    (previewRuns || previewStuck) &&
                    !assumptions.some(
                      (a) =>
                        asksIn(briefParts.at(-1), a, briefParts[0]) &&
                        !show.settled.has(a.question),
                    ) &&
                    closeOverlay(true)
                  : show.next()
              }
              onSkip={() => closeOverlay()}
              onClosed={() => {
                setLayer(floating ? "panel" : undefined);
                setPresented(projectKey);
                if (walkWanted.current && walkStops.length) setWalkAt(0);
                walkWanted.current = false;
                if (narrow) showWindow("smith");
              }}
              onFold={() => setPanelOpen(false)}
              onHide={hideSmith}
              onDock={dock}
              focusRequest={smithAsked}
            >
              {smith(layer === "overlay" ? "overlay" : "panel")}
            </SmithLayer>
          </div>
        )}
        {releaseView === "review" && (
          <ReleaseReview
            review={release.review}
            error={release.error}
            loading={release.loading}
            reload={release.reload}
            home={project.home}
            notice={releaseNotice}
            publishHint={publishHint}
            onContinue={project.home ? () => publishReviewed(project) : undefined}
            onClose={closeRelease}
            summary={
              <OnLatest
                waiting={<p className="p-3 text-sm text-quiet">Reading…</p>}
                load={refreshLook}
              >
                <SummaryTab
                  sections={sections}
                  onOpen={(link) => {
                    closeRelease();
                    pauseGuide();
                    if (link.in === "code") {
                      window.dispatchEvent(
                        new CustomEvent(SHOW_CODE, {
                          detail: { file: link.file, path: link.path },
                        }),
                      );
                      return;
                    }
                    setPartToOpen(link.part);
                    if (narrow) showWindow("nocode");
                    else workIn("nocode");
                  }}
                />
              </OnLatest>
            }
            map={
              <OnLatest
                waiting={<p className="p-3 text-sm text-quiet">Reading…</p>}
                load={refreshLook}
              >
                <Suspense
                  fallback={<p className="h-full bg-panel p-3 text-sm text-quiet">Reading…</p>}
                >
                  <Visualize
                    ir={spec.ir}
                    auth={spec.auth}
                    onOpen={(concept) => {
                      closeRelease();
                      if (narrow) showWindow("nocode");
                      else workIn("nocode");
                      setTimeout(() =>
                        window.dispatchEvent(new CustomEvent(OPEN_PART, { detail: concept })),
                      );
                    }}
                  />
                </Suspense>
              </OnLatest>
            }
          />
        )}
        {releaseView && releaseView !== "review" && (
          <PublishConfirmation
            project={project.name}
            hosted={Boolean(project.home)}
            testHosting={Boolean(project.home) && project.beta?.data === "test"}
            busy={checkingPublish}
            progress={releaseStep ? releaseProgress(releaseStep).line : undefined}
            open={releaseView.open}
            publishHint={publishHint}
            broken={brokenRules(release.review)}
            onConfirm={(agreed) => void checkPublish(releaseView, agreed)}
            onClose={closeRelease}
          />
        )}
        {section && (
          <OnLatest key={selectedPart?.concept} load={refreshLook}>
            <SelectedSection
              section={section}
              spec={spec}
              project={project}
              refresh={catchUp}
              refreshPreview={refresh}
              latest={() => lastRead.current}
              sectionTurn={sectionTurn}
              close={clearSelection}
              closeFromStudio={closeSelectionFromStudio}
              atPicture={selectedPart?.part === "picture"}
              ask={() => workIn("smith")}
              position={sectionPosition}
              measured={setSectionHeight}
              reveal={revealSelection}
            />
          </OnLatest>
        )}
        {button && (
          <OnLatest key={selectedPart?.concept} load={refreshLook}>
            <SelectedButton
              button={button}
              run={run}
              close={clearSelection}
              closeFromStudio={closeSelectionFromStudio}
              host={smithVisible && !overlaid ? selectionHost : undefined}
              position={narrow ? undefined : selectionPosition}
              reveal={revealSelection}
            />
          </OnLatest>
        )}
        {navigation && (
          <OnLatest key={selectedPart?.concept} load={refreshLook}>
            <SelectedNavigation
              key={selectedNavigationKey(selectedPart?.concept, navigation)}
              part={navigation}
              run={run}
              close={clearSelection}
              closeFromStudio={closeSelectionFromStudio}
              position={narrow ? undefined : selectionPosition}
              go={(path) => {
                clearSelection();
                openPreviewWindow();
                setGo((previous) => ({ path, key: (previous?.key ?? 0) + 1 }));
              }}
            />
          </OnLatest>
        )}
      </div>
    </CodeModeContext.Provider>
  );
  return (
    <>
      {welcome.pending && (
        <main className="h-full overflow-auto" hidden={!welcome.visible}>
          <Welcome
            key={welcomeOriginProject}
            build={making ? "building" : "ready"}
            visible={welcome.visible}
            speech={audio}
            onContinue={({ mode, voice, rate }) => {
              audio.applyVoicePreferences({ sound: mode !== "text", voice, rate });
              const completed = making ? welcomeBuildingKey : welcomeKey;
              completeVoiceWelcome(completed);
              setWelcomed(completed);
              setWelcomeInMaking(undefined);
            }}
          />
        </main>
      )}
      {!welcome.visible && workspace}
      <CutOffQuestion />
    </>
  );
}
