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

const { afterEdit } = (await import(path)) as {
  afterEdit: (
    spans: [number, number][],
    before: string,
    after: string,
    selected?: [number, number],
  ) => [number, number][];
};

const heardWords = "show orders";

test("an insertion keeps the dictated stretches, shifted (T4186)", () => {
  // Typed after, typed before, typed in the middle of what was heard.
  expect(afterEdit([[0, 11]], heardWords, `${heardWords} today`, [11, 11])).toEqual([[0, 11]]);
  expect(afterEdit([[0, 11]], heardWords, `please ${heardWords}`, [0, 0])).toEqual([[7, 18]]);
  expect(afterEdit([[0, 11]], heardWords, "show all orders", [5, 5])).toEqual([
    [0, 5],
    [9, 15],
  ]);
});

test("the same before and after is an insertion or a replacement by the selection (T4186)", () => {
  // "s" typed in front of "how", or "how" selected and "show" pasted over it: the same two strings.
  expect(afterEdit([[0, 3]], "how", "show", [0, 0])).toEqual([[1, 4]]);
  expect(afterEdit([[0, 3]], "how", "show", [0, 3])).toEqual([]);
  // The selection of a replacement that shares words with what it replaces.
  expect(afterEdit([[0, 11]], heardWords, "show invoices", [0, 11])).toEqual([]);
  expect(afterEdit([[0, 11]], heardWords, "show invoices", [5, 11])).toEqual([[0, 5]]);
});

test("a correction in the middle leaves the rest dictated; deleting what was heard leaves typed (T4186)", () => {
  const long = "how do a user add a new add";
  expect(afterEdit([[0, 27]], long, "how does a user add a new add", [6, 6])).toEqual([
    [0, 6],
    [8, 29],
  ]);
  // Typed words after the heard ones, then the heard ones deleted (selected, or by the keys).
  const both = `${heardWords} today please`;
  expect(afterEdit([[0, 11]], both, "today please", [0, 12])).toEqual([]);
  expect(afterEdit([[0, 11]], both, "today please")).toEqual([]);
  expect(afterEdit([[0, 11]], heardWords, "", [0, 11])).toEqual([]);
});

test("a selection that does not fit the edit is ignored (T4186)", () => {
  expect(afterEdit([[0, 11]], heardWords, `${heardWords}!`, [0, 4])).toEqual([[0, 11]]);
});
