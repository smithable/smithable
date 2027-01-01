// Smithable app kit: "Ask" for the people who use the app (docs/design/assistant.md §4 and §6): a
// button that opens a sheet with a question field; the answer is worked out by the app with what
// the person may read, marked as from the records or by an AI, and can be read aloud. A chat
// (A 152): oldest first, earlier turns go with each question, and the conversation stays for the
// browser tab, kept by person, so a reload keeps it and signing out forgets it. It is the shared
// chat (./Chat.tsx, T2775, T3977): a round button with a hint beside it until it first opens, and
// a panel above the button that leaves the page behind it in use (T3978).
import { type ComponentProps, useEffect, useRef, useState } from "react";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Input } from "#/components/ui/input";
import { AppLink } from "./AppLink";
import { STARTERS, type Turn } from "./ask";
import type { Answer } from "./assistant.server";
import { Turn as Bubble, ChatHeader, ChatLauncher, ChatLog, ChatNotice, ChatPanel } from "./Chat";
import { DialogClose } from "./Dialog";
import {
  afterEdit,
  appended,
  type Dictating,
  type Heard,
  dictation as newDictation,
  recognitionOf,
} from "./dictation";
import { Shown } from "./Inspector";
import { refusalText } from "./refusal";
import { browserOf } from "./speech-words";
import { w } from "./words";

/** Its texts from the content file (docs/design/ask-defaults.md §2); the kit's words otherwise. */
export interface AskTexts {
  name?: string;
  greeting?: string;
  placeholder?: string;
  about?: string;
}

/** One question and what came of it. */
interface Asked {
  question: string;
  answer?: Answer;
  failed?: string;
}

/**
 * Where the tab keeps a person's conversation, by who, so nobody else's shows: `ask:<who>`
 * holds `{ asked }`, the turns oldest first; an open flow's state (docs/design/ask-flows.md
 * §2) goes beside them in the same object, so the server keeps no session.
 */
const KEPT = "ask:";
interface Kept {
  asked: Asked[];
}

/** Who the voice goes to, said only for a browser known for certain (Chrome, Edge, Safari). */
const makerOf = (): string | undefined => {
  const nav = navigator as Navigator & {
    userAgentData?: { brands?: { brand: string }[] };
    brave?: unknown;
  };
  const browser = browserOf(nav.userAgent, {
    brands: nav.userAgentData?.brands?.map((b) => b.brand),
    brave: Boolean(nav.brave),
  });
  return browser === "chrome"
    ? "Google"
    : browser === "edge"
      ? "Microsoft"
      : browser === "safari"
        ? "Apple"
        : undefined;
};

const kept = (who: string): Asked[] => {
  try {
    const found = JSON.parse(sessionStorage.getItem(KEPT + who) ?? "{}") as Partial<Kept>;
    return Array.isArray(found.asked) ? found.asked : [];
  } catch {
    return [];
  }
};

/** What a call gave, in a line: a number, or how many rows and the first ones' names. */
function brief(result: unknown): string {
  if (typeof result !== "object" || result === null) return JSON.stringify(result ?? null);
  const { rows, total } = result as { rows?: unknown; total?: unknown };
  if (Array.isArray(rows)) {
    const names = rows.slice(0, 5).map((row) => {
      const values = Object.values((row ?? {}) as Record<string, unknown>);
      const named =
        (row as { title?: unknown } | null)?.title ?? values.find((v) => typeof v === "string");
      return String(named ?? "");
    });
    return `${rows.length}: ${names.filter(Boolean).join(", ")}`;
  }
  if (typeof total === "number" && Object.keys(result).length === 1) return String(total);
  return JSON.stringify(result).slice(0, 200);
}

/** A turn as the model reads it again: the words shown, else each call and what it gave in a line. */
const turnOf = (a: Asked): Turn => ({
  question: a.question,
  answer:
    a.answer?.text ??
    a.failed ??
    (a.answer?.steps.length
      ? a.answer.steps
          .map((s) => `${s.tool} ${JSON.stringify(s.args)} → ${s.error ?? brief(s.result)}`)
          .join("; ")
      : undefined) ??
    a.answer?.note ??
    "",
});

/** Forgets every conversation the tab keeps: at sign-out, when Ask may not be shown again. */
export function forgetAsked() {
  try {
    for (const key of Object.keys(sessionStorage))
      if (key.startsWith(KEPT)) sessionStorage.removeItem(key);
  } catch {}
}

