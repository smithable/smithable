// Describe a change in your own words: a model proposes operations, and every proposal is shown
// first, in the summary's words, and waits for Apply (Johan, 2026-10-11: one click more is the
// design); Discard, or Refine it in a few more words (ARCHITECTURE §9.4).

import {
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  type AskAround,
  type Assumption,
  api,
  type Project,
  type Proposal,
  type Result,
  type StyleProposal,
  type TraceEntry,
} from "../api";
import { boxTakesAsked, nextWaiting } from "../asked";
import { ChatLog } from "../chat/Chat";
import { useCloser } from "../closer";
import { type ReportOf, ReportThis } from "../Feedback";
import type { GuideChip, GuideLine } from "../GuideTour";
import { lastLine } from "../history";
import { asksForIdea } from "../ideas";
import { usageReceipt } from "../receipt";
import { plainAskFailure, plainRefusal } from "../refusal";
import { UPDATE_FIRST } from "../StoppedNotice";
import { afterEdit, type Heard } from "../speech/heard";
import {
  afterTypedEdit,
  heardFinal,
  heardInterim,
  type Interim,
  noInterim,
} from "../speech/interim";
import { SpeechControls } from "../speech/SpeechControls";
import { type Speech, speechOff } from "../speech/useSpeech";
import type { StudioQuestion } from "../studio-questions";
import { Button, cx } from "../ui";
import type { Ideas } from "../useIdeas";
import { smithTestFinding } from "../verified";
import { AiNotice } from "./AiNotice";
import { type AskDraft, keepAskDraft, readAskDraft } from "./ask-draft";
import { askInOrder, clearsAskDraft, receiveAsk } from "./ask-order";
import {
  beforeGap,
  feedbackRequest,
  followUp,
  type LookAbout,
  lookLine,
  lookRequest,
  peopleCommand,
} from "./ask-rules";
import { type Beta, BetaLines, InviteChip, useMinutesLeft } from "./Beta";
import { CHIP, CHIP_MAIN, MINE, SMITHS } from "./chat-style";
import type { DocsHit } from "./docs-search";
import { useHistoryFlow } from "./HistoryFlow";
import { IdeaLine } from "./Ideas";
import {
  AssumptionLine,
  answerFirst,
  answerOf,
  asksIn,
  Greeting,
  greetingText,
  PartDots,
  Presentation,
  type Showing,
} from "./Presentation";
import { leftOut, ProposalView, pausedWords, type ShowMe, type Words } from "./ProposalView";
import { accessWords, type Ready, ReadyAnswer, ReadyChips } from "./Ready";
import { type Mood, SmithFace } from "./SmithFace";
import { StudioQuestionCard } from "./StudioQuestionCard";
import { askConversation, keptWith, type Said, Thread, threadLines, unheard } from "./Thread";
import { UsageBar } from "./UsageBar";
import { ASK_SMITH, HANDED } from "./Wizard";

export { feedbackRequest, followUp, lookLine, lookRequest, peopleCommand } from "./ask-rules";
export type { Beta } from "./Beta";
export {
  answerFirst,
  answerOf,
  asksIn,
  greetingText,
  type Showing,
  usePresentation,
} from "./Presentation";
export { ProposalView, pausedWords, type ShowMe, type Words } from "./ProposalView";
export { PublishState, type Ready } from "./Ready";
export { threadLines } from "./Thread";

/**
 * Smith's box and thread (docs/design/studio-v3.md §2). While the app is being made (`making`), a request is kept for later instead (`waiting`, in Studio's
 * server); once the app is in place each is taken in turn, as if typed then.
 */
/** Where the words box keeps a request not yet sent. */

/** One stop of Smith's walk through the preview (T3184): his line, where he is, what comes next. */
export interface WalkLine {
  text: string;
  at: number;
  count: number;
  chips: GuideChip[];
}

export type AudioActivity = Pick<
  Speech,
  "call" | "listening" | "speaking" | "endCall" | "stopListening"
>;

export interface SpeechInput {
  /** Words heard and not final yet: they show at the end of the box until the final words (or none) replace them. */
  interim: (text: string) => void;
  final: (text: string) => void;
  end: (heard: boolean) => void;
}

