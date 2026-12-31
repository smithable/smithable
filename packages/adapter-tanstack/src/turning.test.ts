import { afterEach, beforeEach, expect, test, vi } from "vitest";

// How a reading view goes on (docs/design/reading-view.md §4), by a fake clock. The kit file is the
// app's own; it is loaded as the app would have it, not compiled here.
interface Turned {
  at: number;
  playing: boolean;
  over: boolean;
  fade: boolean;
  dark: boolean;
  silent: boolean;
}
interface Sounds {
  has: (at: number) => boolean;
  play: (at: number, anew: boolean) => void;
  pause: () => void;
}
interface Lock {
  release: () => Promise<void>;
  onRelease: (done: () => void) => void;
}
const path: string = "../templates/src/kit/turning.ts";
const { inOrder, lastAsked, paces, partAt, turning } = (await import(path)) as {
  inOrder: <R extends { id: number }>(rows: R[], field?: string, descending?: boolean) => R[];
  lastAsked: (here: () => boolean) => {
    ask: () => () => boolean;
    beside: () => () => boolean;
    drop: () => void;
  };
  paces: (own: number) => number[];
  partAt: (named: string | null, count: number) => number;
  turning: (options: {
    count: number;
    at: number;
    seconds: number;
    turns?: "hand" | "time" | "sound";
    sounds?: Sounds;
    askForScreen: (() => Promise<Lock>) | null;
    has?: (at: number) => boolean;
    changed: (now: Turned) => void;
  }) => {
    touch: () => boolean;
    play: () => void;
    pause: () => void;
    next: () => void;
    previous: () => void;
    show: (at: number) => void;
    pace: (seconds: number) => void;
    setFade: (fade: boolean) => void;
    recount: (count: number, at: number, another?: boolean) => void;
    sounding: (is: boolean) => void;
    ended: () => void;
    failed: () => void;
    setShown: (shown: boolean) => void;
    close: () => void;
  };
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});
const seconds = (n: number) => vi.advanceTimersByTimeAsync(n * 1000);
const MINUTE = 60;

function reading({
  count = 3,
  at = 0,
  ask = null,
  has,
}: {
  count?: number;
  at?: number;
  ask?: (() => Promise<Lock>) | null;
  has?: (at: number) => boolean;
} = {}) {
  let now: Turned = { at, playing: false, over: false, fade: false, dark: false, silent: false };
  const teller = turning({
    count,
    at,
    seconds: 20,
    askForScreen: ask,
    has,
    changed: (next) => {
      now = next;
    },
  });
  return { ...teller, now: () => now };
}

test("the address names a part from 1; anything else is the first", () => {
  expect(partAt("3", 5)).toBe(2);
  expect(partAt("5", 5)).toBe(4);
  for (const named of ["0", "-1", "1e2", "true", "6", "2.5", "", " 2", null])
    expect(partAt(named, 5), String(named)).toBe(0);
});

test("the parts are in their order: equal ones as added, those without a value last", () => {
  const rows = [
    { id: 5, place: 2 },
    { id: 2, place: null },
    { id: 4, place: 1 },
    { id: 1, place: 2 },
    { id: 3, place: undefined },
  ];
  const ids = (list: { id: number }[]) => list.map((r) => r.id);
  expect(ids(inOrder(rows))).toEqual([1, 2, 3, 4, 5]);
  expect(ids(inOrder(rows, "place"))).toEqual([4, 1, 5, 2, 3]);
  expect(ids(inOrder(rows, "place", true))).toEqual([1, 5, 4, 2, 3]);
  const days = [
    { id: 1, on: new Date("2026-02-01") },
    { id: 2, on: new Date("2026-01-01") },
    { id: 3, on: new Date("2026-02-01") },
    { id: 4, on: "" },
    { id: 5, on: null },
  ];
  expect(ids(inOrder(days, "on"))).toEqual([2, 1, 3, 4, 5]);
  expect(ids(inOrder(days, "on", true))).toEqual([1, 3, 2, 4, 5]);
});

test("the app's own pace stands among the ones a reader may choose", () => {
  expect(paces(20)).toEqual([5, 10, 20, 30, 60, 120]);
  expect(paces(45)).toEqual([5, 10, 20, 30, 45, 60, 120]);
});