/** Another person is a new panel: no draft, hearing, notice or listener of the last one. */
export function Ask(props: ComponentProps<typeof AskPanel>) {
  return <AskPanel key={props.who} {...props} />;
}

function AskPanel({
  who,
  ask,
  confirm,
  texts = {},
  ai,
  privacy,
  dictation = false,
}: {
  /** Who is asking (a person's id, or "visitor"): whose conversation the tab keeps. */
  who: string;
  /** `dictated`: the question holds words the browser wrote down from speech (T4186). */
  ask: (question: string, turns: Turn[], dictated?: boolean) => Promise<Answer>;
  /** With may: change: makes a proposed change once the person confirms it. */
  confirm?: (proposal: string) => Promise<unknown>;
  texts?: AskTexts;
  /** Where the model runs (aiFacts): said at the first interaction; none when there is no model. */
  ai?: { provider?: string; region?: string; eu?: true } | null;
  /** The app's privacy page, linked from the notice's "Which AI?" overlay. */
  privacy?: string;
  /** The owner switched press-to-dictate on (the ux file's assistant.dictation, T4065); off unless true. */
  dictation?: boolean;
}) {
  const name = texts.name ?? w.ask;
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [asked, setAsked] = useState<Asked[]>([]);
  const [busy, setBusy] = useState(false);
  // The questions to start with, asked of the app once when the panel opens with nothing asked
  // (the rules' own, from what this person may read: no model); they go once a question is asked.
  const [starters, setStarters] = useState<{ who: string; questions: string[] }>();
  // The tab's conversation for this person, once the page runs in the browser; another person's
  // (signed out, or someone else signed in) is forgotten.
  useEffect(() => {
    try {
      for (const key of Object.keys(sessionStorage))
        if (key.startsWith(KEPT) && key !== KEPT + who) sessionStorage.removeItem(key);
    } catch {}
    setAsked(kept(who));
  }, [who]);
  // Who asks now, for an answer that comes after a sign-out or another person's sign-in.
  const asking = useRef(who);
  asking.current = who;
  const keep = (asker: string, turn: Asked) => {
    if (asker !== asking.current) return;
    setAsked((list) => {
      const next = [...list, turn].slice(-20);
      try {
        const found = JSON.parse(sessionStorage.getItem(KEPT + asker) ?? "{}") as Partial<Kept>;
        sessionStorage.setItem(KEPT + asker, JSON.stringify({ ...found, asked: next }));
      } catch {}
      return next;
    });
  };
  // Press-to-dictate (T4065): only where the owner switched it on and the browser can, and only a
  // person's press starts it, never opening, restoring or a change of setting.
  const [canDictate, setCanDictate] = useState(false);
  const [dictating, setDictating] = useState<Dictating>("idle");
  const [hearing, setHearing] = useState("");
  const [telling, setTelling] = useState(false);
  // Told where the voice goes: by this panel's own Start, for this person only. Nothing is kept in
  // the browser, so a reload or another person is told again, and anonymous people sharing a
  // browser are told one by one.
  const [told, setTold] = useState(false);
  const dictate = useRef<ReturnType<typeof newDictation>>(undefined);
  // Which stretches of the box were dictated, moved along by each edit and gone when the edit
  // replaced them; a question with none is sent as it always was. The words are not kept.
  const heard = useRef<Heard[]>([]);
  // The selection when an edit began, and the box as it was, for telling a replacement from an insertion.
  const selected = useRef<Heard>(undefined);
  const boxNow = useRef("");
  boxNow.current = question;
  useEffect(() => {
    setCanDictate(dictation && recognitionOf(window) !== undefined);
  }, [dictation]);
  // It stops when the panel closes, when the owner's switch goes off, when another person is
  // there, and when the page goes; what the old listener says afterwards is dropped.
  useEffect(() => {
    if (!open || !dictation) {
      dictate.current?.stop();
      setTelling(false);
    }
    // With the owner's switch off, being told is forgotten: it is asked again when it is back on.
    if (!dictation) setTold(false);
  }, [open, dictation]);
  useEffect(() => {
    dictate.current?.stop();
    setTelling(false);
  }, [who]);
  useEffect(() => () => dictate.current?.stop(), []);
  const begin = () => {
    const Rec = recognitionOf(window);
    if (!Rec || !dictation || dictate.current?.listening) return;
    const startedFor = who;
    dictate.current = newDictation({
      Rec,
      lang: document.documentElement.lang || navigator.language || "en",
      final: (words) => {
        if (asking.current !== startedFor) return;
        const next = appended(boxNow.current, words);
        const moved = afterEdit(heard.current, boxNow.current, next);
        heard.current = words ? [...moved, [next.length - words.length, next.length]] : moved;
        boxNow.current = next;
        setQuestion(next);
      },
      interim: setHearing,
      state: setDictating,
    });
    dictate.current.start();
  };
  const press = () => {
    if (dictate.current?.listening) return dictate.current.stop();
    // The first time, where the voice goes is said before anything listens.
    if (!told) return setTelling(true);
    begin();
  };
  // `fromBox`: the question is the box's own text, sent from the form, not a suggestion clicked.
  const send = async (q: string, fromBox = false) => {
    if (!q || busy) return;
    // Words that arrive after the question is sent belong to no question.
    dictate.current?.stop();
    setBusy(true);
    const asker = who;
    try {
      const answer = await ask(
        q,
        asked.map(turnOf),
        (fromBox && heard.current.length > 0) || undefined,
      );
      keep(asker, { question: q, answer });
      heard.current = [];
      setQuestion("");
    } catch (error) {
      keep(asker, { question: q, failed: refusalText(error, w.tryAgain) });
    } finally {
      setBusy(false);
    }
  };
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    void send(question.trim(), true);
  };
  // The page makes its `ask` anew at each render: the effect reads the latest, never restarts for it.
  const latestAsk = useRef(ask);
  latestAsk.current = ask;
  useEffect(() => {
    if (!open || asked.length || starters?.who === who) return;
    let current = true;
    latestAsk
      .current(STARTERS, [])
      .then((found) => current && setStarters({ who, questions: found.suggestions ?? [] }))
      .catch(() => current && setStarters({ who, questions: [] }));
    return () => {
      current = false;
    };
  }, [open, asked.length, starters, who]);
  const tries = !asked.length && starters?.who === who ? starters.questions : [];
  useClearOfControls(open);
  const closePanel = () => setOpen(false);
  const launcher = useRef<HTMLButtonElement>(null);
  return (
    <>
      <ChatLauncher
        ref={launcher}
        data-kit="ask-launch"
        aria-expanded={open}
        name={name}
        hint={w.askTheApp}
        seenKey="ask:hint-seen"
        open={open}
        onOpen={() => setOpen((now) => !now)}
      >
        <LauncherIcon />
      </ChatLauncher>
      {open && (
        <ChatPanel
          data-kit="ask-panel"
          label={name}
          onClose={closePanel}
          returnFocus={() => launcher.current?.focus()}
          header={
            <ChatHeader title={<AskLabel name={name} />}>
              {ai && (
                // That it is AI, may be wrong and what is sent, at the first interaction and on
                // (U6): its first sentence, the whole of it with which service and where under "?".
                <ChatNotice
                  text={w.aiNotice(Boolean(ai.eu))}
                  label={w.aiWhich}
                  close={w.close}
                  closeLabel={w.closeNamed(w.aiWhich)}
                >
                  <p>
                    {w.aiSentTo(
                      ai.region
                        ? w.aiIn(ai.provider ?? w.aiConfigured, ai.region)
                        : (ai.provider ?? w.aiConfigured),
                    )}
                  </p>
                  <p>{w.aiWhat}</p>
                  {privacy && (
                    <p>
                      <AppLink href={privacy} className="underline">
                        {w.privacy}
                      </AppLink>
                    </p>
                  )}
                </ChatNotice>
              )}
              <DialogClose name={name} onClick={closePanel} />
            </ChatHeader>
          }
          composer={
            <form method="post" onSubmit={submit} className="space-y-2">
              {tries.length > 0 && !telling && (
                <div data-part="starters" className="space-y-1">
                  <p className="text-xs text-muted-foreground">{w.tryAsking}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {tries.map((s) => (
                      <Button
                        key={s}
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => void send(s)}
                      >
                        {s}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
              {canDictate && telling && (
                <fieldset
                  data-part="dictation-note"
                  aria-label={w.dictate}
                  className="space-y-2 rounded-lg border p-3 text-sm"
                >
                  <p>{w.dictateWhere(makerOf())}</p>
                  <p className="text-muted-foreground">{w.dictateNote}</p>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => {
                        setTold(true);
                        setTelling(false);
                        begin();
                      }}
                    >
                      {w.dictateStart}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setTelling(false)}
                    >
                      {w.dictateNotNow}
                    </Button>
                  </div>
                </fieldset>
              )}
              {canDictate && (dictating === "refused" || dictating === "failed") && (
                <p
                  data-part="dictation-problem"
                  role="status"
                  className="text-xs text-muted-foreground"
                >
                  {dictating === "refused" ? w.dictateRefused : w.dictateFailed}
                </p>
              )}
              {canDictate && dictating === "listening" && hearing && (
                <p
                  data-part="dictation-hearing"
                  aria-live="polite"
                  className="text-xs text-muted-foreground"
                >
                  {w.dictateHearing(hearing)}
                </p>
              )}
              <div className="flex gap-2">
                <Input
                  aria-label={w.question}
                  placeholder={texts.placeholder ?? w.askPlaceholder}
                  value={question}
                  onChange={(e) => {
                    heard.current = afterEdit(
                      heard.current,
                      question,
                      e.target.value,
                      selected.current,
                    );
                    selected.current = undefined;
                    setQuestion(e.target.value);
                  }}
                  onSelect={(e) => {
                    selected.current = [
                      e.currentTarget.selectionStart ?? 0,
                      e.currentTarget.selectionEnd ?? 0,
                    ];
                  }}
                  className="flex-1"
                />
                {canDictate && (
                  <Button
                    type="button"
                    variant="outline"
                    data-part="dictate"
                    aria-pressed={dictating === "listening"}
                    aria-label={dictating === "listening" ? w.dictateStop : w.dictate}
                    title={dictating === "listening" ? w.dictateStop : w.dictate}
                    disabled={busy}
                    onClick={press}
                  >
                    <MicIcon listening={dictating === "listening"} />
                  </Button>
                )}
                <Button type="submit" disabled={busy || !question.trim()}>
                  {busy ? w.asking : name}
                </Button>
              </div>
            </form>
          }
        >
          <ChatLog label={name}>
            {(texts.greeting || texts.about) && (
              <div className="space-y-1 text-sm">
                {texts.greeting && <p>{texts.greeting}</p>}
                {texts.about && <p className="text-muted-foreground">{texts.about}</p>}
              </div>
            )}
            {asked.map((a, i) => (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: a conversation's turns by their place
                key={`${who}-${i}`}
                data-answer
                className="flex flex-col gap-2"
              >
                <Bubble who="mine">{a.question}</Bubble>
                <div className="space-y-2 rounded-lg border p-3">
                  {(a.answer?.source === "records" || a.answer?.source === "ai") && (
                    <div className="flex justify-end">
                      {a.answer.source === "records" ? (
                        <Badge variant="success">{w.fromYourRecords}</Badge>
                      ) : (
                        <Badge>{w.ai}</Badge>
                      )}
                    </div>
                  )}
                  {a.failed && <p className="text-sm text-destructive">{a.failed}</p>}
                  {a.answer && (
                    <Shown answer={a.answer} trace={false} confirm={confirm} sound={open} />
                  )}
                  {/* Questions to try, after the latest answer only: picked, one is asked. */}
                  {i === asked.length - 1 && a.answer?.suggestions?.length ? (
                    <div className="space-y-1">
                      <p className="text-xs text-muted-foreground">{w.tryAsking}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {a.answer.suggestions.map((s) => (
                          <Button
                            key={s}
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={busy}
                            onClick={() => void send(s)}
                          >
                            {s}
                          </Button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            ))}
          </ChatLog>
        </ChatPanel>
      )}
    </>
  );
}

/**
 * The button stays clear of what the page has under it (T3978): while the page scrolls, and when
 * it stops, a control (a button, a field, a link, a menu item) at the button's place tucks it
 * against the window's edge, its hint folded away, where a tap, hover or focus brings it out
 * again. A control as big as a row or a card (the whole row opens a record) does not count: it is
 * the page itself, and the button floats over it. Not while Ask is open: the panel stands above it
 * then. The page never reserves a strip for the button.
 */
function useClearOfControls(open: boolean) {
  useEffect(() => {
    const corner = () => document.querySelector<HTMLElement>('[data-chat="corner"]');
    if (open) {
      corner()?.removeAttribute("data-tucked");
      return;
    }
    let frame = 0;
    const look = () => {
      frame = 0;
      const el = corner();
      const button = el?.querySelector<HTMLElement>('[data-chat="launcher"]');
      if (!el || !button) return;
      const size = button.offsetWidth;
      const box = button.getBoundingClientRect();
      // Where the button stands when it is out (1rem from the edge), tucked now or not.
      const left = document.documentElement.clientWidth - 16 - size;
      const spots: [number, number][] = [];
      for (const fx of [0.1, 0.5, 0.9])
        for (const fy of [0.1, 0.5, 0.9]) spots.push([left + size * fx, box.top + box.height * fy]);
      // What shows where the button would stand: the topmost thing that is not the button.
      const covered = spots.some(([x, y]) => {
        const control = document
          .elementsFromPoint(x, y)
          .find((hit) => !el.contains(hit))
          ?.closest(CONTROLS);
        if (!control) return false;
        const at = control.getBoundingClientRect();
        return at.width * at.height <= BIG * size * size;
      });
      el.toggleAttribute("data-tucked", covered);
      // The first-use hint is wider than the button: folded (hidden, its place kept, so it is
      // measured the same folded or not) while a control lies under it, shown again when none does.
      const hint = el.querySelector<HTMLElement>('[data-chat="hint"]');
      if (hint && getComputedStyle(hint).display !== "none") {
        const at = hint.getBoundingClientRect();
        const spots: [number, number][] = [];
        for (const fx of [0.05, 0.3, 0.55, 0.8, 0.95])
          for (const fy of [0.15, 0.5, 0.85])
            spots.push([at.left + at.width * fx, at.top + at.height * fy]);
        el.toggleAttribute(
          "data-hint-folded",
          spots.some(([x, y]) => {
            const control = document
              .elementsFromPoint(x, y)
              .find((hit) => !el.contains(hit))
              ?.closest(CONTROLS);
            if (!control) return false;
            const box = control.getBoundingClientRect();
            return box.width * box.height <= BIG * size * size;
          }),
        );
      }
    };
    const soon = () => {
      if (!frame) frame = requestAnimationFrame(look);
    };
    // Scrolling and a resize move the page under the button; a page that changes by itself too.
    window.addEventListener("scroll", soon, { passive: true, capture: true });
    window.addEventListener("resize", soon);
    const watch = new MutationObserver(soon);
    watch.observe(document.body, { childList: true, subtree: true });
    soon();
    return () => {
      window.removeEventListener("scroll", soon, true);
      window.removeEventListener("resize", soon);
      watch.disconnect();
      if (frame) cancelAnimationFrame(frame);
      corner()?.removeAttribute("data-tucked");
      corner()?.removeAttribute("data-hint-folded");
    };
  }, [open]);
}

/** What a button must not cover. */
const CONTROLS = "a, button, input, select, textarea, [role='menuitem']";
/** A control more than this many times the button's own area is a whole row or card. */
const BIG = 6;

/**
 * The icon on the button. About once a minute, while the page is in view, the stars' colours fill the
 * button's circle and fade back (ask-colours in styles.css); between two plays nothing runs.
 */
/** A microphone; filled while it listens. */
function MicIcon({ listening }: { listening: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-4"
      fill={listening ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
  );
}

function LauncherIcon() {
  const at = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const button = at.current?.closest<HTMLElement>('[data-kit="ask-launch"]');
    if (!button) return;
    const still = () => button.removeAttribute("data-colours");
    const timer = setInterval(() => {
      if (!document.hidden && !matchMedia("(prefers-reduced-motion: reduce)").matches)
        button.setAttribute("data-colours", "");
    }, 60_000);
    button.addEventListener("animationend", still);
    return () => {
      clearInterval(timer);
      button.removeEventListener("animationend", still);
      still();
    };
  }, []);
  return (
    <span ref={at} className="contents">
      <AskIcon />
    </span>
  );
}

/** Ask's icon, drawn here alone: on the button and beside the name. */
function AskIcon() {
  return (
    <svg data-ask-icon aria-hidden="true" viewBox="0 0 24 24" fill="none">
      <path
        fill="var(--ask-main)"
        transform="translate(8.25 12.4)"
        d="M0 -8 Q2.56 -2.56 8 0 Q2.56 2.56 0 8 Q-2.56 2.56 -8 0 Q-2.56 -2.56 0 -8Z"
      />
      <path
        fill="var(--ask-upper)"
        transform="translate(17.85 6.2)"
        d="M0 -4.1 Q1.312 -1.312 4.1 0 Q1.312 1.312 0 4.1 Q-1.312 1.312 -4.1 0 Q-1.312 -1.312 0 -4.1Z"
      />
      <path
        fill="var(--ask-lower)"
        transform="translate(18 17)"
        d="M0 -3.3 Q1.056 -1.056 3.3 0 Q1.056 1.056 0 3.3 Q-1.056 1.056 -3.3 0 Q-1.056 -1.056 0 -3.3Z"
      />
    </svg>
  );
}

function AskLabel({ name }: { name: string }) {
  return (
    <span data-ask-label>
      <AskIcon />
      <span>{name}</span>
    </span>
  );
}
