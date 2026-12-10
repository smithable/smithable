import { humanize, mediaPlaces } from "@smithable/core";
import { describeChange, present, summarize } from "@smithable/index";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  type ApplyVersionResult,
  type Assumption,
  api,
  EXPECT_RELOAD,
  type Making as MakingState,
  type OperationEnvelope,
  type PeopleState,
  type Project,
  type TraceEntry,
  waking,
} from "./api";
import { keepNewerBeta } from "./beta-read";
import wordmark from "./brand/wordmark.svg";
import wordmarkDark from "./brand/wordmark-dark.svg";
import { Ask, type AudioActivity, usePresentation } from "./builder/Ask";
import { ContentLab } from "./builder/ContentLab";
import { NoCode, OPEN_PART, type OpenPart } from "./builder/NoCode";
import { mailTemplates, OutgoingTemplate } from "./builder/OutgoingTemplate";
import { PhotoLibrary } from "./builder/PhotoLibrary";
import { whereShows } from "./builder/preview-follow";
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
import { SmithFace } from "./builder/SmithFace";
import { SummaryTab } from "./builder/SummaryTab";
import { Visualize } from "./builder/Visualize";
import { ASK_SMITH } from "./builder/Wizard";
import { type CodeJump, CodeModeContext, SHOW_CODE } from "./code-jump";
import { type Spec, useSpec } from "./engine";
import { FeedbackDialog } from "./Feedback";
import { FirstLook } from "./FirstLook";
import { type LookSession, lookSeenKey, seenLook } from "./first-look";
import { doneKey, guideOff, presentedKey, TOURS } from "./guide";
import { entryText, grouped, line } from "./history";
import { InkWashNotice } from "./InkWashNotice";
import { LookPanel } from "./LookPanel";
import { logStore } from "./logs";
import { Making } from "./Making";
import { type NoticesSeen, noticeShown, noticeStep } from "./notice";
import { ApplyVersionDialog, OldVersion, type OpenOld, openOldTab } from "./OldVersion";
import { OutboxDialog } from "./Outbox";
import { PeoplePanel } from "./People";
import { usePan } from "./pan";
import {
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
import { PublishConfirmation, ReleaseReview, useReleaseReview } from "./ReleaseReview";
import { ReportDialog } from "./Report";
import { plainRefusal } from "./refusal";
import { needsLook, releaseProgress, trustedRelease } from "./release-review";
import { type Bounds, type LayerMode, SmithLayer, sideFor, useSmithPlace } from "./SmithLayer";
import { StudioHelp } from "./StudioHelp";
import { type Hint, StudioHint, useStudioHint } from "./StudioHints";
import { StudioOverlay } from "./StudioOverlay";
import { keptPage, Preview, Trace } from "./shared";
import { callStartingNote } from "./speech/call-audio";
import { useStudioQuestion } from "./studio-questions";
import { TroubleshootDialog } from "./Troubleshoot";
import { Button, cx, Panel, Tabs, useMedia } from "./ui";
import { VersionHistory } from "./VersionHistory";
import { type PresentedDiagnostic, ValidationNotice } from "./validation-notice";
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

// The Code window (its editor, CodeMirror) and the tour load when first shown, so No code
// starts without them (the main chunk under Vite's 500 kB, backlog A 64).
const Code = lazy(() => import("./studio/Code").then((m) => ({ default: m.Code })));
const LookEditorDialog = lazy(() => import("./LookEditorDialog"));
const Guide = lazy(() => import("./GuideTour").then((m) => ({ default: m.Guide })));

import type { GuideLine, ShownChange } from "./GuideTour";

/** A change that stopped to ask, because it loses data. */
interface Pending {
  name: string;
  args: Record<string, unknown>;
  impact: string;
  file?: { path: string; data: string };
  envelope?: OperationEnvelope;
  /** An undo of these changes that loses data, asked first like any change. */
  undo?: string[];
  undoConfirmation?: string;
}

/**
 * A project fetched again, with the waiting requests as the page has them: those follow the
 * "waiting" events, and a fetch answered just before a request was taken would put it back.
 * What has not changed keeps its object, and a project that has not changed at all is the one
 * shown: the spec is not read again and nothing re-renders for a fetch that brought nothing new
 * (a change is fetched when it is made and again when the app has it, A 121).
 */
function keepWaiting(shown: Project | undefined, next: Project): Project {
  if (!shown) return next;
  const merged = { ...next, waiting: shown.waiting } as Record<string, unknown>;
  const before = shown as unknown as Record<string, unknown>;
  // Over both projects' keys: one missing on a side is undefined there (the first project has no
  // waiting key yet), which compares like any value.
  let same = true;
  for (const key of new Set([...Object.keys(merged), ...Object.keys(before)])) {
    if (JSON.stringify(merged[key]) === JSON.stringify(before[key])) merged[key] = before[key];
    else same = false;
  }
  return same ? shown : (merged as unknown as Project);
}

export function App() {
  const [project, setProject] = useState<Project>();
  const hint = useStudioHint();
  const { reveal } = hint;
  const [lookWasKept, setLookWasKept] = useState(false);
  const [releaseView, setReleaseView] = useState<
    "review" | { revision: string; projectId?: string }
  >();
  const [releaseNotice, setReleaseNotice] = useState<string>();
  const [checkingPublish, setCheckingPublish] = useState(false);
  const publishCheck = useRef(0);
  const release = useReleaseReview(project, Boolean(project && !project.making));
  const closeRelease = () => {
    hint.dismiss("publish-opened");
    publishCheck.current++;
    setCheckingPublish(false);
    setReleaseView(undefined);
    setReleaseNotice(undefined);
  };
  const checkPublish = async (confirmed?: { revision: string; projectId?: string }) => {
    if (checkingPublish) return;
    const mine = ++publishCheck.current;
    setCheckingPublish(true);
    const backToReview = (notice: string) => {
      setReleaseNotice(notice);
      setReleaseView("review");
      if (!confirmed) reveal("publish-opened");
    };
    try {
      const before = await api.project();
      if (mine !== publishCheck.current) return;
      if (!before.revision)
        return backToReview("The current revision could not be checked. Retry before publishing.");
      if (
        confirmed &&
        (before.revision !== confirmed.revision || before.lookProject !== confirmed.projectId)
      ) {
        setProject((shown) => keepWaiting(shown, before));
        void release.reload(true);
        return backToReview(
          "The app changed since this review. Check the current version before publishing.",
        );
      }
      const evidence = await release.reload(true);
      const after = await api.project();
      if (mine !== publishCheck.current) return;
      setProject((shown) => keepWaiting(shown, after));
      if (!evidence) return backToReview("Check the review items before continuing to publishing.");
      if (before.revision !== after.revision || before.lookProject !== after.lookProject)
        return backToReview(
          "The app changed during review. Check the current version before publishing.",
        );
      if (needsLook(evidence, { hosted: Boolean(after.home) }) > 0)
        return backToReview("Look at the open items before publishing.");
      if (!confirmed) {
        setReleaseNotice(undefined);
        setReleaseView({ revision: before.revision, projectId: before.lookProject });
        reveal("publish-opened");
        return;
      }
      const saved = trustedRelease(after.beta?.release, after.home);
      const destination = saved?.url ?? after.home;
      if (destination) window.location.assign(destination);
      else backToReview("Review complete. Open the self-hosting guide to continue.");
    } catch {
      if (mine === publishCheck.current)
        backToReview("The current version could not be checked. Retry before publishing.");
    } finally {
      if (mine === publishCheck.current) setCheckingPublish(false);
    }
  };
  const [codeMode, setCodeMode] = useCodeMode();
  const [chosenManual, setManual] = useManualView();
  const manual = codeMode ? chosenManual : "nocode";
  const [settingsOpen, setSettingsOpen] = useSettingsOpen();
  const [leftClosed, setLeftClosed] = useState(false);
  const [changesBeside, setChangesBeside] = useChangesBesideSmith();
  // A change's notice offers to undo it; errors stay until dismissed, other notices fade.
  const [message, setMessage] = useState<{
    ok: boolean;
    text: string;
    change?: boolean;
    report?: "offer";
    /** Something went wrong (not a change refused): the bar offers Troubleshoot. */
    failure?: boolean;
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
  // A held fix opened from the service's link, ?fix=<id> (A 245): read once, then gone from the address.
  const [fixLine, setFixLine] = useState<string>();
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("fix");
    if (!id) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("fix");
    window.history.replaceState(null, "", url);
    api.openFix(id).then(
      (r) =>
        setFixLine(
          r.ok
            ? r.replaced
              ? `You are on the branch ${r.branch}, as you left it. Its held version is no longer kept, most likely because a newer fix replaced it: publish what you repaired here, or delete the branch once you no longer need its changes.`
              : `You are on the fix ${id} (the branch ${r.branch}): repair src/custom/ until the app works, then publish.${r.newer ? ` A newer held version came since you began: merge refs/smithable/fix/${id} into this branch, or delete the branch and open the fix again.` : ""}`
            : (r.message ?? "The fix could not be opened."),
        ),
      (e: Error) => setFixLine(e.message),
    );
  }, []);
  // Leave feedback (A 242): open with what was said to Smith, if anything; this session's changes.
  const [feedback, setFeedback] = useState<string>();
  const [sessionStart] = useState(() => new Date().toISOString());
  const [editingLook, setEditingLook] = useState<{
    project: Project;
    path: string;
    target?: string;
    /** Opened by Look's Customize: a draft of this theme, Look's changes still undoable. */
    fromLook?: { theme?: string; session: LookSession };
  }>();
  const [pickingLook, setPickingLook] = useState<{
    project: Project;
    preset: string;
  }>();
  const [lookFinished, setLookFinished] = useState<string>();
  // The Look panel (T1145): the whole app's look beside the preview, opened from the toolbar.
  const [lookOpen, setLookOpen] = useState(false);
  // The media library from the top bar, to manage files without changing a page (T1814).
  const [mediaOpen, setMediaOpen] = useState(false);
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
  // The sample user the preview was last signed in as by Follow, said beside its address (T1687).
  const [followed, setFollowed] = useState<string>();
  const previewingAs = people?.people.find((p) => p.id === followed);
  // Not said once it may be untrue: the person is gone from the sample users, or the preview
  // is on a sign-in page (the door refused, or they signed out of a page that needs a session).
  useEffect(() => {
    if (followed && people && !previewingAs) setFollowed(undefined);
  }, [followed, people, previewingAs]);
  // The sample users are read again after each change while one is followed: the panel reads them
  // only while open, and a change made with it closed (removeSampleUser) must still clear this.
  // Keyed on the revision, which every change moves: the sample users (samples/people.yml) are
  // not among the spec files in project.files.
  const revision = project?.revision;
  useEffect(() => {
    if (!followed || !revision) return;
    // Only the latest revision's answer counts: an older one arriving last would bring back a removed user.
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A read that fails is tried again a few times, so a removed user does not stay on the badge
    // until some later change (T1752).
    const read = (tries: number): void => {
      api.people().then(
        (people) => current && setPeople(people),
        () => {
          if (current && tries > 0) timer = setTimeout(() => read(tries - 1), 2000);
        },
      );
    };
    read(3);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [followed, revision]);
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
  }, [followed]);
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
  const [version, setVersion] = useState(0);
  // A change went through and the preview will reload with it (EXPECT_RELOAD), until "changed".
  const [updating, setUpdating] = useState(false);
  useEffect(() => {
    // The daemon says "changed" within seconds; a reload that never comes ends the wait anyway.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expect = () => {
      setUpdating(true);
      clearTimeout(timer);
      timer = setTimeout(() => setUpdating(false), 15_000);
    };
    window.addEventListener(EXPECT_RELOAD, expect);
    return () => {
      window.removeEventListener(EXPECT_RELOAD, expect);
      clearTimeout(timer);
    };
  }, []);
  const [busy, setBusy] = useState(false);
  // The preview's Select, and where the person was in each window (kept for the tab's session).
  const [selecting, setSelecting] = useState(false);
  const [shiftSelect, setShiftSelect] = useState(false);
  const [selectedPart, setSelectedPart] = useState<Selection>();
  // The section form's own height as drawn (SelectedSection measures it), to place it wholly on the screen.
  const [sectionHeight, setSectionHeight] = useState(260);
  const [selectionHost, setSelectionHost] = useState<HTMLDivElement | null>(null);
  // Closing a part's form ends that selection only: Select stays on for the next click (T1684).
  const clearSelection = useCallback(() => {
    setSelectedPart(undefined);
    clearPreviewSelection();
  }, []);
  const stopSelecting = useCallback(() => {
    clearSelection();
    setSelecting(false);
  }, [clearSelection]);
  const selectedNow = useRef(selectedPart);
  selectedNow.current = selectedPart;
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest("input, textarea, select, [contenteditable=true], [role=textbox]")
      )
        return;
      if (event.key === "Shift") setShiftSelect(true);
      // Escape lets go of the part first, then of Select.
      if (event.key === "Escape" && selectedPart) clearSelection();
      else if (event.key === "Escape" && selecting) stopSelecting();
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
  }, [clearSelection, stopSelecting, selectedPart, selecting]);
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
  const [smithHidden, setSmithHidden] = useState(false);
  const [audio, setAudio] = useState<AudioActivity>();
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
    if (narrow && window !== "manual" && !isManualView(window)) hint.dismiss("settings-opened");
    setPhoneSmithSheet(false);
    if (window === "changes" && !phone.changesUnderSmith) {
      setChangesView("details");
      return;
    }
    if (window === "smith" || window === "changes") setPhoneSub(window);
    if (isManualView(window)) setManual(window);
    setPlace((p) => ({
      ...p,
      window:
        window === "changes" && phone.changesUnderSmith
          ? "smith"
          : isManualView(window)
            ? "manual"
            : window,
    }));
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
  const [old, setOld] = useState<OpenOld>();
  const [opening, setOpening] = useState<string>();
  const [closingOld, setClosingOld] = useState(false);
  const [oldCloseError, setOldCloseError] = useState<string>();
  const [versionApply, setVersionApply] = useState<{
    commit: string;
    revision: string;
    result?: ApplyVersionResult;
  }>();
  const [applyingVersion, setApplyingVersion] = useState(false);
  const oldRequest = useRef<{
    result: ReturnType<typeof api.openOldVersion>;
    cancelled: boolean;
  }>(undefined);
  const oldTab = useRef<Window | null>(null);
  const viewingOld = old !== undefined || opening !== undefined;
  const seeVersion = async (entry: TraceEntry) => {
    if (viewingOld) return;
    const tab = openOldTab();
    if (!tab) {
      setMessage({ ok: false, text: "Allow Studio to open a tab to preview this version." });
      return;
    }
    oldTab.current = tab;
    const description = entryText(entry, words);
    setOpening(description);
    const request = {
      result: api
        .openOldVersion(entry.id)
        .catch((e: Error) => ({ ok: false as const, message: e.message })),
      cancelled: false,
    };
    oldRequest.current = request;
    const result = await request.result;
    if (request.cancelled) return;
    oldRequest.current = undefined;
    setOpening(undefined);
    if (!result.ok) {
      tab.close();
      oldTab.current = null;
      setMessage({ ok: false, text: result.message });
      return;
    }
    if (!tab.closed) tab.location.href = result.url;
    setOld({
      commit: result.commit,
      revision: project?.revision,
      closeKey: result.closeKey,
      url: result.url,
      description,
      at: entry.at,
      data: result.data,
      pictures: result.pictures,
    });
  };
  const backToCurrent = async (closeTab = false) => {
    if (closingOld) return;
    const request = oldRequest.current;
    if (request) request.cancelled = true;
    setClosingOld(true);
    setOldCloseError(undefined);
    try {
      if (closeTab && old?.closeKey) {
        oldTab.current?.postMessage(
          { type: "smithable:close-old-version", key: old.closeKey },
          new URL(old.url).origin,
        );
      }
      await api.closeOldVersion();
      // The DELETE may have reached Studio before the opening request did.
      if (request && (await request.result).ok) await api.closeOldVersion();
      if (request || (closeTab && !old?.closeKey)) oldTab.current?.close();
      oldTab.current = null;
      oldRequest.current = undefined;
      setOpening(undefined);
      setOld(undefined);
    } catch (error) {
      setOldCloseError((error as Error).message);
    } finally {
      setClosingOld(false);
    }
  };
  const showOldTab = () => {
    if (!old) return;
    if (oldTab.current && !oldTab.current.closed) {
      oldTab.current.focus();
      return;
    }
    const tab = openOldTab();
    if (tab) {
      oldTab.current = tab;
      tab.location.href = old.url;
    }
  };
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
    if (
      window !== "smith" &&
      (phoneSmithSheet || (phoneWindow === "smith" && phoneSub === "smith"))
    ) {
      hint.reveal("smith-hidden");
    }
    showWindow(window);
    if (window === "manual" && phoneWindow !== "manual") reveal("settings-opened");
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
  const shownIR = useRef<Spec["ir"]>(undefined);
  // The newest change the preview has had: a "changed" without a new one (a file edited by hand,
  // a restart) always loads it again.
  const seen = useRef<string>(undefined);
  // Beta events seen so far: a project read that was asked for before the last one carries the
  // beta file as it was, and must not bring back an intro its deletion took away (T2423).
  const betaEvents = useRef(0);
  const lastBeta = useRef<Project["beta"] | null>(null);
  const sinceAsked = useCallback(
    (asked: number) => (next: Project) =>
      keepNewerBeta(next, betaEvents.current === asked ? undefined : { beta: lastBeta.current }),
    [],
  );
  const refresh = useCallback(async () => {
    const asked = betaEvents.current;
    // While the daemon restarts, what is shown stays; the next event brings it up to date.
    const next = await api.project().catch(() => undefined);
    if (!next) return;
    noticed(next);
    setProject((p) => keepWaiting(p, sinceAsked(asked)(next)));
    // The preview loads again only when the change touches the page it shows (studio-v2 §2):
    // another kind of record's field leaves it, and the person's place in it, as it is.
    const change = next.trace[0];
    // A project without changes yet has "" as its newest, so its first change is a new one too
    // and reloads the preview only when it touches the page shown (A 121).
    const key = change ? `${change.at}:${change.description}` : "";
    const fresh = seen.current !== undefined && key !== seen.current;
    seen.current = key;
    // An undo is reloaded as a change without an operation, unless it only changed words.
    if (
      !fresh ||
      !change ||
      touchesPage(
        change.isUndo ? undefined : change.operation,
        keptPage(),
        shownIR.current,
        change.rewritten,
      )
    )
      setVersion((v) => v + 1);
    setUpdating(false);
  }, [noticed, sinceAsked]);

  useEffect(() => {
    refresh();
    api.logs().then(logStore.set, () => {});
    return api.events((event, data) => {
      if (event === "changed") refresh();
      // A described app being made: its stage, then null once it is in place ("changed" follows).
      else if (event === "making")
        setProject((p) => p && { ...p, making: (data as MakingState | null) ?? undefined });
      else if (event === "waiting")
        setProject((p) => p && { ...p, waiting: (data as string[] | null) ?? undefined });
      // The hosted beta's facts, written at a sandbox's hand-over (smith-first.md §8).
      else if (event === "beta") {
        betaEvents.current++;
        lastBeta.current = (data as Project["beta"] | null) ?? null;
        setProject((p) => p && { ...p, beta: (data as Project["beta"] | null) ?? undefined });
      }
      // After a reconnect: the project as it is now, without reloading the preview.
      else if (event === "open") {
        const asked = betaEvents.current;
        api.project().then(
          (next) => setProject(sinceAsked(asked)(noticed(next))),
          () => {},
        );
      } else if (event === "people") setPeople(data as PeopleState);
      else logStore.push(String(data));
    });
  }, [refresh, noticed, sinceAsked]);

  const spec = useSpec(project);
  const selectingCode = slotOf("code") !== undefined && slotOf("nocode") === undefined;
  useEffect(() => {
    const receiveSelection = (event: MessageEvent) => {
      if (!isPreviewMessage(event)) return;
      // The page lets go of its part (Escape there, the part gone, another page), or, with
      // nothing selected, Escape there ends Select.
      if (event.data.type === "selection-cleared") {
        if (selectedNow.current) clearSelection();
        else if (event.data.escape) stopSelecting();
      }
      // Shift held in the page selects for as long as it is held: the Select button shows it (T1238).
      if (event.data.type === "shift") setShiftSelect(event.data.on === true);
      // A page loaded again while Shift was held never says it was let go.
      if (event.data.type === "ready") setShiftSelect(false);
      // A page loading again ends a selection, except a section's: its look changed, and its form stays.
      if (event.data.type === "ready")
        setSelectedPart((part) => {
          if (!part?.concept?.startsWith("section:")) return undefined;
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
        if (!selectingCode) setSelectedPart(event.data);
        reveal("selection");
      }
    };
    window.addEventListener("message", receiveSelection);
    return () => window.removeEventListener("message", receiveSelection);
  }, [clearSelection, stopSelecting, reveal, selectingCode]);
  // Smith presents a new app first, on the overlay; the look picker comes once it is closed,
  // then the guide (T2465: the picker came first, with the overlay waiting behind it).
  const firstVisit = project && !project.making && !guideOff() && !seenGuide(project.name);
  const [layer, setLayer] = useState<LayerMode>();
  const overlaid = layer === "overlay" || layer === "closing";
  const [presented, setPresented] = useState(false);
  const lookApp = project?.localDir ?? project?.name ?? "";
  const initialLook = Boolean(
    project &&
      !project.making &&
      !overlaid &&
      (presented || !firstVisit) &&
      project.lookProject &&
      project.revision &&
      // Only a new app, read from its history: never an app changed since it was made (T1163).
      project.asMade &&
      !guideOff() &&
      !seenLook(lookApp) &&
      lookFinished !== lookApp,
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
  shownIR.current = spec.ir;
  // Smith's presentation of the app (smith-first.md §3).
  const parts = useMemo(
    () => (spec.ir ? present(spec.ir, spec.auth, spec.content) : []),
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
  const catchUp = async () => {
    const next = await api.project().catch(() => undefined);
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

  // Changes go one after the other: one made while another is still being applied (two Look
  // controls clicked quickly) waits for it, instead of being refused while the first one's
  // "Last change" covers the refusal.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const inTurn =
    <A extends unknown[], R>(task: (...args: A) => Promise<R>) =>
    (...args: A): Promise<R> => {
      const turn = queue.current.then(() => task(...args));
      queue.current = turn.catch(() => undefined);
      return turn;
    };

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

  const applyVersion = inTurn(async (commit: string, revision: string, plan: string) => {
    setBusy(true);
    try {
      const result = await api.applyVersion(commit, revision, plan).catch((error: Error) => ({
        ok: false as const,
        output: error.message,
      }));
      if (!result.ok) {
        setVersionApply({ commit, revision, result });
        if (!("plan" in result)) await catchUp();
        return;
      }
      setVersionApply(undefined);
      if (old?.commit === commit) await backToCurrent(true);
      await catchUp();
      setMessage({ ok: true, text: "Applied the version.", change: true });
      reveal("change-applied");
    } finally {
      setApplyingVersion(false);
      setBusy(false);
    }
  });

  /** Applies an operation; a change that loses data first asks for confirmation. */
  const run = inTurn(
    async (
      name: string,
      args: Record<string, unknown>,
      confirm?: boolean,
      file?: { path: string; data: string },
      envelope?: OperationEnvelope,
      fromGuide = false,
    ) => {
      if (!fromGuide) pauseGuide();
      const before = project?.trace[0]?.id;
      setBusy(true);
      setMessage(undefined);
      let result: Awaited<ReturnType<typeof api.operation>>;
      try {
        result = await api.operation(name, args, confirm ?? false, file, envelope);
      } catch (error) {
        setMessage({ ok: false, text: (error as Error).message, failure: true });
        return false;
      } finally {
        setBusy(false);
      }
      if (result.confirmation) {
        setPending({
          name,
          args,
          file,
          impact: result.confirmation.impact,
          envelope: { ...envelope, confirmationDigest: result.confirmation.digest },
        });
        return false;
      }
      setPending(undefined);
      if (result.ok) {
        const last = (await catchUp())?.trace[0];
        if (!fromGuide && last && !last.isUndo && !last.undone && last.id !== before)
          reveal("change-applied");
      }
      // A change with nothing to make has no summary: its last line says so.
      const summary = result.ok
        ? (result.summary ??
          result.output
            .split("\n")
            .filter((l) => l.trim())
            .at(-1) ??
          "Done.")
        : plainRefusal(result.output);
      // Said in the words the Changes window uses.
      const plain =
        result.ok && spec.ir ? describeChange(name, args, spec.ir, spec.content) : undefined;
      setMessage({
        ok: result.ok,
        text: plain ?? summary,
        change: result.ok,
        report: result.report,
        failure: Boolean(result.report),
        diagnostics: result.diagnostics,
      });
      return result.ok;
    },
  );

  const undo = inTurn(async (confirmation?: string) => {
    // What is undone: the newest change that is still in place.
    const last = project?.trace.find((e) => !e.undone && !e.isUndo)?.operation;
    const plain =
      last && spec.ir ? describeChange(last.op, last.args, spec.ir, spec.content) : undefined;
    setBusy(true);
    const result = await api.undo(confirmation).catch((e: Error) => ({
      ok: false,
      output: e.message,
      needsConfirm: false,
      undoPreview: undefined,
    }));
    if (result.needsConfirm && result.undoPreview) {
      setPending({
        name: "undo",
        args: {},
        impact: `Undo “${result.undoPreview.subject}”? ${result.undoPreview.warning}`,
        undoConfirmation: result.undoPreview.confirmation,
      });
      setBusy(false);
      return;
    }
    setPending(undefined);
    if (result.ok) await catchUp();
    setBusy(false);
    setMessage({
      ok: result.ok,
      text: result.ok && plain ? `Undid: ${plain}` : plainRefusal(result.output),
    });
  });

  // The Changes window's X: these changes undone, the newest first (studio-v3.md §3). An earlier
  // change is reversed as a new change, or refused in the validator's words when a later one
  // depends on it; one that loses data asks first.
  const undoChanges = inTurn(async (ids: string[], confirm?: boolean, confirmation?: string) => {
    setBusy(true);
    setMessage(undefined);
    let said = "";
    let ok = true;
    for (const [at, id] of ids.entries()) {
      const entry = project?.trace.find((t) => t.id === id);
      // The confirmation is for the change that asked (the first left), not the ones after it.
      const result = await api
        .undoChange(id, confirm === true && at === 0, at === 0 ? confirmation : undefined)
        .catch((e: Error) => ({
          ok: false,
          output: e.message,
          needsConfirm: false,
          undoPreview: undefined,
          summary: undefined,
        }));
      if (result.needsConfirm) {
        setPending({
          name: "undo",
          args: {},
          impact: result.undoPreview?.warning ?? result.summary ?? "",
          undo: ids.slice(at),
          undoConfirmation: result.undoPreview?.confirmation,
        });
        ok = false;
        break;
      }
      if (!result.ok) {
        said = plainRefusal(result.output);
        ok = false;
        setPending(undefined);
        break;
      }
      // In the Changes window's words: the operation's where it has them, else its own.
      const plain =
        (entry?.operation && spec.ir
          ? describeChange(entry.operation.op, entry.operation.args, spec.ir, spec.content)
          : undefined) ?? entry?.description;
      said = `Undid: ${plain ?? "the change"}`;
    }
    if (ok) setPending(undefined);
    await catchUp();
    setBusy(false);
    if (said) setMessage({ ok, text: said });
  });

  const redo = inTurn(async () => {
    setBusy(true);
    const result = await api
      .redo()
      .catch((e: Error) => ({ ok: false, output: e.message, summary: undefined }));
    setBusy(false);
    setMessage({
      ok: result.ok,
      text: result.ok
        ? `Redid: ${result.summary ?? result.output.split("\n")[0] ?? ""}`
        : (result.output.split("\n")[0] ?? ""),
    });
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
      if (document.querySelector("dialog.look-editor-dialog[open]")) return;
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
      if (!isPreviewMessage(e)) return;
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
  }, []);

  // The guide, once per project in this browser (docs/design/studio-guide.md): after the making
  // screen, never with ?guide=off; Guide in the header shows it again. Code's tour when Code is
  // the first window.
  const [guiding, setGuiding] = useState(false);
  const [guideStarted, setGuideStarted] = useState(false);
  const guideChange = useRef(changeKey);
  const guideBlocked =
    message?.ok === false ||
    Boolean(pending) ||
    spec.diagnostics?.some((d) => d.severity === "error");
  const tour = manual === "code" && slotOf("code") !== undefined && !narrow ? "code" : "nocode";
  // The first tour waits for the preview's page (its second stop points at the running app),
  // or twenty seconds when the preview is slow to start.
  const [previewUp, setPreviewUp] = useState(false);
  // The preview's page has said it is there: the overlay's way out (smith-first.md §12.1).
  const [previewRuns, setPreviewRuns] = useState(false);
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
  const pauseGuide = () => {
    setGuiding(false);
    setGuideLine(undefined);
    setLit(undefined);
  };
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
    if (guideBlocked || (!guideDemo.current && changeKey !== guideChange.current)) pauseGuide();
    else if (guideDemo.current) guideChange.current = changeKey;
  }, [guiding, guideBlocked, changeKey]);
  // On a phone too: the guide switches to a stop's window and says it at the window's foot.
  const smithSays = narrow || floating || slotOf("smith") !== undefined;
  // What the draft assumed (smith-first.md §4), kept from the making for Smith to ask at its
  // part, for the browser tab's session.
  // Kept with the app's name: another app opened in the same tab has its own.
  const app = project?.name;
  const [assumptions, setAssumptions] = useState<Assumption[]>([]);
  useEffect(() => {
    if (!app) return;
    try {
      const kept = JSON.parse(sessionStorage.getItem("smithable:assumptions") ?? "null") as {
        app?: string;
        assumptions?: Assumption[];
      } | null;
      setAssumptions(kept?.app === app ? (kept.assumptions ?? []) : []);
    } catch {
      setAssumptions([]);
    }
  }, [app]);
  const madeAssumptions = project?.making?.assumptions;
  // biome-ignore lint/correctness/useExhaustiveDependencies: kept when a making gives them
  useEffect(() => {
    if (!madeAssumptions?.length) return;
    setAssumptions(madeAssumptions);
    try {
      sessionStorage.setItem(
        "smithable:assumptions",
        JSON.stringify({ app, assumptions: madeAssumptions }),
      );
    } catch {}
  }, [madeAssumptions]);
  // A new project: Smith presents it on the overlay, Studio loading behind; the overlay closes on
  // the person's word, then the guide (smith-first.md §12.1). A reload between the two gives the
  // guide alone; an app with nothing to present goes straight to the guide.
  const studioQuestion = useStudioQuestion({
    app: project?.name,
    spec: project?.files.spec,
    auth: project?.files.auth,
    ready:
      !project?.making &&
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
  });
  const questionWaiting =
    Boolean(studioQuestion) &&
    (floating
      ? !panelOpen
      : narrow
        ? !phoneSmithSheet &&
          (phoneWindow !== "smith" || (phone.changesUnderSmith && phoneSub !== "smith"))
        : slotOf("smith") === undefined);
  const show = usePresentation(parts, assumptions, layer === "overlay");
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
  const decided = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the app is read
  useEffect(() => {
    if (!firstVisit || pickingLook || decided.current || !spec.ir) return;
    decided.current = true;
    if (!parts.length || seenOverlay(project?.name ?? "")) return setPresented(true);
    setLayer("overlay");
    show.start();
  }, [firstVisit, spec.ir, pickingLook]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once the preview is up and the overlay is closed
  useEffect(() => {
    if (firstVisit && previewUp && presented && !initialLook && !pickingLook) startGuide();
  }, [firstVisit, previewUp, presented, initialLook, pickingLook]);
  // The preview running behind: said with the next part.
  // biome-ignore lint/correctness/useExhaustiveDependencies: when it starts to run
  useEffect(() => {
    if (previewRuns && layer === "overlay") show.markRuns();
  }, [previewRuns]);
  // Closing: the parts not said are not said; the thread moves to Smith's place while the
  // backdrop lifts.
  const closeOverlay = () => {
    if (layer !== "overlay") return;
    try {
      if (project) localStorage.setItem(presentedKey(project.name), "1");
    } catch {}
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
  const [guided, setGuided] = useState(false);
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
  // Changes opened from Smith's answer (ask-flows.md §8): at a line, or at the top.
  const showChanges = (id?: string) => {
    const at = id ?? project?.trace[0]?.id;
    if (at) setChangesAt({ id: at, at: Date.now() });
    pauseGuide();
    setChangesView("details");
  };
  if (!project) return <p className="p-6 text-sm text-quiet">Opening the project…</p>;
  const button = selectedButton(selectedPart, spec);
  const navigation = selectedNavigation(selectedPart, spec);
  const section = selectedSection(selectedPart, spec);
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
        {...(project.ai ? { ai: project.ai } : {})}
        {...(project.aiEu ? { aiEu: true } : {})}
        {...(project.aiPrivacy ? { aiPrivacy: project.aiPrivacy } : {})}
        stage={stage}
        show={show}
        previewRuns={previewRuns}
        onClose={closeOverlay}
        peopleRunning={people?.running}
        guiding={guiding && !guideBlocked}
        guide={
          guiding && !guideBlocked && guideInSmith && (!narrow || phoneWindow === "smith")
            ? guideLine
            : undefined
        }
        assumptions={assumptions}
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
        trace={project.trace}
        onShowChanges={showChanges}
        onFeedback={setFeedback}
        speech={project.speech ?? []}
        onAudioActivity={setAudio}
        // A milestone named or an undo from Smith: the windows read the history again.
        onDone={() => void refresh()}
        onChangeApplied={() => reveal("change-applied")}
        onBeginChange={pauseGuide}
        studioQuestion={studioQuestion}
        questionVisible={stage === "overlay" || smithVisible}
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
  const smithVisible = lookAlone
    ? false
    : floating
      ? panelOpen && side !== "fold"
      : narrow
        ? phoneSmithSheet ||
          (phoneWindow === "smith" && (!phone.changesUnderSmith || phoneSub === "smith"))
        : slotOf("smith") !== undefined;
  const onCall = Boolean(audio && audio.call !== "idle");
  const listening = Boolean(audio && (audio.listening || audio.call === "active"));
  const speakingHidden = !smithVisible && Boolean(audio?.speaking);
  const audioHidden = !smithVisible && (onCall || listening || speakingHidden);
  const hideSmith = () => {
    if (floating) setPanelOpen(false);
    else if (narrow) showWindow("preview");
    else setSmithHidden(true);
    hint.reveal("smith-hidden");
  };
  const toggleSmith = () => {
    if (smithVisible) {
      hideSmith();
      return;
    }
    hint.dismiss("smith-hidden");
    if (floating) {
      setPanelOpen(true);
    } else if (narrow) {
      setPhoneSub("smith");
      showWindow("preview");
      setPhoneSmithSheet(true);
    } else {
      workIn("smith");
    }
  };
  const guideInSmith = smithSays && (!floating || (panelOpen && side !== "fold"));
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
            true,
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
  const hintAt = (at: Hint | readonly Hint[]) => (
    <StudioHint at={at} active={hint.active} dismiss={hint.dismiss} />
  );
  const publishHint = hint.active === "publish-opened" ? hintAt("publish-opened") : undefined;
  const lookAction = project.lookProject && (
    <ToolbarButton
      label="Look"
      hint={!narrow ? hintAt("look-kept") : undefined}
      text={narrow}
      pressed={lookOpen}
      disabled={!lookOpen && (busy || Boolean(pickingLook) || !spec.plugins)}
      onClick={() => {
        if (lookOpen) return setLookOpen(false);
        hint.dismiss("look-kept");
        pauseGuide();
        showWindow("preview");
        if (spec.ux) setLookOpen(true);
        else setEditingLook({ project, path: keptPage() });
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
      hint.dismiss("settings-opened");
      if (narrow) showWindow("preview");
      else setSettingsOpen(false);
      return;
    }
    if (narrow) showWindow("nocode");
    else workIn("nocode");
    reveal("settings-opened");
  };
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
          if (!named.ok) setMessage({ ok: false, text: named.output });
          await refresh();
        }}
      />
    </div>
  );
  const outboxAction = (
    <ToolbarButton label="Outbox" onClick={() => setOutbox(true)} text={narrow}>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </ToolbarButton>
  );
  const helpAction = (
    <ToolbarButton label="Help" pressed={help} onClick={() => setHelp(!help)} text={narrow}>
      <circle cx="12" cy="12" r="9" />
      <path d="M9 9a3 3 0 0 1 6 0c0 2-3 2-3 4m0 3h.01" />
    </ToolbarButton>
  );
  const mediaAction = (
    <ToolbarButton label="Media library" text={narrow} onClick={() => setMediaOpen(true)}>
      <path d="M4 5h16v14H4zM4 15l4-4 4 4 3-3 5 5M15 9h.01" />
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
  return (
    <CodeModeContext.Provider value={codeMode}>
      <div className={cx("h-full", motion && "motion")}>
        {mediaOpen && (
          <PhotoLibrary
            close={() => setMediaOpen(false)}
            places={mediaPlaces({ content: project?.files.content })}
            // A use opens its section's form, as a click on the section in the preview does (T1818).
            show={([, page, name, ...rest]) => {
              const concept = `section:${page}.${name}`;
              setMediaOpen(false);
              setSelectedPart({
                type: "select",
                concept,
                // The section's own picture opens at its picture; an item's or a video's at the form.
                part: rest.length === 1 ? "picture" : null,
                page: page ?? null,
                columns: null,
              });
              // After the library is gone and Studio behind it no longer inert.
              setTimeout(() => {
                reselectInPreview(concept);
                reveal("selection");
              }, 0);
            }}
          />
        )}
        {/* Behind the overlay Studio loads as ever, taking no click or key (smith-first.md §12.1). */}
        <div
          inert={overlaid || undefined}
          className={cx("flex h-full flex-col", pickingLook && "first-look-workspace")}
        >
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

                    <Button
                      variant="ghost"
                      className="justify-start"
                      onClick={() => setPeopleOpen(true)}
                    >
                      Sample users{people?.running ? " (running)" : ""}
                    </Button>
                    {project.admin && (
                      <Button
                        variant="ghost"
                        className="justify-start"
                        onClick={() => setLabOpen(true)}
                      >
                        Content lab
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      className="justify-start"
                      onClick={() => setFeedback("")}
                    >
                      Leave feedback
                    </Button>
                  </ToolbarMore>
                  <div className="relative shrink-0">
                    <button
                      type="button"
                      ref={smithFace}
                      aria-label={questionWaiting ? "Smith, a question is waiting" : "Smith"}
                      aria-describedby={audioHidden ? "smith-hidden-audio" : undefined}
                      aria-pressed={smithVisible}
                      disabled={lookAlone}
                      title={smithVisible ? "Hide Smith" : "Show Smith"}
                      onClick={toggleSmith}
                      className={cx(
                        "smith-chip relative -my-1 flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-full border",
                        smithVisible
                          ? "border-accent bg-accent-soft"
                          : speakingHidden
                            ? "border-accent bg-accent-soft ring-2 ring-accent/40"
                            : "border-line hover:border-accent",
                      )}
                    >
                      <span className="scale-[0.8]">
                        <SmithFace mood={guiding ? "pointing" : "waiting"} />
                      </span>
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
                    <div className="absolute top-full right-0 z-[65] mt-2 w-max max-w-[80vw] space-y-1">
                      {audioHidden && audio && (
                        <div className="flex items-center gap-2 rounded-md border border-line bg-panel px-3 py-2 text-sm shadow-lg">
                          <span id="smith-hidden-audio" role="status">
                            {speakingHidden
                              ? "Smith is speaking"
                              : audio.call === "starting"
                                ? callStartingNote
                                : "Listening"}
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
                      <StudioHint
                        at="smith-hidden"
                        active={hint.active}
                        dismiss={hint.dismiss}
                        returnFocus={() => smithFace.current?.focus()}
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          </header>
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
              {fixLine}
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
                  "flex items-center gap-3 border-b px-4 py-2 text-sm",
                  pending
                    ? "border-amber-200 bg-amber-50"
                    : message?.ok
                      ? "border-green-200 bg-green-50"
                      : "border-red-200 bg-red-50",
                )}
              >
                <span className="min-w-0 flex-1 whitespace-pre-wrap">
                  {pending ? pending.impact : message?.text}
                </span>
                {pending ? (
                  <>
                    <Button
                      variant="danger"
                      disabled={busy}
                      onClick={() =>
                        pending.undo
                          ? undoChanges(pending.undo, true, pending.undoConfirmation)
                          : pending.undoConfirmation
                            ? undo(pending.undoConfirmation)
                            : run(pending.name, pending.args, true, pending.file, pending.envelope)
                      }
                    >
                      Apply anyway
                    </Button>
                    <Button variant="ghost" onClick={() => setPending(undefined)}>
                      Cancel
                    </Button>
                  </>
                ) : message?.change ? (
                  // The change is the latest one, so undo takes back exactly it.
                  <Button variant="ghost" disabled={busy} onClick={() => void undo()}>
                    Undo this change
                  </Button>
                ) : (
                  <>
                    {message?.failure && (
                      <Button variant="ghost" onClick={() => setTroubleshooting(true)}>
                        Troubleshoot
                      </Button>
                    )}
                    <Button variant="ghost" onClick={() => setMessage(undefined)}>
                      Dismiss
                    </Button>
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
              error={message.text}
              canUndo={project.trace.some((t) => !t.undone && !t.isUndo)}
              onReport={() => setReporting(true)}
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
                )
              }
              onClose={() => setOutbox(false)}
            />
          )}
          {peopleOpen && (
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
          )}
          {guideStarted && !project.making && (
            // Made again for the other way's tour, which finds its own places.
            <Suspense fallback={null}>
              <Guide
                key={touring}
                app={project.name}
                active={guiding && !guideBlocked}
                stops={TOURS[touring]}
                onEnd={() => {
                  setGuiding(false);
                  setGuideStarted(false);
                  setGuided(true);
                  if (beforeGuide.current) {
                    setSettingsOpen(beforeGuide.current.settingsOpen);
                    setLeftClosed(beforeGuide.current.leftClosed);
                    setChangesBeside(beforeGuide.current.changesBeside);
                    setManual(beforeGuide.current.manual);
                  }
                  beforeGuide.current = undefined;
                  setLit(undefined);
                  if (narrow) showWindow("smith");
                }}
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
              <Making making={project.making} project={project} />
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
                    version={version}
                    updating={updating || busy}
                    selecting={selecting}
                    shiftSelecting={shiftSelect}
                    inCode={selectingCode}
                    addressHost={addressHost}
                    onShowPage={openPreviewWindow}
                    highlight={highlight}
                    pages={pages}
                    go={go}
                    previewingAs={previewingAs}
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
                            onChange={setPhoneSub}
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
                                onChange={(event) => setCodeMode(event.target.checked)}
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
                            <NoCode
                              key={w}
                              project={project}
                              spec={spec}
                              run={run}
                              place={place.nocode}
                              onPlace={nocodePlace}
                              target={partToOpen}
                              onTargetOpened={() => setPartToOpen(undefined)}
                              onLook={(target) =>
                                setEditingLook({
                                  project,
                                  path: keptPage(),
                                  ...(target ? { target } : {}),
                                })
                              }
                              followingBlocked={
                                busy || guideStarted || Boolean(editingLook) || show.going
                              }
                              following={following}
                            />
                          ) : w === "code" ? (
                            <Suspense
                              key={w}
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
                                onLook={() => {
                                  setEditingLook({ project, path: keptPage() });
                                }}
                              />
                            </Suspense>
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
          <FirstLook
            // The project as it is now, not as it was when the picker opened: its revision and
            // look project move with the app, and a Keep refused on old ones is refused for good.
            project={project?.name === pickingLook.project.name ? project : pickingLook.project}
            spec={spec}
            preset={pickingLook.preset}
            aiBadge={spec.ux?.aiBadge}
            onRefresh={refreshLook}
            onClose={({ error, kept }) => {
              const finishedApp = pickingLook.project.localDir ?? pickingLook.project.name;
              try {
                localStorage.setItem(lookSeenKey(finishedApp), "1");
              } catch {}
              setLookFinished(finishedApp);
              setPickingLook(undefined);
              if (kept) setLookWasKept(true);
              if (error) setMessage({ ok: false, text: error });
            }}
          />
        )}
        {lookOpen && spec.ux && (
          <LookPanel
            key={project.lookProject}
            project={project}
            spec={spec}
            place={narrow ? "sheet" : lookRight ? "right" : "left"}
            onRefresh={refreshLook}
            onClose={({ error, customize, kept }) => {
              setLookOpen(false);
              if (kept) {
                if (customize) setLookWasKept(true);
                else reveal("look-kept");
              }
              if (error) setMessage({ ok: false, text: error });
              if (customize) setEditingLook({ project, path: keptPage(), fromLook: customize });
            }}
          />
        )}
        {editingLook && (
          <Suspense fallback={<p role="status">Opening look editor…</p>}>
            <LookEditorDialog
              project={editingLook.project}
              liveProject={project}
              spec={spec}
              run={run}
              liveBusy={busy}
              initialTarget={editingLook.target}
              path={editingLook.path}
              {...(editingLook.fromLook ? { fromLook: editingLook.fromLook } : {})}
              onClose={(result) => {
                setEditingLook(undefined);
                if (result?.undone) void refreshLook();
                if (result?.error) setMessage({ ok: false, text: result.error });
              }}
            />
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
                show.said >= parts.length ? previewRuns && closeOverlay() : show.next()
              }
              onSkip={closeOverlay}
              onClosed={() => {
                setLayer(floating ? "panel" : undefined);
                setPresented(true);
                if (narrow) showWindow("smith");
              }}
              onFold={() => setPanelOpen(false)}
              onHide={hideSmith}
              onDock={dock}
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
            onClose={closeRelease}
            summary={
              <SummaryTab
                sections={sections}
                onOpen={(link) => {
                  closeRelease();
                  pauseGuide();
                  if (link.in === "code") {
                    window.dispatchEvent(
                      new CustomEvent(SHOW_CODE, { detail: { file: link.file, path: link.path } }),
                    );
                    return;
                  }
                  setPartToOpen(link.part);
                  if (narrow) showWindow("nocode");
                  else workIn("nocode");
                }}
              />
            }
            map={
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
            publishHint={publishHint}
            onConfirm={() => void checkPublish(releaseView)}
            onClose={closeRelease}
          />
        )}
        {section && (
          <SelectedSection
            key={selectedPart?.concept}
            section={section}
            project={project}
            refresh={refreshLook}
            close={clearSelection}
            atPicture={selectedPart?.part === "picture"}
            ask={() => workIn("smith")}
            position={sectionPosition}
            measured={setSectionHeight}
            reveal={revealSelection}
          />
        )}
        {button && (
          <SelectedButton
            key={selectedPart?.concept}
            button={button}
            run={run}
            close={clearSelection}
            host={smithVisible && !overlaid ? selectionHost : undefined}
            position={narrow ? undefined : selectionPosition}
            reveal={revealSelection}
          />
        )}
        {navigation && (
          <SelectedNavigation
            key={selectedNavigationKey(selectedPart?.concept, navigation)}
            part={navigation}
            run={run}
            close={clearSelection}
            position={narrow ? undefined : selectionPosition}
            go={(path) => {
              clearSelection();
              openPreviewWindow();
              setGo((previous) => ({ path, key: (previous?.key ?? 0) + 1 }));
            }}
          />
        )}
      </div>
    </CodeModeContext.Provider>
  );
}

function ToolbarGlyph({ children }: { children: React.ReactNode }) {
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

function ToolbarButton({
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
  children: React.ReactNode;
  text?: boolean;
  disabled?: boolean;
  pressed?: boolean;
  hint?: React.ReactNode;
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

function ToolbarMore({ children, hint }: { children: React.ReactNode; hint?: React.ReactNode }) {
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

/** The windows a slot holds (the view with No code and Code: the one it shows, chosen by the caller). */
const windowsIn = (content: SlotContent, manual: ManualView = "nocode"): WindowId[] =>
  content === "smith+changes" ? ["smith", "changes"] : content === "manual" ? [manual] : [content];

/** A slot's grid area. */
const area = (slot: number | undefined) => (slot === undefined ? undefined : "abcdef"[slot]);

/**
 * A phone's row of windows: the window shown fills the screen and the row follows a sideways
 * finger (A 173); vertical panning stays the content's. On a wide screen, the grid alone.
 */
function PhoneRow({
  narrow,
  pan,
  children,
}: {
  narrow: boolean;
  pan: React.HTMLAttributes<HTMLDivElement>;
  children: React.ReactNode;
}) {
  // The same element on both sides of the breakpoint: a fragment on a wide screen made the grid
  // and the preview's frame anew at each crossing, and the preview was white while it reloaded.
  if (!narrow) return <div className="contents">{children}</div>;
  return (
    <div
      className="relative min-h-0 flex-1 overflow-hidden"
      style={{ touchAction: "pan-y" }}
      // A place brought into view (the guide's) must not scroll the row sideways: the row's
      // own transform says which window shows.
      onScroll={(e) => {
        e.currentTarget.scrollLeft = 0;
      }}
      {...pan}
    >
      {children}
    </div>
  );
}

const phonePaneNames = {
  smith: "Smith",
  preview: "the app",
  manual: "settings",
};

function PhoneArrow({
  side,
  window,
  show,
}: {
  side: "left" | "right";
  window: PhoneWindow;
  show: (window: PhoneWindow) => void;
}) {
  const label = `Show ${phonePaneNames[window]}`;
  // As narrow as a generated app's phone gutter (20 px), so it covers no card; 44 px tall to tap
  // (T1656).
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={() => show(window)}
      className={cx(
        "absolute top-1/2 z-40 flex h-11 w-5 -translate-y-1/2 items-center justify-center border border-line bg-panel text-lg text-fg shadow-xs hover:bg-subtle focus-visible:outline-2 focus-visible:outline-accent",
        side === "left" ? "left-0 rounded-r" : "right-0 rounded-l",
      )}
    >
      <span aria-hidden="true">{side === "left" ? "‹" : "›"}</span>
    </button>
  );
}

/** The arrows at the preview's edges: hide the window beside it for a while, and bring it back. */
function PreviewArrows({
  left,
  right,
}: {
  left?: { hidden: boolean; toggle: () => void };
  right?: { hidden: boolean; toggle: () => void };
}) {
  const arrow = (side: "left" | "right", state: { hidden: boolean; toggle: () => void }) => {
    const points = (side === "left") !== state.hidden ? "‹" : "›";
    const name = `${state.hidden ? "Show" : "Hide"} the window on the ${side}`;
    return (
      <button
        type="button"
        aria-label={name}
        title={name}
        onClick={state.toggle}
        className={cx(
          "absolute top-1/2 z-10 flex h-10 w-4 -translate-y-1/2 items-center justify-center border border-line bg-panel text-xs text-muted shadow-xs hover:text-fg",
          side === "left" ? "left-0 rounded-r" : "right-0 rounded-l",
        )}
      >
        {points}
      </button>
    );
  };
  return (
    <>
      {left && arrow("left", left)}
      {right && arrow("right", right)}
    </>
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

/** Whether this browser has seen Smith present this app on the overlay. */
function seenOverlay(app: string): boolean {
  try {
    return localStorage.getItem(presentedKey(app)) === "1";
  } catch {
    return false;
  }
}

/** Whether this browser has seen the guide for this app. */
function seenGuide(app: string): boolean {
  try {
    return localStorage.getItem(doneKey(app)) === "1";
  } catch {
    return false;
  }
}
