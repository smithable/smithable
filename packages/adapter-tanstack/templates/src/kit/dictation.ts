// Smithable app kit: press-to-dictate for Ask (docs/design/ask-defaults.md §2, T4065). The
// browser's own speech recognition, started only by a press, one utterance at a time; what it
// writes out is handed on as words for the person to read and edit, never sent. No audio is kept
// here: the browser holds it, and a browser may send it to its maker (Ask says so first).

/** The part of a browser's recognizer this uses (SpeechRecognition, or webkit's). */
export interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
}
export interface RecognitionEvent {
  resultIndex: number;
  results: ArrayLike<{ isFinal: boolean; 0?: { transcript?: string } }>;
}
export type RecognitionClass = new () => Recognition;

/** The browser's recognizer, or none where it has no speech recognition. */
export function recognitionOf(win: object): RecognitionClass | undefined {
  const found = win as {
    SpeechRecognition?: RecognitionClass;
    webkitSpeechRecognition?: RecognitionClass;
  };
  return found.SpeechRecognition ?? found.webkitSpeechRecognition;
}

/** idle; listening; refused (the person or the browser said no to the microphone); failed (it could not listen). */
export type Dictating = "idle" | "listening" | "refused" | "failed";

/**
 * One dictation: start listens for one utterance, stop (or the end of it) ends it. Whatever ends it,
 * every later callback of that recognizer is ignored: a result that arrives after a close, a
 * change of person or a stop is never placed anywhere.
 */
export function dictation(options: {
  Rec: RecognitionClass;
  lang: string;
  /** Words the browser is sure of, to place in the draft. */
  final: (words: string) => void;
  /** Words it is still working on, to show and not to place. */
  interim: (words: string) => void;
  state: (state: Dictating) => void;
}) {
  let generation = 0;
  let current: Recognition | undefined;
  const release = (r: Recognition) => {
    r.onresult = null;
    r.onerror = null;
    r.onend = null;
    try {
      r.abort();
    } catch {
      // Already over.
    }
  };
  const stop = () => {
    // A new generation first: nothing the old recognizer says after this counts.
    generation++;
    const r = current;
    current = undefined;
    if (r) release(r);
    options.interim("");
    options.state("idle");
  };
  const start = () => {
    if (current) return;
    const mine = ++generation;
    const r = new options.Rec();
    r.lang = options.lang;
    r.continuous = false;
    r.interimResults = true;
    const live = () => mine === generation && current === r;
    r.onresult = (event) => {
      if (!live()) return;
      let heard = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const words = result?.[0]?.transcript ?? "";
        if (result?.isFinal) {
          if (words.trim()) options.final(words.trim());
        } else heard += words;
      }
      options.interim(heard);
    };
    r.onerror = (event) => {
      if (!live()) return;
      current = undefined;
      options.interim("");
      const refused = event.error === "not-allowed" || event.error === "service-not-allowed";
      // Nothing heard, or ended by us, is only the end of it.
      const quiet = event.error === "no-speech" || event.error === "aborted";
      options.state(refused ? "refused" : quiet ? "idle" : "failed");
    };
    r.onend = () => {
      if (!live()) return;
      current = undefined;
      options.interim("");
      options.state("idle");
    };
    current = r;
    options.state("listening");
    try {
      r.start();
    } catch {
      current = undefined;
      options.state("failed");
    }
  };
  return {
    start,
    stop,
    get listening() {
      return current !== undefined;
    },
  };
}

/** The words placed after what was typed, with one space between, never over it. */
export function appended(typed: string, words: string): string {
  if (!words) return typed;
  return typed && !/\s$/.test(typed) ? `${typed} ${words}` : `${typed}${words}`;
}

/** A stretch of a box that was dictated: from where, to where (T4186). */
export type Heard = [number, number];

/**
 * The stretches of a box that are still dictated after an edit (T4186). The edit is the selection
 * the person had when it began, when the box agrees with it (a paste over a selection, a deletion of
 * it), otherwise the one stretch that differs. What lies outside it stays, shifted by what was added
 * or removed; what lay inside it is typed or gone. Only where speech was heard is kept, never the words.
 */
export function afterEdit(
  spans: Heard[],
  before: string,
  after: string,
  selected?: Heard,
): Heard[] {
  let [from, to] = [0, 0];
  const [start, stop] = selected ?? [-1, -1];
  if (
    start >= 0 &&
    start <= stop &&
    stop <= before.length &&
    after.startsWith(before.slice(0, start)) &&
    after.endsWith(before.slice(stop)) &&
    after.length >= start + (before.length - stop)
  ) {
    [from, to] = [start, stop];
  } else {
    const most = Math.min(before.length, after.length);
    while (from < most && before[from] === after[from]) from++;
    let same = 0;
    while (
      same < most - from &&
      before[before.length - 1 - same] === after[after.length - 1 - same]
    )
      same++;
    to = before.length - same;
  }
  const moved = after.length - before.length;
  const kept: Heard[] = [];
  for (const [a, b] of spans) {
    if (a < from) kept.push([a, Math.min(b, from)]);
    if (b > to) kept.push([Math.max(a, to) + moved, b + moved]);
  }
  return kept.filter(([a, b]) => b > a);
}
