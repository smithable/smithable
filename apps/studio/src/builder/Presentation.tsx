import type { Part } from "@smithable/index";
import { Fragment, useEffect, useState } from "react";
import type { Assumption, Project } from "../api";
import { cx } from "../ui";
import { CHIP, CHIP_MAIN, SMITHS } from "./chat-style";
import type { Ready } from "./Ready";

/** Smith's greeting, by rule, as an assistant opens a chat; no model is asked (Johan, 2026-10-23). */
/** Smith's first words, which he says aloud too where sound is on (smith-speech.md §2). */
export function greetingText(appName: string | undefined, presenting: boolean, sound: boolean) {
  return [
    presenting
      ? "Hi! I'm Smith. I build this app with you: tell me what to change, and I make it."
      : `Hi! How can I help you with your ${appName ? `${appName} ` : ""}app?`,
    ...(sound
      ? ["You hear me as I write: the speaker button turns my voice off and on, and Esc stops me."]
      : []),
  ];
}

export function Greeting({
  ready,
  presenting,
  speech,
  introduced = false,
}: {
  ready: Ready;
  presenting: boolean;
  introduced?: boolean;
  /** The line about his voice is true only when he can speak and the sound is on. */
  speech: { canSpeak: boolean; sound: boolean };
}) {
  if (introduced) return null;
  return (
    <div className={cx(SMITHS, "space-y-1")}>
      {greetingText(ready.appName, presenting, speech.canSpeak && speech.sound).map((line) => (
        <p key={line}>{line}</p>
      ))}
    </div>
  );
}

/**
 * Smith's presentation of the app (smith-first.md §3): the parts said so far, each one message,
 * with its questions after it. On the overlay (§12.1) the current part has Next, and the last
 * Show me the app once the preview runs; in the thread, Next and Skip.
 */