test("nothing turns by itself before Play; then each part has its time, and the last one stops", async () => {
  const r = reading();
  await seconds(300);
  expect(r.now()).toMatchObject({ at: 0, playing: false });
  r.play();
  await seconds(19);
  expect(r.now().at).toBe(0);
  await seconds(1);
  expect(r.now().at).toBe(1);
  await seconds(20);
  expect(r.now()).toMatchObject({ at: 2, playing: true, over: false });
  await seconds(20);
  expect(r.now()).toMatchObject({ at: 2, playing: false, over: true });
  await seconds(300);
  expect(r.now().at).toBe(2);
  // Again.
  r.play();
  expect(r.now()).toMatchObject({ at: 0, playing: true, over: false });
  await seconds(20);
  expect(r.now().at).toBe(1);
});

test("a turn by hand gives the part its whole time, a pause keeps what is left, a new pace begins anew", async () => {
  const r = reading({ count: 9 });
  r.play();
  await seconds(15);
  r.next();
  await seconds(19);
  expect(r.now().at).toBe(1);
  await seconds(1);
  expect(r.now().at).toBe(2);
  await seconds(15);
  r.pause();
  await seconds(100);
  expect(r.now()).toMatchObject({ at: 2, playing: false });
  r.play();
  await seconds(4);
  expect(r.now().at).toBe(2);
  await seconds(1);
  expect(r.now().at).toBe(3);
  await seconds(15);
  r.pace(60);
  await seconds(59);
  expect(r.now().at).toBe(3);
  await seconds(1);
  expect(r.now().at).toBe(4);
});

test("there is no way past the first or the last part", () => {
  const r = reading({ count: 2 });
  r.previous();
  expect(r.now().at).toBe(0);
  r.next();
  r.next();
  expect(r.now().at).toBe(1);
  r.show(7);
  expect(r.now().at).toBe(1);
});

test("a turn to a part still on its way is made once, when the part comes", async () => {
  let here = 1;
  const r = reading({ count: 9, has: (at) => at <= here });
  r.next();
  r.next();
  r.next();
  expect(r.now().at).toBe(1);
  // More have come, and one was added before the part shown.
  here = 6;
  r.recount(10, 2);
  expect(r.now().at).toBe(3);
  r.recount(10, 3);
  expect(r.now().at).toBe(3);
  // By itself too, with its whole time from there; a pause or a turn back means it no longer.
  here = 3;
  r.play();
  await seconds(50);
  expect(r.now()).toMatchObject({ at: 3, playing: true, over: false });
  here = 4;
  r.recount(10, 3);
  expect(r.now().at).toBe(4);
  await seconds(20);
  r.pause();
  here = 6;
  r.recount(10, 4);
  expect(r.now()).toMatchObject({ at: 4, playing: false });
  here = 4;
  r.next();
  r.previous();
  here = 6;
  r.recount(10, 3);
  expect(r.now().at).toBe(3);
});

test("an answer counts only for the last question, on the page that asked it", async () => {
  let path = "/steps";
  const asks = lastAsked(() => path === "/steps");
  // Read is pressed, and the reader goes to another page before the records have come.
  const shown: string[] = [];
  const show = async (name: string, ms: number) => {
    const counts = asks.ask();
    await new Promise((done) => setTimeout(done, ms));
    if (counts()) shown.push(name);
  };
  const late = show("late", 1000);
  path = "/recipes";
  await seconds(2);
  await late;
  // The same when the list is gone from the screen, though its address is back meanwhile.
  path = "/steps";
  const gone = show("gone", 1000);
  asks.drop();
  await seconds(2);
  await gone;
  expect(shown).toEqual([]);
  // Of two on their way, the last; and more of the list only while that one still counts.
  const slow = show("slow", 3000);
  const last = show("last", 1000);
  const more = asks.beside();
  await seconds(4);
  await Promise.all([slow, last]);
  expect(shown).toEqual(["last"]);
  expect(more()).toBe(true);
  asks.ask();
  expect(more()).toBe(false);
});

test("a hidden tab pauses the part's time", async () => {
  const r = reading();
  r.play();
  await seconds(12);
  r.setShown(false);
  await seconds(500);
  expect(r.now()).toMatchObject({ at: 0, playing: true });
  r.setShown(true);
  await seconds(7);
  expect(r.now().at).toBe(0);
  await seconds(1);
  expect(r.now().at).toBe(1);
});

test("parts added or taken away meanwhile leave the reader on the one shown", async () => {
  const r = reading({ count: 3, at: 1 });
  r.recount(4, 2);
  expect(r.now().at).toBe(2);
  r.next();
  expect(r.now().at).toBe(3);
  r.recount(2, 1);
  r.next();
  expect(r.now().at).toBe(1);
});