export function Ask({
  ai,
  aiUnread,
  aiEu,
  aiPrivacy,
  onWhichAi,
  assumptions = [],
  improvements,
  show,
  stage = "window",
  previewRuns = false,
  previewStuck = false,
  onClose,
  beta,
  guide,
  walk,
  guiding = false,
  onSkipGuide,
  onDone,
  onChangeApplied,
  onUpdateNeeded,
  onBeginChange,
  studioQuestion,
  questionVisible = true,
  words,
  showMe,
  making = false,
  waiting = [],
  selection,
  place,
  onStyle,
  onLook,
  trace,
  ready,
  ideas,
  peopleRunning = false,
  onShowChanges,
  onFeedback,
  speech = speechOff,
  speechInput,
  speechPaused = false,
  introduced = false,
  sharedDraft,
  draftKey,
  draftFrom,
  helpRequest,
  onApplyingChange,
  asked,
  onAsked,
  onTyped,
}: {
  /** Words offered from outside for the box (asked.ts): put there to read and send, never sent. */
  asked?: string;
  /** The offer was answered: put in the box, or not because the person's own words are there. */
  onAsked?: (put: boolean) => void;
  /** The person typed or dictated into the box. */
  onTyped?: () => void;
  /** Initial words for Smith inside the reference creation dialog. Uses its own draft. */
  helpRequest?: string;
  /** Reports a confirmed change in flight to the dialog owning the help view. */
  onApplyingChange?: (applying: boolean) => void;
  /** The controller lives in Studio across the making screen and ready chat. */
  speech?: Speech;
  speechInput?: RefObject<SpeechInput | undefined>;
  speechPaused?: boolean;
  introduced?: boolean;
  sharedDraft?: RefObject<AskDraft | undefined>;
  draftKey?: string;
  draftFrom?: string;
  /** Opens Leave feedback (A 242), with the words said to Smith when there are some. */
  onFeedback?: (prefill: string) => void;
  /** Opens the Changes window, at a change when one is given (ask-flows.md §8). */
  onShowChanges?: (id?: string) => void;
  /** Whether the sample users are running: a bare "stop" is then said to them. */
  peopleRunning?: boolean;
  /** The guide's stop, said as Smith's line with Next and Skip (smith-first.md §7). */
  guide?: GuideLine;
  /** The walk's stop, said as Smith's line with what to see next (T3184). */
  walk?: WalkLine;
  guiding?: boolean;
  onSkipGuide?: () => void;
  onBeginChange?: () => void;
  studioQuestion?: StudioQuestion;
  questionVisible?: boolean;
  /** The hosted beta, said in Smith's words (smith-first.md §8). */
  beta?: Beta;
  /** Smith's presentation of the app, as far as it has gone (usePresentation). */
  show?: Showing;
  /**
   * Where the thread is: the overlay a new project opens on, the floating panel, or a window
   * (smith-first.md §12.1, §12.3).
   */
  stage?: "overlay" | "panel" | "window";
  /** The preview runs: the overlay's last part offers Show me the app. */
  previewRuns?: boolean;
  /** The preview did not come after its tries: the last part offers Studio without it. */
  previewStuck?: boolean;
  /** Show me the app: the overlay closes. */
  onClose?: () => void;
  /** What the draft assumed, asked at the part each concerns (smith-first.md §4). */
  assumptions?: Assumption[];
  /** Made from a website: what got better, said with the app's first part. */
  improvements?: Project["improvements"];
  /** Where Smith's requests may go, for his AI notice (legal-1.0 U6); empty: no model in use. */
  ai?: string[];
  /** Why the AI policy cannot be read: the notice says it, and no model is asked. */
  aiUnread?: string;
  /** Every model Smith may use runs in the EU (the service says so): the notice says it. */
  aiEu?: true;
  /** The privacy page covering Smith's model (the hosted service's); none self-hosted. */
  aiPrivacy?: string;
  /** The notice's "Which AI?" box opened or closed. */
  onWhichAi?: (open: boolean) => void;
  /** The stable spec reference for a part selected in the preview. */
  selection?: string;
  /** The page and section the preview shows: where a style rule may apply (T3060). */
  place?: { page?: string; section?: string };
  /** A style rule placed where the person said: shown over the preview, for Apply or Discard. */
  onStyle?: (style: StyleProposal, request: string) => void;
  /** A request about the look that names nothing: Studio opens the look's controls. */
  onLook?: (about: LookAbout) => void;
  /** A change was made. */
  onDone?: () => void;
  onChangeApplied?: () => void;
  /** The app has to be updated first: true when Studio offers that, in its own bar. */
  onUpdateNeeded?: (result: Result) => boolean;
  words?: Words;
  /** Opens the page where a change shows, when it shows on one (the receipt's Show me). */
  showMe?: ShowMe;
  making?: boolean;
  waiting?: string[];
  /**
   * The change log, shown above the box as a thread with what this tab's session asked that
   * left no change (docs/design/ask-in-studio.md §3); without it, only the box.
   */
  trace?: TraceEntry[];
  /**
   * The ready prompts' answers, made by Studio itself (studio-v3.md §2): the app in words with
   * a way to each part, the advice notes with their fixes, where the app is published.
   */
  ready?: Ready;
  /** Smith's ideas for the app, held by Studio so they outlive this panel's moves. */
  ideas?: Ideas;
}) {
  const scope = helpRequest !== undefined ? ("reference-help" as const) : undefined;
  // A request half written stays when the person looks elsewhere (another tab, a mode) and
  // comes back: kept for the browser tab's session.
  const [request, setRequestState] = useState(() => {
    if (helpRequest !== undefined) return helpRequest;
    if (!draftKey) return "";
    const draft = sharedDraft?.current;
    if (draft && (draft.key === draftKey || draft.key === draftFrom)) return draft.text;
    return readAskDraft(draftFrom ?? draftKey);
  });
  const requestNow = useRef(request);
  requestNow.current = request;
  const draftRevision = useRef(0);
  // The words heard so far and not final yet, shown at the end of the box (T4350), followed through typed edits.
  const interimNow = useRef<Interim>(noInterim());
  // Where the caret was, to put back when the words heard moved it to the end.
  const caret = useRef<Heard>(undefined);
  // Which stretches of the box were dictated (T4186), kept with the draft so they follow it to another
  // Smith on the page; the words are not kept. Moved along by each typed edit and heard words (below);
  // any other way the box gets its words (a click, a ready prompt, a replacement) leaves none.
  const heard = useRef<Heard[]>(
    sharedDraft?.current?.key === draftKey ? (sharedDraft?.current?.heard ?? []) : [],
  );
  // The selection when a typed edit began, to tell a replacement from an insertion.
  const selected = useRef<Heard>(undefined);
  const setRequest = (text: string, stretches: Heard[] = []) => {
    draftRevision.current++;
    if (!text) interimNow.current = noInterim();
    heard.current = stretches;
    setRequestState(text);
    if (!draftKey || helpRequest !== undefined) return;
    if (sharedDraft) sharedDraft.current = { key: draftKey, text, heard: stretches };
    keepAskDraft(draftKey, text);
  };
  // A pending reply must not erase words typed or dictated after it was sent.
  const clearRequest = (revision: number) => {
    if (draftRevision.current === revision) setRequest("");
  };
  const [proposal, setProposal] = useState<Proposal>();
  const proposalRevision = useRef(0);
  // A ready prompt's answer, shown until another request.
  const [local, setLocal] = useState<"next" | "publish">();
  // A question's answer from the docs: the parts found, or that the docs cannot be reached.
  const [docs, setDocs] = useState<DocsHit[] | "unreachable">();
  // Late docs and test results belong only to the last request.
  const latestAsk = useRef(0);
  // The last request and when, for the follow-up rule: a short line or one that leans on it
  // ("yes", "the second one", "also for orders") goes with it; anything else stands alone.
  const last = useRef<{ text: string; at: number; question: boolean }>(undefined);
  const [said, setSaid] = useState<Said[]>([]);
  /** The thread's lines said aloud, or there before this panel: nothing in it is read out again. */
  const linesHeard = useRef(new Set<string | Said>());
  /** The lines this panel wrote itself: new until they are said, also where the save is faster. */
  const ownLines = useRef<Said[]>([]);
  /** Takes the conversation as it is kept: every line this panel did not write is an old one. */
  const takeKept = useCallback((kept: Said[]) => {
    const lines = keptWith(kept, ownLines.current);
    for (const line of lines) if (!ownLines.current.includes(line)) linesHeard.current.add(line);
    setSaid(lines);
  }, []);
  const saidRevision = useRef(0);
  const startedAsking = useRef(false);
  useEffect(() => {
    if (helpRequest !== undefined) return;
    let active = true;
    const revision = saidRevision.current;
    void api.said().then(
      (kept) => {
        if (active && saidRevision.current === revision) takeKept(kept.said);
      },
      () => undefined,
    );
    void api.openQuestion().then(
      ({ question, request }) => {
        if (!active || startedAsking.current || !question || request === undefined) return;
        last.current = { text: request, at: Date.now(), question: true };
        setProposal(question);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [helpRequest, takeKept]);
  const say = (request: string, reply: string) => {
    const revision = ++saidRevision.current;
    const line = { at: new Date().toISOString(), request, reply };
    ownLines.current.push(line);
    setSaid((list) => [...list, line]);
    if (helpRequest !== undefined) return;
    void api.said({ request, reply }).then(
      (kept) => {
        if (saidRevision.current === revision) takeKept(kept.said);
      },
      () => undefined,
    );
  };
  const sayFailure = (
    text: string,
    revision: number,
    failed: Parameters<typeof plainAskFailure>[0],
    fromDraft = true,
  ) => {
    const reply = plainAskFailure(
      failed,
      fromDraft && draftRevision.current === revision && requestNow.current.trim().length > 0,
    );
    if (trace) say(text, reply);
    else setOutput(reply);
  };
  const dismissQuestion = (id: string) => {
    if (helpRequest === undefined) void api.dismissQuestion(id).catch(() => undefined);
  };
  const [busy, setBusy] = useState(false);
  // The request being read, by a name of its own: "Looking closer…" is said of that one only.
  const [turn, setTurn] = useState<string>();
  const closer = useCloser(turn);
  const [output, setOutput] = useState("");
  // The next waiting request, once the app is in place and the box is free: out of the list
  // first, so another page does not take it too.
  const taking = useRef(false);
  /** The waiting request that could not be taken: left alone until the person sends something. */
  const notTaken = useRef<string>(undefined);
  useEffect(() => {
    // Only a page someone is looking at takes it, so two open tabs do not both take the first.
    if (guiding || making || busy || proposal || document.visibilityState !== "visible") return;
    const next = nextWaiting(waiting, requestNow.current, notTaken.current);
    if (next === undefined || taking.current) return;
    taking.current = true;
    requestNow.current = next;
    setRequest(next);
    const revision = draftRevision.current;
    void api
      .waiting({ remove: 0 })
      .then(
        () => propose(next, revision),
        (error: Error) => {
          notTaken.current = next;
          clearRequest(revision);
          setOutput(
            `I could not start on your waiting request "${next}" (${error.message}). I try it again after the next thing you send me, or when you reload the page.`,
          );
        },
      )
      .finally(() => {
        taking.current = false;
      });
  });

  // Words handed over by the creation wizard's "Ask Smith for help": said now, or kept until
  // this panel is on screen to take them.
  const proposeRef = useRef<(text: string) => void>(() => {});
  const helpTaken = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, and when the making ends
  useEffect(() => {
    if (helpRequest !== undefined) {
      if (!helpTaken.current) {
        helpTaken.current = true;
        proposeRef.current(helpRequest);
      }
      return;
    }
    const take = () => {
      // While the app is made the words wait for this panel's next turn.
      if (making) return;
      let text: string | null = null;
      try {
        text = sessionStorage.getItem(HANDED);
        sessionStorage.removeItem(HANDED);
      } catch {}
      if (!text) return;
      setRequest(text);
      proposeRef.current(text);
    };
    take();
    window.addEventListener(ASK_SMITH, take);
    return () => window.removeEventListener(ASK_SMITH, take);
  }, [helpRequest, making]);
  // `fromBox`: sent from the composer's own box, the only place a request can be dictated.
  const propose = async (
    text: string,
    revision = draftRevision.current,
    fromBox = false,
    answer?: AskAround["answer"],
  ) => {
    startedAsking.current = true;
    const asked = ++latestAsk.current;
    // Said to the model so it reads words that sound alike by what makes sense: only for the box's
    // own text while it came from speech, never for a click, a ready prompt or a typed-over box.
    const dictated = fromBox && heard.current.length > 0;
    // A change of the look with nothing named to change it to: its controls, with a line, by rule
    // before any model (Johan, 2026-12-05: never "This changes nothing").
    const about = onLook && !making ? lookRequest(text) : undefined;
    if (about && onLook) {
      onLook(about);
      if (proposal?.kind === "question") dismissQuestion(proposal.id);
      setProposal(undefined);
      setOutput("");
      if (trace) say(text, lookLine(about));
      else setOutput(lookLine(about));
      clearRequest(revision);
      return;
    }
    // The sample users are the preview's, not the spec's: "let them run" and "stop" are said
    // to Smith and done at once, with no change to confirm (sample-users.md §5).
    const command = peopleCommand(text, peopleRunning);
    if (command) {
      setBusy(true);
      try {
        const state = await api.peopleDo(command);
        const reply =
          state.stopped ??
          (command === "pause"
            ? 'They stopped. Say "let them run" when you want them back.'
            : command === "everything"
              ? "They are trying everything now: every move with the values the rules allow and forbid, one after another. Open Sample users for what they find, or say stop."
              : "They are using the app now, each at their own pace: open Sample users to watch what they do, or say stop.");
        if (trace) say(text, reply);
        else setOutput(reply);
        clearRequest(revision);
      } catch (error) {
        setOutput((error as Error).message);
      } finally {
        setBusy(false);
      }
      return;
    }
    setBusy(true);
    setOutput("");
    setLocal(undefined);
    setDocs(undefined);
    try {
      const sent = `${Date.now()}-${Math.random()}`;
      setTurn(sent);
      const around: AskAround = {
        turn: sent,
        scope,
        conversation: [
          ...(trace ? askConversation(threadLines(trace, said, words)) : []),
          ...(selection ? [{ request: "Current preview selection", reply: selection }] : []),
        ],
        ...(place ? { place } : {}),
        ...(dictated ? { dictated: true } : {}),
        ...(answer ? { answer } : {}),
      };
      const next = await receiveAsk(() =>
        trace
          ? askInOrder(text, around, (found) => {
              if (asked === latestAsk.current) setDocs(found);
            })
          : api.ask(text, { ...around, docs: [] }),
      );
      if (next.kind === "failed") {
        setProposal(undefined);
        sayFailure(text, revision, next);
        if (next.report) setUnmanaged({ id: next.id, kind: "failed", ...(scope ? { scope } : {}) });
        return;
      }
      last.current = { text, at: Date.now(), question: next.kind === "question" };
      proposalRevision.current = revision;
      setProposal(next);
      if (clearsAskDraft(next.kind, revision, draftRevision.current, Boolean(trace)))
        clearRequest(revision);
      // An answer or a refusal is the end of that request: it goes into the thread.
      const reply =
        next.kind === "answer"
          ? next.text
          : next.kind === "none"
            ? next.reason
            : next.kind === "paused"
              ? pausedWords(next.paused)
              : undefined;
      if (trace && reply) {
        say(text, reply);
        setProposal(undefined);
      }
    } finally {
      setBusy(false);
    }
  };
  proposeRef.current = (text) => void propose(text);
  // The history read by rule (ask-flows.md §8): what have I changed, undo, milestones.
  const history = useHistoryFlow({
    trace,
    words,
    onDone,
    onShow: onShowChanges,
    propose: (text) => {
      setRequest(text);
      void propose(text);
    },
  });
  // Right after a request's changes applied, "Undo that" is offered until the next thing is sent.
  const [justApplied, setJustApplied] = useState(false);
  // What he did not manage last, while its report can be offered: until the next thing is asked.
  const [unmanaged, setUnmanaged] = useState<ReportOf>();
  // One per Smith on screen: his window and his floating panel can both show the guide's reason.
  const guidingHint = useId();
  // Speech (smith-speech.md, step 1): what is heard goes into the box, and is sent a moment
  // after listening ends during a call unless the box is touched meanwhile.
  const sendLater = useRef<ReturnType<typeof setTimeout>>(undefined);
  const sendNow = useRef<() => void>(() => {});
  const guidingNow = useRef(guiding);
  guidingNow.current = guiding;
  const speechPausedNow = useRef(speechPaused);
  speechPausedNow.current = speechPaused;
  const [topicsOpen, setTopicsOpen] = useState(false);
  const speechNow = useRef(speech);
  speechNow.current = speech;
  const input = useRef<SpeechInput>(undefined);
  input.current = {
    interim: (words) => {
      const current = requestNow.current;
      const { request: next, state } = heardInterim(
        current,
        interimNow.current,
        speechPaused || guidingNow.current ? "" : words,
      );
      interimNow.current = state;
      if (next === current) return;
      onTyped?.();
      const at = box.current;
      if (at && document.activeElement === at && at.selectionStart < current.length)
        caret.current = [at.selectionStart, at.selectionEnd];
      draftRevision.current++;
      requestNow.current = next;
      setRequestState(next);
    },
    final: (text) => {
      if (!text || speechPaused || guidingNow.current) return;
      clearTimeout(sendLater.current);
      const {
        typed,
        request: next,
        state,
      } = heardFinal(requestNow.current, interimNow.current, text);
      interimNow.current = state;
      onTyped?.();
      const [before, trimmed] = [typed, typed.trim()];
      const moved = afterEdit(afterEdit(heard.current, before, trimmed), trimmed, next);
      requestNow.current = next;
      setRequest(next, [...moved, [next.length - text.length, next.length]]);
    },
    end: (heard) => {
      if (!heard || speechPaused || guidingNow.current || speechNow.current.call !== "active")
        return;
      clearTimeout(sendLater.current);
      sendLater.current = setTimeout(() => {
        if (speechNow.current.call === "active" && !speechPausedNow.current && !guidingNow.current)
          sendNow.current();
      }, 1500);
    },
  };
  useLayoutEffect(() => {
    if (!speechInput) return;
    const reader: SpeechInput = {
      interim: (text) => input.current?.interim(text),
      final: (text) => input.current?.final(text),
      end: (heard) => input.current?.end(heard),
    };
    speechInput.current = reader;
    return () => {
      clearTimeout(sendLater.current);
      if (speechInput.current === reader) speechInput.current = undefined;
    };
  }, [speechInput]);
  useEffect(() => {
    if (speechPaused || speech.call !== "active") clearTimeout(sendLater.current);
  }, [speechPaused, speech.call]);
  const { call } = speech;
  const askingNow = useRef<string>(undefined);
  // Ctrl+Shift+Space toggles the mic from anywhere in Studio.
  useEffect(() => {
    if (helpRequest !== undefined || stage === "overlay" || speechPaused || !speechInput) return;
    const down = (e: KeyboardEvent) => {
      if (!(e.ctrlKey && e.shiftKey && e.code === "Space")) return;
      e.preventDefault();
      if (!e.repeat && !guidingNow.current) speechNow.current.toggleMic();
    };
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, [helpRequest, stage, speechPaused, speechInput]);
  const apply = async () => {
    if (!proposal) return;
    const revision = proposalRevision.current;
    onBeginChange?.();
    onApplyingChange?.(true);
    setBusy(true);
    try {
      const result = await api.applyProposal(
        proposal.id,
        scope,
        proposal.kind === "change" ? proposal.again : undefined,
      );
      // The app moved since it was proposed: the same proposal, with what it does now, asked again.
      if (result.stale && proposal.kind === "change") {
        // What it did before is not what it does now: without a new answer, none is shown.
        const { verification: _old, warnings: _said, ...rest } = proposal;
        setProposal({
          ...rest,
          ...(result.again ? { again: result.again } : {}),
          ...(result.verification ? { verification: result.verification } : {}),
        });
        setOutput(result.output);
        return;
      }
      if (!result.ok && (result.updateNeeded || result.updateAsks) && onUpdateNeeded?.(result)) {
        setOutput(UPDATE_FIRST);
        return;
      }
      const done =
        proposal.kind === "change"
          ? proposal.operations.map((o) => words?.(o.op, o.args) ?? o.description)
          : [];
      // Saving frees the box. Only this request's answer may change as its tests finish.
      if (result.ok && done.length) {
        const reply = (note?: string) =>
          [
            `${usageReceipt(proposal.usage, note ? "answered" : "done")}.`,
            ...(note ? [note] : []),
            ...((proposal.kind === "change" && proposal.warnings) || []),
            ...(result.recovered ? [result.recovered] : []),
          ].join(" ");
        if (result.testing) {
          const asked = latestAsk.current;
          const current = () => asked === latestAsk.current;
          const pending = reply("The change was saved. The app's own tests are still running.");
          setOutput(pending);
          void smithTestFinding(result.testing, api.verified, current).then((finding) => {
            if (current()) setOutput((line) => (line === pending ? reply(finding) : line));
          });
        } else setOutput(reply());
      } else setOutput(result.ok ? result.output : plainRefusal(result));
      if (result.retry) return;
      // The part of a plan is in: what is left of it is asked about next, with the request it is of.
      setProposal(result.rest);
      if (result.ok) {
        if (!result.rest) clearRequest(revision);
        setJustApplied(true);
        onDone?.();
        if (done.length && !guiding) onChangeApplied?.();
      }
    } catch (error) {
      setOutput((error as Error).message);
    } finally {
      setBusy(false);
      onApplyingChange?.(false);
    }
  };

  // "Do the part you can": the plan's part takes its place as a change with its own Apply.
  const takePart = async () => {
    if (proposal?.kind !== "plan") return;
    setBusy(true);
    const next = await receiveAsk(() => api.partOfPlan(proposal.id, scope));
    if (next.kind === "failed") {
      if (next.reason === "not-applied") setProposal(undefined);
      setOutput(plainAskFailure(next, false));
    } else {
      setProposal(next);
    }
    setBusy(false);
  };

  // "Build the rest": a coder writes it, all of it or nothing.
  const [building, setBuilding] = useState(false);
  const buildRest = async () => {
    if (proposal?.kind !== "plan") return;
    const { id } = proposal;
    const revision = proposalRevision.current;
    onBeginChange?.();
    onApplyingChange?.(true);
    setBusy(true);
    setBuilding(true);
    try {
      const result = await api.buildPlan(id, scope);
      // Not now, to the question about an interrupted change: the plan stands.
      if (result.cutOff) {
        setOutput(result.output);
        return;
      }
      setOutput(
        result.ok ? [`Done. ${result.output}`, result.recovered].filter(Boolean).join(" ") : "",
      );
      setProposal(
        result.ok
          ? undefined
          : { kind: "failed", id, usage: "", message: result.output, report: result.report },
      );
      if (result.ok) {
        clearRequest(revision);
        setJustApplied(true);
        onDone?.();
      }
    } catch (error) {
      setOutput((error as Error).message);
    } finally {
      setBuilding(false);
      setBusy(false);
      onApplyingChange?.(false);
    }
  };

  // A chat (A 162): the conversation fills the window top down, the greeting first and the
  // newest last, in view; the person's words on the right and Smith's on the left; one box at
  // the foot sends, with the ready prompts under it (Johan, 2026-10-27).
  // Smith's face says what is going on: hammering while he works or the app is made, then
  // how the last request went, and waiting while nothing is asked.
  const left = useMinutesLeft(beta?.until);
  // The presentation (smith-first.md §3, §12.1), held by Studio so it outlives the panel's moves.
  const parts = show?.parts ?? [];
  const partsSaid = show?.said ?? 0;
  /** The greeting announces the parts, so it sits right before them. */
  const greetsParts = partsSaid > 0;
  const presenting = show?.going ?? false;
  const overlay = stage === "overlay";
  // A question asked again from the ready prompts (smith-first.md §4).
  const [reasked, setReasked] = useState<Assumption>();
  const answer = (a: Assumption, option: string) => {
    show?.settle(a, option);
    setReasked(undefined);
    const text = `${a.question} ${option}`;
    setRequest(text);
    void propose(text);
  };
  // The ready prompts rest during the presentation and the guide (smith-first.md §12.6).
  const quiet = overlay || presenting || guiding || Boolean(guide) || Boolean(walk);
  const optionalQuestion = !quiet && !busy && !proposal ? studioQuestion : undefined;
  const leftOpen = !quiet && partsSaid >= parts.length ? (show?.leftOpen ?? []) : [];
  // The box is shown exactly when what is typed or said would be used (T2467, Johan
  // 2026-12-06). The presentation's open question and one Smith asks again take only one of
  // their answers: while one waits, the box and the mic are gone, the call stays, and what is
  // said must answer it, else Smith asks again. Studio's own card (time zone, admins) may stay
  // unanswered and lets a request through, so the box stays beside it.
  const shown = presenting ? parts[partsSaid - 1] : undefined;
  const assumed =
    (shown &&
      assumptions.find((a) => asksIn(shown, a, parts[0]) && !show?.settled.has(a.question))) ||
    reasked;
  const asking: { line: string; take: (text: string) => boolean } | undefined = assumed
    ? {
        line: [assumed.question, ...assumed.options].join(". "),
        take: (text) => {
          const option = answerOf(assumed, text);
          if (option === undefined) return false;
          if (option !== assumed.chosen) answer(assumed, option);
          else {
            show?.settle(assumed, assumed.chosen);
            setReasked(undefined);
          }
          return true;
        },
      }
    : undefined;
  // A question of Smith's own, to what the person just chose, takes any words, so it has its box
  // and mic, also while the first questions wait (T7333): a phone number is in no ready answer.
  const answering = proposal?.kind === "question";
  const boxless = asking && !answering;
  // The preview started to run during the presentation: said with the next part, or at once
  // after the last (smith-first.md §12.1).
  const runsAt = show?.runsAt;
  const runsLine =
    overlay && runsAt !== undefined && (partsSaid > runsAt || runsAt >= parts.length);
  // The shared log follows what grows in it while it is at its end (chat/Chat.tsx ChatLog).
  const lastPart = overlay && presenting && partsSaid >= parts.length;
  const mood: Mood =
    guide || walk
      ? "pointing"
      : runsLine && runsAt !== undefined && (partsSaid === runsAt + 1 || runsAt >= parts.length)
        ? "proud"
        : lastPart && !previewRuns
          ? "working"
          : presenting && parts[partsSaid - 1]
            ? (parts[partsSaid - 1]?.expression ?? "pointing")
            : left !== undefined && left <= 15 && !busy && !proposal
              ? left <= 0
                ? "sad"
                : "impatient"
              : busy || making || history.busy
                ? "working"
                : proposal?.kind === "question"
                  ? "confused"
                  : proposal?.kind === "change" || proposal?.kind === "plan"
                    ? "pointing"
                    : output
                      ? output.startsWith("Done")
                        ? "happy"
                        : "sad"
                      : docs || local
                        ? "pointing"
                        : "waiting";
  // An idea never comes unasked while Smith answers, waits for one, or has something to say first.
  if (ideas)
    ideas.smithTaken.current =
      !questionVisible ||
      quiet ||
      busy ||
      history.busy ||
      history.waiting ||
      Boolean(
        proposal || asking || optionalQuestion || request.trim() || waiting.length || asked,
      ) ||
      speech.listening ||
      speech.call !== "idle";
  const box = useRef<HTMLTextAreaElement>(null);
  /** Puts the start of a line in the box, and the cursor after it. */
  const startWith = (text: string) => {
    setRequest(text);
    setTimeout(() => {
      const at = box.current;
      at?.focus();
      at?.setSelectionRange(at.value.length, at.value.length);
    });
  };
  // Offered words wait until the box is shown, takes typing and no waiting request is due.
  const boxTakes = !making && !guiding && !asking && stage !== "overlay" && waiting.length === 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the box first takes it
  useEffect(() => {
    if (asked === undefined || !boxTakes) return;
    const free = boxTakesAsked(requestNow.current, asked);
    if (free) {
      clearTimeout(sendLater.current);
      requestNow.current = asked;
      setRequest(asked);
    }
    onAsked?.(free);
  }, [asked, boxTakes]);
  // Words heard move the caret to the end of the box; where it was is put back (T4350).
  useLayoutEffect(() => {
    const at = box.current;
    const was = caret.current;
    caret.current = undefined;
    if (was && at && document.activeElement === at) at.setSelectionRange(was[0], was[1]);
  });
  const answerQuestion = (answer: string, fromDraft = false) => {
    if (busy || proposal?.kind !== "question" || !last.current) return;
    clearTimeout(sendLater.current);
    speech.stopSpeaking();
    if (proposal.style) {
      // Where a style rule applies: placed by the host, shown over the preview (T3060).
      const asked = last.current.text;
      const revision = draftRevision.current;
      setBusy(true);
      void receiveAsk(() => api.stylePlace(proposal.id, answer))
        .then((placed) => {
          if (placed.kind === "failed") {
            if ("stale" in placed && placed.stale) {
              setProposal(undefined);
              dismissQuestion(proposal.id);
            }
            sayFailure(asked, revision, placed, fromDraft);
            return;
          }
          setProposal(undefined);
          clearRequest(revision);
          if (placed.kind === "style") {
            say(
              asked,
              `${placed.note ? `${placed.note} ` : ""}It is shown in the preview; Apply or Discard it there.`,
            );
            onStyle?.(placed, asked);
          } else {
            dismissQuestion(proposal.id);
            say(asked, placed.reason);
          }
        })
        .finally(() => setBusy(false));
      return;
    }
    const detailed = `${last.current.text} (${answer})`;
    setRequest(detailed);
    void propose(detailed, undefined, false, { id: proposal.id, option: answer });
  };
  // While Smith reads the history the next request waits too, or its answer could come first.
  const holding = busy || history.busy;
  const send = () => {
    if (guiding || holding || !request.trim()) return;
    notTaken.current = undefined;
    clearTimeout(sendLater.current);
    speech.stopSpeaking();
    ideas?.acted();
    ideas?.clear();
    if (proposal?.kind === "question") {
      answerQuestion(request.trim(), true);
      return;
    }
    // Smith's question is answered before anything else: words that answer nothing are not
    // dropped in silence, Smith asks for the answer and puts the question again (T2467).
    if (asking) {
      const text = request.trim();
      setRequest("");
      if (asking.take(text)) setOutput("");
      else setOutput(answerFirst(asking.line));
      return;
    }
    if (questionVisible && optionalQuestion?.answer(request.trim())) {
      setRequest("");
      return;
    }
    setJustApplied(false);
    setUnmanaged(undefined);
    // "I want to leave feedback", "feedback: <words>": the feedback panel, by rule (A 242).
    const said = feedbackRequest(request.trim());
    if (said !== undefined && onFeedback) {
      setRequest("");
      onFeedback(said);
      return;
    }
    if (!making && ideas && asksForIdea(request)) {
      setRequest("");
      setLocal(undefined);
      setOutput("");
      void ideas.ask();
      return;
    }
    if (!making && history.interrupt(request.trim())) {
      setRequest("");
      return;
    }
    if (!making && history.take(request.trim())) {
      setRequest("");
      setLocal(undefined);
      setOutput("");
      return;
    }
    if (making) {
      const revision = draftRevision.current;
      void api.waiting({ add: request.trim() }).then(
        () => clearRequest(revision),
        (error: Error) => setOutput(error.message),
      );
    } else void propose(followUp(request.trim(), last.current), draftRevision.current, true);
  };
  // Esc stops Smith speaking when the focus is in his panel, and does nothing else then (§2.1).
  const panel = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the hook's state as it is now
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !speech.speaking) return;
      if (!panel.current?.contains(document.activeElement)) return;
      e.preventDefault();
      e.stopPropagation();
      speech.stopSpeaking();
    };
    window.addEventListener("keydown", esc, true);
    return () => window.removeEventListener("keydown", esc, true);
  }, [speech.speaking]);
  sendNow.current = () => {
    if (!busy) send();
  };
  // Smith says aloud what he writes, where sound is on (§5): his greeting once, then each new
  // line of the thread, a proposal and its question, and what he answers by himself.
  // The thread as it first loads is only marked, never read out: the change log here, the kept
  // conversation as it comes, which may be in the middle of a call (T7285). Every later line is
  // said once, wherever the server's time puts it.
  const lines = trace ? threadLines(trace, said, words) : undefined;
  const logHeard = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the thread's own two sources are the signal
  useEffect(() => {
    if (!lines || !trace) return;
    if (!logHeard.current) for (const change of trace) linesHeard.current.add(change.id);
    logHeard.current = true;
    for (const line of unheard(lines, linesHeard.current)) speech.speak(line.reply);
  }, [trace, said]);
  const greeted = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when a voice is there
  useEffect(() => {
    if (introduced || greeted.current || !speech.canSpeak || !ready || making || !questionVisible)
      return;
    greeted.current = true;
    speech.speak(greetingText(ready.appName, partsSaid > 0, true).join(" "));
  }, [introduced, speech.canSpeak, Boolean(ready), making, questionVisible]);
  // Each part of the presentation aloud as it shows, after the greeting (Johan, 2026-12-05: the
  // voice does not fall silent midway); the next part waits for it (usePresentation).
  // Once per part, as soon as there is a voice (after the greeting, which waits for one too); a
  // voice that has not started within five seconds (blocked, lost) does not hold the next part.
  const spokenPart = useRef(0);
  /** The part the voice is now saying, or queued behind what it says: its fall ends that part. */
  const voicedPart = useRef(0);
  const late = useRef<ReturnType<typeof setTimeout>>(undefined);
  const speakingNow = useRef(false);
  speakingNow.current = speech.speaking;
  /** The part given to the voice and not yet said. */
  const waitingPart = useRef(0);
  const release = (part: number) => {
    clearTimeout(late.current);
    voicedPart.current = 0;
    waitingPart.current = 0;
    show?.voice(part, true);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new part or a voice is the signal
  useEffect(() => {
    if (!presenting) {
      clearTimeout(late.current);
      spokenPart.current = 0;
      voicedPart.current = 0;
      waitingPart.current = 0;
      return;
    }
    // The voice gone, or the sound turned off, while a part waited for it: the part is not held.
    if (!speech.sound && waitingPart.current) return release(waitingPart.current);
    if (!shown || !speech.canSpeak || spokenPart.current === partsSaid) return;
    const part = partsSaid;
    spokenPart.current = part;
    speech.speak(shown.text);
    if (!speech.sound || speech.blocked) return;
    // Queued behind a line still being said (the greeting), the voice's next fall is this part's.
    voicedPart.current = speakingNow.current ? part : 0;
    waitingPart.current = part;
    show?.voice(part, false);
    clearTimeout(late.current);
    late.current = setTimeout(() => {
      if (!speakingNow.current && spokenPart.current === part) release(part);
    }, 5000);
  }, [presenting, partsSaid, speech.canSpeak, speech.sound]);
  useEffect(() => () => clearTimeout(late.current), []);
  // The voice started after the part was given to it, then fell quiet: that part is said.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the voice's state is the signal
  useEffect(() => {
    const part = spokenPart.current;
    if (!presenting || !part) return;
    if (speech.speaking) voicedPart.current = part;
    else if (voicedPart.current === part) release(part);
  }, [speech.speaking]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new proposal is the signal
  useEffect(() => {
    if (proposal?.kind === "change")
      speech.speak(
        `I propose: ${proposal.operations.map((o) => words?.(o.op, o.args, true) ?? o.description).join(". ")}.`,
      );
    else if (proposal?.kind === "question")
      speech.speak([proposal.question, ...proposal.options].join(". "));
    else if (proposal?.kind === "plan")
      speech.speak(
        [
          ...(proposal.can
            ? [
                `I can do a part of this: ${proposal.can.operations.map((o) => words?.(o.op, o.args, true) ?? o.description).join(". ")}.`,
              ]
            : []),
          leftOut(proposal),
          ...(proposal.unsettled ? ["I didn't manage the rest of it."] : []),
        ].join(" "),
      );
  }, [proposal?.id, proposal?.kind]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new answer is the signal
  useEffect(() => {
    if (output) speech.speak(output);
  }, [output]);
  askingNow.current = asking?.line;
  // A call started while a question waits: Smith says hi and puts it again, then listens (T2467).
  // biome-ignore lint/correctness/useExhaustiveDependencies: the call's start is the signal
  useEffect(() => {
    if (call === "active" && askingNow.current) speech.speak(`Hi. ${askingNow.current}`);
  }, [call]);

  // A new stop replaces the previous one. Re-rendering the same line never queues it again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: stop identity, not chip callback identities
  useEffect(() => {
    if (!guide) return;
    speech.stopSpeaking();
    speech.speak(guide.stop.text);
    return () => speech.stopSpeaking();
  }, [guide?.stop.anchor, guide?.stop.text]);
  // Each stop of the walk is said once; with the voice off it is only shown.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the stop, not the chips' callbacks
  useEffect(() => {
    if (!walk) return;
    speech.stopSpeaking();
    speech.speak(walk.text);
    return () => speech.stopSpeaking();
  }, [walk?.at, walk?.text]);
  // Optional cards wait until Smith is visible and sound is on; reopening never repeats them.
  // Sound off pauses the player; only leaving the card cancels it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: identity/visibility own cancellation, sound does not
  useEffect(() => {
    if (!optionalQuestion || !questionVisible) return;
    return () => speech.stopSpeaking();
  }, [optionalQuestion?.id, questionVisible]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: question identity, not regenerated callbacks
  useEffect(() => {
    if (!optionalQuestion || !questionVisible || !speech.sound || optionalQuestion.spoken) return;
    optionalQuestion.markSpoken();
    speech.speak(
      [optionalQuestion.text, ...optionalQuestion.choices.map((c) => c.label)].join(". "),
    );
  }, [optionalQuestion?.id, questionVisible, speech.sound]);

  return (
    <div ref={panel} className="flex min-h-0 flex-1 flex-col">
      {beta && left !== undefined && left <= 15 && (
        // The sandbox's time, where it stays in view however the thread scrolls.
        <p className="flex shrink-0 items-center gap-2 border-b border-line bg-subtle px-4 py-1.5 text-xs">
          <span className="flex-1">
            {left > 0 ? `Sandbox: ${left} min left` : "The sandbox has ended"}
          </span>
          {beta.invite && <InviteChip href={beta.invite} />}
        </p>
      )}
      <ChatLog label="Conversation with Smith">
        {/* Whenever Smith can be asked, the app being made included (legal-1.0 U6). */}
        {ai && (
          <AiNotice
            to={ai}
            unread={aiUnread}
            eu={Boolean(aiEu)}
            privacy={aiPrivacy}
            onOpenChange={onWhichAi}
          />
        )}
        {/* While presenting, the greeting goes right before the parts it announces ("here is what
            it is"), so a change made before (the starter's theme) comes first. */}
        {ready && !making && !greetsParts && (
          <Greeting ready={ready} presenting={false} speech={speech} introduced={introduced} />
        )}
        {beta && !making && <BetaLines beta={beta} left={left} />}
        {/* The presentation where it was said: after the lines before it, before the ones since. */}
        {trace && (
          <Thread trace={trace} said={said} words={words} showMe={showMe} upTo={show?.startedAt} />
        )}
        {ready && !making && greetsParts && (
          <Greeting ready={ready} presenting speech={speech} introduced={introduced} />
        )}
        {ready && !making && show && partsSaid > 0 && (
          <Presentation
            parts={parts.slice(0, partsSaid)}
            improvements={improvements}
            going={presenting}
            last={partsSaid >= parts.length}
            overlay={overlay}
            runsAt={runsLine ? runsAt : undefined}
            previewRuns={previewRuns}
            previewStuck={previewStuck}
            onNext={show.next}
            onSkip={show.stop}
            onShow={onClose}
            questions={(part) =>
              assumptions.filter((a) =>
                asksIn(
                  parts.find((p) => p.part === part),
                  a,
                  parts[0],
                ),
              )
            }
            settled={show.settled}
            onKeep={(a) => show.settle(a, a.chosen)}
            onAnswer={answer}
          />
        )}
        {trace && show?.startedAt && (
          <Thread trace={trace} said={said} words={words} showMe={showMe} since={show.startedAt} />
        )}
        {reasked && (
          <AssumptionLine
            a={reasked}
            onKeep={(a) => {
              show?.settle(a, a.chosen);
              setReasked(undefined);
            }}
            onAnswer={answer}
          />
        )}
        {waiting.length > 0 && (
          <ul aria-label="Waiting" className="space-y-1">
            {waiting.map((text, i) => (
              <li
                // The same request may wait twice: the text and how many alike came before.
                key={`${text}#${waiting.slice(0, i).filter((t) => t === text).length}`}
                className={cx(MINE, "flex items-center gap-2 text-muted")}
              >
                <span className="min-w-0 flex-1 truncate">Waiting: {text}</span>
                <Button
                  variant="ghost"
                  className="h-6"
                  aria-label={`Take back: ${text}`}
                  onClick={() => void api.waiting({ remove: i }).catch(() => undefined)}
                >
                  Take back
                </Button>
              </li>
            ))}
          </ul>
        )}
        {/* What is being asked now, until it is answered and goes into the thread. */}
        {proposal?.kind === "question"
          ? last.current && <p className={MINE}>{last.current.text}</p>
          : (busy || proposal) && request.trim() && <p className={MINE}>{request.trim()}</p>}
        {busy && !proposal && (
          <p className={cx(SMITHS, "animate-pulse text-quiet")} aria-hidden={!closer}>
            {closer ? "Looking closer…" : "…"}
          </p>
        )}
        {proposal && (
          <div className="mr-8">
            <ProposalView
              proposal={proposal}
              words={words}
              busy={busy}
              onApply={apply}
              onCancel={() => {
                if (proposal.kind === "question") {
                  dismissQuestion(proposal.id);
                  clearTimeout(sendLater.current);
                  speech.stopSpeaking();
                  last.current = undefined;
                  setRequest("");
                } else {
                  if (trace)
                    say(
                      request.trim(),
                      proposal.kind === "plan" ? leftOut(proposal) : "Discarded.",
                    );
                  // The discarded request's own words do not hold up the ones that wait.
                  if (waiting.length > 0) clearRequest(proposalRevision.current);
                }
                setProposal(undefined);
              }}
              onPart={() => void takePart()}
              onBuild={() => void buildRest()}
              building={building}
              scope={scope}
              onOption={(option) => {
                const start = beforeGap(option);
                if (start === undefined) answerQuestion(option);
                else startWith(start && `${start} `);
              }}
              onRefine={(more) => {
                const detailed = `${request.trim()} (${more})`;
                setRequest(detailed);
                void propose(detailed);
              }}
            />
          </div>
        )}
        {unmanaged && !busy && !proposal && (
          <div className="mr-8">
            <ReportThis of={unmanaged} />
          </div>
        )}
        {docs && (
          <section aria-label="From the docs" className={cx(SMITHS, "space-y-1")}>
            <h3 className="text-xs font-semibold tracking-wide text-quiet uppercase">
              From the docs
            </h3>
            {docs === "unreachable" ? (
              <p className="text-muted">The docs are not reachable right now.</p>
            ) : docs.length === 0 ? (
              <p className="text-muted">The docs say nothing on this.</p>
            ) : (
              docs.map((hit) => (
                <p key={hit.url}>
                  <a
                    href={hit.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-accent underline"
                  >
                    {hit.title}
                  </a>
                  <span className="block text-xs text-muted">{hit.line}</span>
                </p>
              ))
            )}
          </section>
        )}
        {output && <p className={SMITHS}>{output}</p>}
        {walk && (
          <div key={walk.at} data-walk-card={walk.at} className={cx(SMITHS, "space-y-2")}>
            <p className="text-xs text-quiet">
              {walk.at + 1} of {walk.count}
            </p>
            <p>{walk.text}</p>
            <div className="flex flex-wrap gap-1.5">
              {walk.chips.map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  onClick={chip.act}
                  className={chip.main ? CHIP_MAIN : CHIP}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          </div>
        )}
        {guide && (
          <div
            key={`${guide.stop.anchor}|${guide.stop.text}`}
            data-guide-card={guide.stop.anchor}
            className={cx(SMITHS, "space-y-2")}
          >
            <p className="text-xs text-quiet">
              {guide.at + 1} of {guide.count}
            </p>
            <p className="font-medium">{guide.stop.title}</p>
            <p>{guide.stop.text}</p>
            <div className="flex flex-wrap gap-1.5">
              {guide.chips.map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  onClick={chip.act}
                  className={chip.main ? CHIP_MAIN : CHIP}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          </div>
        )}
        {optionalQuestion && (
          <StudioQuestionCard question={optionalQuestion} stopSpeaking={speech.stopSpeaking} />
        )}
        {history.view}
        {ideas?.view && !making && !quiet && (
          <IdeaLine
            view={ideas.view}
            notes={ready?.notes ?? []}
            disabled={holding || Boolean(proposal)}
            onOpen={() => void ideas.open()}
            onPass={() => void ideas.pass()}
            onAdd={(answer) => {
              onBeginChange?.();
              void ideas.add(answer);
            }}
            onNotes={() => setLocal("next")}
          />
        )}
        {/* A ready prompt's answer comes last, where the thread is scrolled to (A 200). */}
        {ready && !making && local && <ReadyAnswer shown={local} ready={ready} />}
      </ChatLog>
      <form
        data-chat="dock"
        className="shrink-0 space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        {guiding && (
          // Beside the box, not as its placeholder, which a draft in it would hide (T1603): a box
          // that takes no typing must not look broken.
          <p id={guidingHint} className="mb-1 text-xs text-muted">
            Finish the guide to write to Smith.
            {onSkipGuide && (
              <>
                {" "}
                <button type="button" className="underline" onClick={onSkipGuide}>
                  Skip the guide
                </button>
              </>
            )}
          </p>
        )}
        <div className="flex items-end gap-2">
          <SmithFace mood={mood} explaining={Boolean(presenting)} />
          {overlay && !answering ? (
            // While Smith presents (the overlay), no box, mic, call or chips: they come with the
            // app, after Show me the app (Johan, 2026-12-05).
            asking ? (
              <p data-answer-first className="min-w-0 flex-1 text-xs text-muted">
                Answer Smith's question above to go on.
              </p>
            ) : (
              <span className="flex-1" />
            )
          ) : boxless ? (
            <p data-answer-first className="min-w-0 flex-1 text-xs text-muted">
              Answer Smith's question above to go on.
            </p>
          ) : (
            <>
              <textarea
                ref={box}
                aria-label="Describe a change, or ask a question"
                value={request}
                disabled={guiding}
                aria-describedby={guiding ? guidingHint : undefined}
                onChange={(e) => {
                  // Any touch of the box keeps a spoken message from going by itself.
                  clearTimeout(sendLater.current);
                  onTyped?.();
                  interimNow.current = afterTypedEdit(
                    interimNow.current,
                    request,
                    e.target.value,
                    selected.current,
                  );
                  setRequest(
                    e.target.value,
                    afterEdit(heard.current, request, e.target.value, selected.current),
                  );
                  selected.current = undefined;
                }}
                onSelect={(e) => {
                  selected.current = [e.currentTarget.selectionStart, e.currentTarget.selectionEnd];
                }}
                onPointerDown={() => clearTimeout(sendLater.current)}
                // Enter sends, as in any chat; Shift-Enter starts a new line.
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
                  e.preventDefault();
                  send();
                }}
                rows={2}
                className="block min-w-0 flex-1 resize-none rounded-md border border-line-strong bg-panel px-2 py-1.5 text-sm outline-none focus:border-accent focus:ring-2 focus:ring-accent/20"
              />
              <Button type="submit" disabled={guiding || holding || !request.trim()}>
                {making ? "Make it once the app is there" : busy && !proposal ? "Working…" : "Send"}
              </Button>
            </>
          )}
        </div>
        {helpRequest === undefined && (speech.canSpeak || speech.canHear || speech.why) ? (
          <SpeechControls
            speech={speech}
            inputDisabled={guiding || speechPaused}
            noMic={Boolean(boxless)}
            soundOnly={overlay && !answering}
          />
        ) : null}
        {overlay || presenting
          ? parts.length > 1 && <PartDots at={partsSaid} count={parts.length} />
          : ready &&
            !making &&
            !quiet &&
            !history.waiting && (
              <ReadyChips
                open={topicsOpen}
                setOpen={setTopicsOpen}
                history={
                  trace && lastLine(trace)
                    ? ["What have I changed?", justApplied ? "Undo that" : "Undo the last change"]
                    : []
                }
                onFeedback={onFeedback ? () => onFeedback("") : undefined}
                onSay={(text) => {
                  setJustApplied(false);
                  setLocal(undefined);
                  history.take(text);
                }}
                // Words in the box are a request of their own: the prompts rest until it is sent.
                disabled={holding || Boolean(request.trim())}
                resting={!busy && Boolean(request.trim())}
                leftOpen={leftOpen}
                onReask={setReasked}
                ideas={ideas !== undefined}
                onPick={(prompt) => {
                  ideas?.clear();
                  if (prompt === "idea") {
                    setLocal(undefined);
                    void ideas?.ask();
                    return;
                  }
                  // The box gets the start of the request and the cursor after it.
                  if (prompt === "add") {
                    startWith("Help me add ");
                    return;
                  }
                  // Said in the thread, and aloud, as Smith's answer by rule.
                  if (prompt === "access") {
                    const words = accessWords(ready.parts);
                    setLocal(undefined);
                    if (trace) say("Who can do what?", words);
                    else setOutput(words);
                    return;
                  }
                  setLocal(prompt);
                }}
              />
            )}
      </form>
      {stage !== "overlay" && (
        <UsageBar busy={busy} revision={`${proposal?.id ?? ""}:${trace?.[0]?.id ?? ""}`} />
      )}
    </div>
  );
}