export function Presentation({
  parts,
  improvements = [],
  going,
  last,
  overlay,
  runsAt,
  previewRuns,
  previewStuck,
  onNext,
  onSkip,
  onShow,
  questions,
  settled,
  onKeep,
  onAnswer,
}: {
  parts: Part[];
  /** Made from a website: what got better, under the first part (from-website-looks.md §3). */
  improvements?: Project["improvements"];
  going: boolean;
  /** The last part is said. */
  last: boolean;
  overlay: boolean;
  /** How many parts were said when the preview started to run: its line comes after them. */
  runsAt: number | undefined;
  previewRuns: boolean;
  /** The preview did not come after its tries. */
  previewStuck: boolean;
  onNext: () => void;
  onSkip: () => void;
  onShow?: () => void;
  /** The draft's assumptions at a part, asked after it. */
  questions: (part: string) => Assumption[];
  /** The questions answered, with the answer. */
  settled: Map<string, string>;
  onKeep: (a: Assumption) => void;
  onAnswer: (a: Assumption, option: string) => void;
}) {
  const runs = (
    <li className={SMITHS} data-part="runs">
      Your app runs behind me.
    </li>
  );
  const final = parts.at(-1);
  const lastOpen = !!final && questions(final.part).some((a) => !settled.has(a.question));
  return (
    <ol
      aria-label="What the app is"
      aria-live={overlay ? "polite" : undefined}
      className="space-y-3"
    >
      {parts.map((p, i) => {
        const current = going && i === parts.length - 1;
        const open = questions(p.part).some((a) => !settled.has(a.question));
        return (
          <Fragment key={p.part}>
            {runsAt === i && runs}
            <li className="space-y-3">
              <div data-part={p.part} className={cx(SMITHS, "space-y-2")}>
                <p>{p.text}</p>
                {i === 0 &&
                  improvements.map(({ title, lines, more }) => (
                    <div key={title} data-improvements className="space-y-1">
                      <p className="font-semibold">{title}</p>
                      <ul className="list-disc space-y-0.5 pl-5">
                        {lines.map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                      </ul>
                      {more && (
                        <details>
                          <summary className="cursor-pointer">All improvements</summary>
                          <ul className="list-disc space-y-0.5 pl-5">
                            {more.map((line) => (
                              <li key={line}>{line}</li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </div>
                  ))}
                {current && !overlay && (
                  <div className="flex flex-wrap gap-1.5">
                    {!open && (
                      <button type="button" onClick={onNext} className={CHIP_MAIN}>
                        Next
                      </button>
                    )}
                    <button type="button" onClick={onSkip} className={CHIP}>
                      Skip
                    </button>
                  </div>
                )}
                {current && overlay && i < parts.length - 1 && !open && (
                  <div className="flex flex-wrap gap-1.5">
                    <button type="button" onClick={onNext} className={CHIP_MAIN}>
                      Next
                    </button>
                  </div>
                )}
              </div>
              {questions(p.part).map((a) => (
                <AssumptionLine
                  key={a.question}
                  a={a}
                  answered={settled.get(a.question)}
                  onKeep={onKeep}
                  onAnswer={onAnswer}
                />
              ))}
            </li>
          </Fragment>
        );
      })}
      {runsAt !== undefined && runsAt >= parts.length && runs}
      {overlay && going && last && (
        // The last part said: the way out, once there is an app to show.
        <li className={cx(SMITHS, "space-y-2")} data-part="last">
          {previewRuns ? (
            // An open question of the last part is answered first (Answer Smith's question).
            !lastOpen && (
              <button type="button" onClick={onShow} className={CHIP_MAIN}>
                Show me the app
              </button>
            )
          ) : previewStuck ? (
            <>
              <p>
                Your app is made, but its preview has not started. Studio keeps trying, and you can
                go on without it.
              </p>
              {!lastOpen && (
                <button type="button" onClick={onShow} className={CHIP_MAIN}>
                  Go on to Studio
                </button>
              )}
            </>
          ) : (
            <p>A moment, the app is still being made.</p>
          )}
        </li>
      )}
      {!going && (
        <li className={SMITHS} data-part="end">
          That is your app. Tell me what to change, or ask me anything about how it works.
        </li>
      )}
    </ol>
  );
}

/** Where the presentation is, as dots under the thread ("3 of 5"), filling as the parts come. */
export function PartDots({ at, count }: { at: number; count: number }) {
  return (
    <p className="flex items-center justify-center gap-1.5">
      <span className="sr-only">
        Part {at} of {count}
      </span>
      {Array.from({ length: count }, (_, i) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: the dots are positions
          key={i}
          aria-hidden="true"
          className={cx(
            "size-1.5 rounded-full transition-colors",
            i < at ? "bg-accent" : "bg-line-strong",
          )}
        />
      ))}
    </p>
  );
}

/**
 * One of the draft's assumptions, asked (smith-first.md §4): the question, what the draft went
 * with, the other answers as chips, and Keep it. An answer is a change proposed as any other;
 * once answered the other options fold away and the answer stays as a tag (§12.2).
 */
export function AssumptionLine({
  a,
  answered,
  onKeep,
  onAnswer,
}: {
  a: Assumption;
  answered?: string;
  onKeep: (a: Assumption) => void;
  onAnswer: (a: Assumption, option: string) => void;
}) {
  if (answered !== undefined)
    return (
      <div data-assumption={a.part} data-answered className={cx(SMITHS, "space-y-1.5")}>
        <p>{a.question}</p>
        {/* The answer, whole: kept, it is what the draft went with (who reads all stays seen, T3269). */}
        <span className="inline-block rounded-full bg-accent-soft px-2.5 py-0.5 text-xs text-accent">
          {answered}
        </span>
      </div>
    );
  return (
    <div data-assumption={a.part} className={cx(SMITHS, "space-y-2")}>
      <p>{a.question}</p>
      <p className="text-muted">
        I went with: <strong className="font-medium text-fg">{a.chosen}</strong>
      </p>
      <div className="grid gap-2">
        <button
          type="button"
          onClick={() => onKeep(a)}
          className={cx(CHIP_MAIN, "w-full px-4 py-3 text-left whitespace-normal")}
        >
          Keep it
        </button>
        {a.options
          .filter((o) => o !== a.chosen)
          .map((o) => (
            <button
              key={o}
              type="button"
              onClick={() => onAnswer(a, o)}
              className={cx(CHIP, "w-full px-4 py-3 text-left whitespace-normal")}
            >
              {o}
            </button>
          ))}
      </div>
    </div>
  );
}

/** The option words answer, the draft's own for "keep it"; none when they answer nothing. */
export function answerOf(a: Assumption, text: string): string | undefined {
  const plain = (words: string) =>
    words
      .trim()
      .toLowerCase()
      .replace(/[.!?]+$/, "");
  const said = plain(text);
  if (said === "keep it") return a.chosen;
  return [a.chosen, ...a.options].find((o) => plain(o) === said);
}

/** Whether a part asks a question of the draft: its own part's, or those of the parts it covers. */
/**
 * Whether a part asks the assumption: the part it is about, or, for one pinned (who reads
 * everyone's records, T3269), the first part, so it is seen on the first screen.
 */
export const asksIn = (part: Part | undefined, a: Assumption, first?: Part) =>
  !!part && (a.pinned === true ? part === first : (part.covers ?? [part.part]).includes(a.part));

/** Smith's word when what was said answers nothing: the answer first, and the question again. */
export const answerFirst = (question: string) => `Please answer my question first. ${question}`;

/** Smith's presentation as Studio holds it (usePresentation). */
export interface Showing {
  parts: Part[];
  /** How many parts are said. */
  said: number;
  /** Whether it is going on: the next part comes by itself after a moment to read. */
  going: boolean;
  /** The draft's questions answered, with the answer (Keep it is the draft's own). */
  settled: Map<string, string>;
  /** Those nobody answered, once the presentation is over: the ready prompts offer them. */
  leftOpen: Assumption[];
  /** How many parts were said when the preview started to run during the overlay. */
  runsAt?: number;
  /** When it started: the thread's lines from then on come after it. */
  startedAt?: string;
  start: () => void;
  next: () => void;
  stop: () => void;
  /** Smith's voice was given part `part` (counted from 1), and has finished it or not: the next waits. */
  voice: (part: number, done: boolean) => void;
  settle: (a: Assumption, answer: string) => void;
  /** The preview started to run: Smith says so with the next part. */
  markRuns: () => void;
}

/**
 * The presentation's state, held by Studio so the thread can move between the overlay, the
 * floating panel and the window without losing it (smith-first.md §12.3). A part follows after a
 * moment. A part with a question waits until it is answered (Keep it is an answer): Johan's
 * words of 2026-12-06 replaced the earlier rule that left it optional (T2467). On the overlay the
 * last part waits for the person's word (`hold`), elsewhere the presentation ends after it.
 */
export function usePresentation(parts: Part[], assumptions: Assumption[], hold: boolean): Showing {
  const [said, setSaid] = useState(0);
  const [going, setGoing] = useState(false);
  const [settled, setSettled] = useState<Map<string, string>>(() => new Map());
  const [runsAt, setRunsAt] = useState<number>();
  const [startedAt, setStartedAt] = useState<string>();
  const next = () => {
    if (said < parts.length) setSaid(said + 1);
    else setGoing(false);
  };
  const current = parts[said - 1];
  const open = assumptions.some((a) => asksIn(current, a, parts[0]) && !settled.has(a.question));
  // Smith says each part aloud (where sound is on): the next one waits until he has finished it,
  // then a moment; unspoken, a moment to read it.
  // The part the voice was given, and whether it has finished (or never started) saying it.
  const [voiced, setVoiced] = useState<{ part: number; done: boolean }>();
  const spoken = voiced?.part === said;
  const voicing = spoken && !voiced?.done;
  // biome-ignore lint/correctness/useExhaustiveDependencies: each part once
  useEffect(() => {
    if (!going || open || voicing || (hold && said >= parts.length)) return;
    const later = setTimeout(next, spoken ? 1200 : 4000);
    return () => clearTimeout(later);
  }, [going, said, hold, open, voicing, spoken]);
  return {
    parts,
    said,
    going,
    settled,
    leftOpen: going ? [] : assumptions.filter((a) => !settled.has(a.question)),
    ...(runsAt === undefined ? {} : { runsAt }),
    ...(startedAt ? { startedAt } : {}),
    start: () => {
      setStartedAt(new Date().toISOString());
      setSaid(1);
      setGoing(true);
      setRunsAt(undefined);
    },
    next,
    stop: () => setGoing(false),
    voice: (part, done) => setVoiced({ part, done }),
    settle: (a, answer) => setSettled((m) => new Map(m).set(a.question, answer)),
    markRuns: () => setRunsAt((r) => r ?? said),
  };
}
