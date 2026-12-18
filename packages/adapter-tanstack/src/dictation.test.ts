import { expect, test } from "vitest";

// The kit file is the app's own; it is loaded as the app would have it, not compiled here.
const path: string = "../templates/src/kit/dictation.ts";
const { appended, dictation, recognitionOf } = (await import(path)) as {
  appended: (typed: string, words: string) => string;
  dictation: (options: {
    Rec: new () => FakeRec;
    lang: string;
    final: (words: string) => void;
    interim: (words: string) => void;
    state: (state: string) => void;
  }) => { start: () => void; stop: () => void; listening: boolean };
  recognitionOf: (win: object) => unknown;
};

class FakeRec {
  static made: FakeRec[] = [];
  lang = "";
  continuous = true;
  interimResults = false;
  started = 0;
  aborted = 0;
  onresult: ((event: unknown) => void) | null = null;
  onerror: ((event: { error?: string }) => void) | null = null;
  onend: (() => void) | null = null;
  constructor() {
    FakeRec.made.push(this);
  }
  start() {
    this.started++;
  }
  abort() {
    this.aborted++;
  }
}

const setup = () => {
  FakeRec.made = [];
  const log: string[] = [];
  const d = dictation({
    Rec: FakeRec,
    lang: "sv-SE",
    final: (words) => log.push(`final:${words}`),
    interim: (words) => log.push(`interim:${words}`),
    state: (state) => log.push(`state:${state}`),
  });
  return { d, log };
};
const said = (words: string, isFinal: boolean) => ({
  resultIndex: 0,
  results: [{ isFinal, 0: { transcript: words } }],
});

test("nothing is heard until a press starts it, and it listens for one utterance in the app's language", () => {
  const { d, log } = setup();
  expect(FakeRec.made).toHaveLength(0);
  expect(log).toEqual([]);
  d.start();
  const [r] = FakeRec.made;
  expect(r).toMatchObject({ lang: "sv-SE", continuous: false, interimResults: true, started: 1 });
  expect(d.listening).toBe(true);
  // A second press while it listens starts nothing more.
  d.start();
  expect(FakeRec.made).toHaveLength(1);
});

test("final words are handed on, interim ones only shown", () => {
  const { d, log } = setup();
  d.start();
  const r = FakeRec.made[0] as FakeRec;
  r.onresult?.(said("how many cust", false));
  r.onresult?.(said("  how many customers  ", true));
  expect(log).toEqual([
    "state:listening",
    "interim:how many cust",
    "final:how many customers",
    "interim:",
  ]);
});

test("a result that arrives after a stop, or after a newer start, is ignored", () => {
  const { d, log } = setup();
  d.start();
  const old = FakeRec.made[0] as FakeRec;
  d.stop();
  expect(old.aborted).toBe(1);
  old.onresult?.(said("late", true));
  old.onerror?.({ error: "network" });
  old.onend?.();
  d.start();
  const next = FakeRec.made[1] as FakeRec;
  // The stopped recognizer's handlers are gone; a callback kept by the browser changes nothing.
  old.onresult?.(said("later still", true));
  expect(log.filter((l) => l.startsWith("final"))).toEqual([]);
  next.onresult?.(said("now", true));
  expect(log.filter((l) => l.startsWith("final"))).toEqual(["final:now"]);
});

test("a refusal, a silence and a fault each end it in their own way", () => {
  for (const [error, last] of [
    ["not-allowed", "refused"],
    ["service-not-allowed", "refused"],
    ["no-speech", "idle"],
    ["aborted", "idle"],
    ["audio-capture", "failed"],
  ] as const) {
    const { d, log } = setup();
    d.start();
    (FakeRec.made[0] as FakeRec).onerror?.({ error });
    expect(log.at(-1), error).toBe(`state:${last}`);
    expect(d.listening).toBe(false);
  }
});

test("it ends by itself after an utterance and a start that throws is a fault", () => {
  const { d, log } = setup();
  d.start();
  (FakeRec.made[0] as FakeRec).onend?.();
  expect(log.at(-1)).toBe("state:idle");
  expect(d.listening).toBe(false);
  class Broken extends FakeRec {
    override start() {
      throw new Error("already started");
    }
  }
  const failing = dictation({
    Rec: Broken,
    lang: "en",
    final: () => {},
    interim: () => {},
    state: (s) => log.push(`state:${s}`),
  });
  failing.start();
  expect(log.at(-1)).toBe("state:failed");
  expect(failing.listening).toBe(false);
});

test("words are placed after what was typed, never over it", () => {
  expect(appended("", "how many")).toBe("how many");
  expect(appended("show the", "customers")).toBe("show the customers");
  expect(appended("show the ", "customers")).toBe("show the customers");
  expect(appended("typed", "")).toBe("typed");
});

test("the browser's recognizer is found, or there is none", () => {
  class A {}
  class B {}
  expect(recognitionOf({ SpeechRecognition: A, webkitSpeechRecognition: B })).toBe(A);
  expect(recognitionOf({ webkitSpeechRecognition: B })).toBe(B);
  expect(recognitionOf({})).toBeUndefined();
});

test("a box stays dictated only when words are added to its end or start (T4186)", async () => {
  const { stillSpoken } = (await import(path)) as {
    stillSpoken: (before: string, after: string) => boolean;
  };
  expect(stillSpoken("show orders", "show orders today please")).toBe(true);
  expect(stillSpoken("show orders", "please show orders")).toBe(true);
  // The heard words deleted after typing, a paste over them, a correction: typed.
  expect(stillSpoken("show orders today please", "today please")).toBe(false);
  expect(stillSpoken("show orders", "show invoices")).toBe(false);
  expect(stillSpoken("how do a user add", "how does a user add")).toBe(false);
  expect(stillSpoken("show orders", "")).toBe(false);
});