test("Fade goes dark two minutes after the last touch, keeps the place, and the touch only lights", async () => {
  const r = reading({ count: 99 });
  await seconds(10 * MINUTE);
  expect(r.now().dark).toBe(false);
  r.play();
  r.setFade(true);
  await seconds(119);
  // Turns that come by themselves are no touch.
  expect(r.now()).toMatchObject({ dark: false, at: 5 });
  expect(r.touch()).toBe(true);
  await seconds(119);
  expect(r.now().dark).toBe(false);
  await seconds(1);
  const { at } = r.now();
  expect(r.now().dark).toBe(true);
  await seconds(10 * MINUTE);
  expect(r.now().at).toBe(at);
  expect(r.touch()).toBe(false);
  expect(r.now()).toMatchObject({ dark: false, at, playing: true, fade: true });
  await seconds(19);
  expect(r.now().at).toBe(at);
  await seconds(1);
  expect(r.now().at).toBe(at + 1);
  expect(r.touch()).toBe(true);
  r.setFade(false);
  await seconds(10 * MINUTE);
  expect(r.now().dark).toBe(false);
});

/** A browser that keeps the screen on, and says when it is asked and let go. */
function screen(answer: () => Promise<void> = async () => {}) {
  const log: string[] = [];
  let released: () => void = () => {};
  return {
    log,
    /** The browser lets go by itself. */
    take: () => released(),
    ask: async (): Promise<Lock> => {
      log.push("asked");
      await answer();
      return {
        release: async () => {
          log.push("let go");
        },
        onRelease: (done) => {
          released = done;
        },
      };
    },
  };
}

test("the screen is kept on from the start, and let go ten minutes after the last touch or turn", async () => {
  const s = screen();
  const r = reading({ ask: s.ask });
  await seconds(9 * MINUTE);
  r.touch();
  await seconds(9 * MINUTE);
  expect(s.log).toEqual(["asked"]);
  await seconds(MINUTE);
  expect(s.log).toEqual(["asked", "let go"]);
  await seconds(60 * MINUTE);
  expect(s.log).toEqual(["asked", "let go"]);
  r.touch();
  await seconds(1);
  expect(s.log).toEqual(["asked", "let go", "asked"]);
  r.close();
  expect(s.log.at(-1)).toBe("let go");
});

test("turns that come by themselves keep the screen on", async () => {
  const s = screen();
  const r = reading({ count: 99, ask: s.ask });
  r.play();
  await seconds(30 * MINUTE);
  expect(s.log).toEqual(["asked"]);
});

test("a screen given late, after the view closed or the tab was hidden, is given back at once", async () => {
  const slow = () => new Promise<void>((done) => setTimeout(done, 5000));
  const closed = screen(slow);
  reading({ ask: closed.ask }).close();
  await seconds(6);
  expect(closed.log).toEqual(["asked", "let go"]);
  const hidden = screen(slow);
  const r = reading({ ask: hidden.ask });
  r.setShown(false);
  await seconds(6);
  expect(hidden.log).toEqual(["asked", "let go"]);
  r.setShown(true);
  await seconds(6);
  expect(hidden.log).toEqual(["asked", "let go", "asked"]);
});

test("refused, it is asked for at the next touch and never in a loop", async () => {
  const s = screen(() => Promise.reject(new Error("a low battery")));
  const r = reading({ count: 99, ask: s.ask });
  r.play();
  await seconds(5 * MINUTE);
  expect(s.log).toEqual(["asked"]);
  r.touch();
  await seconds(MINUTE);
  expect(s.log).toEqual(["asked", "asked"]);
});

test("refused because the tab was just hidden, it is asked for once more when it is shown", async () => {
  let no = true;
  const s = screen(async () => {
    await new Promise((done) => setTimeout(done, 1000));
    if (no) throw new Error("hidden");
  });
  const r = reading({ ask: s.ask });
  r.setShown(false);
  r.setShown(true);
  no = true;
  await seconds(1);
  no = false;
  await seconds(5);
  expect(s.log).toEqual(["asked", "asked"]);
});

test("the browser may let go by itself, and is asked again at the next touch", async () => {
  const s = screen();
  const r = reading({ ask: s.ask });
  await seconds(1);
  s.take();
  r.touch();
  await seconds(1);
  expect(s.log).toEqual(["asked", "asked"]);
});
