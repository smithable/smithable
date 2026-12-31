// Smithable app kit: how a reading view goes on (docs/design/reading-view.md §4), without a screen,
// so that every rule can be tested: which part is shown, whether the parts turn by themselves, when
// the view goes dark, and when the device's screen is kept on. Reading.tsx is its screen, and
// sounding.ts plays the parts' sounds (docs/design/sound.md §6).
import type { Sounds } from "./sounding";

export const TIMES = {
  /** With Fade on: how long after the last touch, in ms, the view begins to go dark. */
  darkAfter: 120_000,
  /** How long it takes to go dark. */
  darkOver: 20_000,
  /** The screen is let go this long after the last touch or turn. */
  letGoAfter: 600_000,
  /** The next part comes this long after a sound that turns the parts has ended. */
  afterSound: 1_000,
  /** A sound starts this long after a turn by hand: of several quick ones, only the last one's. */
  settled: 300,
};

/** The paces a reader may choose, in seconds; the app's own `seconds` stands among them. */
export const paces = (own: number) =>
  [...new Set([5, 10, 20, 30, 60, 120, own])].sort((a, b) => a - b);

/** The part an address names (`?_part=3`), from 0: the first for one that names none of them. */
export function partAt(named: string | null, count: number): number {
  const n = named && /^\d+$/.test(named) ? Number(named) : 0;
  return n >= 1 && n <= count ? n - 1 : 0;
}

/**
 * The parts in their order: by the field, the largest or latest first when `descending`; equal ones
 * and those without a value, which come last, in the order they were added.
 */
export function inOrder<R extends { id: number }>(
  rows: readonly R[],
  field?: string,
  descending = false,
): R[] {
  const value = (row: R) => {
    const stored = (row as Record<string, unknown>)[field ?? "id"] as number | "" | null;
    return stored === "" ? null : stored;
  };
  return [...rows].sort((a, b) => {
    const [x, y] = [value(a) ?? null, value(b) ?? null];
    // Dates that are objects are compared by their time.
    const order = x === null || y === null ? +(x === null) - +(y === null) : +(x > y) - +(x < y);
    const turned = descending && x !== null && y !== null ? -order : order;
    return turned || a.id - b.id;
  });
}

export interface Turned {
  /** The part shown, from 0. */
  at: number;
  /** The parts turn by themselves. */
  playing: boolean;
  /** The last part has had its time. */
  over: boolean;
  fade: boolean;
  dark: boolean;
  /** Its sound was to be played, and there is none, or it cannot be had: the part waits for a hand. */
  silent: boolean;
}

/** The browser's promise to keep the screen on. */
export interface Lock {
  release(): Promise<void>;
  /** Called when the browser itself has let the screen go. */
  onRelease(done: () => void): void;
}

/**
 * Questions of which only the last one's answer counts, and that only while `here`: an answer that
 * comes after the reader has closed the view, asked again or gone to another page is dropped.
 */
export function lastAsked(here: () => boolean) {
  let last = 0;
  const from = (mine: number) => () => mine === last && here();
  return {
    /** A new question: whether its answer still counts, when it comes. */
    ask: () => from(++last),
    /** The same, for a question that leaves the last one's answer to count too. */
    beside: () => from(last),
    /** No answer to anything asked before now counts. */
    drop() {
      last++;
    },
  };
}

export function turning({
  count,
  at,
  seconds,
  turns = "time",
  sounds,
  askForScreen,
  has = () => true,
  changed,
}: {
  count: number;
  /** The part to begin at, from 0. */
  at: number;
  /** How long a part stays while they turn by themselves. */
  seconds: number;
  /** What a part waits for once Play is pressed: a hand, its time (and its sound), or its sound. */
  turns?: "hand" | "time" | "sound";
  /** The parts' sounds, where they have any. */
  sounds?: Sounds;
  /** Asks the browser to keep the screen on; null where it cannot, or is not to. */
  askForScreen: (() => Promise<Lock>) | null;
  /** Whether a part is there to be shown: a long list comes some records at a time. */
  has?: (at: number) => boolean;
  changed: (now: Turned) => void;
}) {
  let now: Turned = { at, playing: false, over: false, fade: false, dark: false, silent: false };
  let closed = false;
  let shown = true;
  const set = (change: Partial<Turned>) => {
    now = { ...now, ...change };
    changed(now);
  };

  // The part's time: what is left of it while the tab is hidden, started anew by a turn. Where the
  // sound turns the parts, it is the moment after the sound.
  const whole = () => (turns === "time" ? seconds * 1000 : TIMES.afterSound);
  let left = whole();
  let since = 0;
  let due: ReturnType<typeof setTimeout> | undefined;
  // Its sound: the player has it, and it has ended or there is none to wait for.
  let begun = false;
  let heard = !sounds;
  let starting: ReturnType<typeof setTimeout> | undefined;
  function stop() {
    clearTimeout(starting);
    if (due === undefined) return;
    clearTimeout(due);
    due = undefined;
    left -= Date.now() - since;
  }
  function run() {
    stop();
    if (closed || !now.playing) return;
    if (!heard) {
      if (!sounds?.has(now.at)) return mute();
      sounds.play(now.at, !begun);
      begun = true;
    }
    // In the dark and in a hidden tab a part's time stands still; a sound goes on, and what it turns.
    if (turns === "time" ? !shown || now.dark : !heard) return;
    since = Date.now();
    due = setTimeout(() => {
      due = undefined;
      left = 0;
      if (!heard) return;
      sign();
      if (now.at < count - 1) turn(now.at + 1, false);
      else set({ playing: false, over: true });
    }, left);
  }
  /** Nothing is heard with this part: it has its time alone, or waits for a hand. */
  function mute() {
    begun = false;
    if (turns !== "time") return set({ silent: true });
    heard = true;
    run();
  }
  /** Its whole time again; a sound that plays goes on. */
  function anew() {
    stop();
    if (turns === "time") left = whole();
    run();
  }
  /** Another part, or the same from its beginning. */
  function fresh(byHand: boolean) {
    stop();
    left = whole();
    begun = false;
    heard = !sounds;
    sounds?.pause();
    if (byHand && sounds && now.playing) starting = setTimeout(run, TIMES.settled);
    else run();
  }
  /** One turn, on or back, to a part still on its way: made when it comes. */
  let owed = 0;
  function turn(to: number, byHand = true) {
    owed = 0;
    if (closed || to < 0 || to >= count || to === now.at) return;
    if (!has(to)) {
      owed = Math.sign(to - now.at);
      return;
    }
    set({ at: to, over: false, silent: false });
    fresh(byHand);
  }

  // The dark.
  let dimming: ReturnType<typeof setTimeout> | undefined;
  function waitForDark() {
    clearTimeout(dimming);
    if (closed || !now.fade || now.dark) return;
    dimming = setTimeout(() => {
      set({ dark: true });
      // The reader's place is kept: the part has its whole time again once the view is lit.
      run();
    }, TIMES.darkAfter);
  }

  // The device's screen: wanted while a sound plays, and for ten minutes after it or the last touch
  // or turn.
  let audible = false;
  let lastSign = Number.NEGATIVE_INFINITY;
  let lock: Lock | null = null;
  let asking = false;
  /** Said no to: not asked again before the next touch, or before the tab is shown again. */
  let refused = false;
  /** How often the tab was hidden or shown. */
  let showings = 0;
  let lettingGo: ReturnType<typeof setTimeout> | undefined;
  const remaining = () => lastSign + TIMES.letGoAfter - Date.now();
  const wanted = () => !closed && shown && (audible || remaining() > 0);
  function letGo() {
    const held = lock;
    lock = null;
    held?.release().catch(() => {});
  }
  function look() {
    lettingGo = undefined;
    if (!wanted()) return letGo();
    if (!audible) lettingGo = setTimeout(look, remaining());
  }
  function keepOn() {
    if (!askForScreen) return;
    if (!lettingGo) look();
    if (lock || asking || refused || !wanted()) return;
    asking = true;
    const then = showings;
    askForScreen()
      .then((given) => {
        asking = false;
        lock = given;
        given.onRelease(() => {
          if (lock === given) lock = null;
        });
        // It may come late: the view closed, the tab hidden, or the time gone meanwhile.
        if (!wanted()) letGo();
      })
      .catch(() => {
        // Refused, at a low battery for example: the view goes on as before. Asked for just as the
        // tab was hidden, the no was about that, and it is asked for once more when it is shown.
        asking = false;
        refused = then === showings;
        keepOn();
      });
  }
  function sign() {
    lastSign = Date.now();
    keepOn();
  }

  sign();
  return {
    /** A touch or a key. False when all it did was to light the dark. */
    touch(): boolean {
      if (closed) return false;
      const wasDark = now.dark;
      refused = false;
      sign();
      if (wasDark) {
        set({ dark: false });
        anew();
      }
      waitForDark();
      return !wasDark;
    },
    /** They turn by themselves from here; after the last one, from the first again. */
    play() {
      if (closed || now.playing) return;
      const again = now.over;
      set({ playing: true, over: false, ...(again ? { at: 0 } : {}) });
      if (again) fresh(false);
      else run();
    },
    pause() {
      if (closed || !now.playing) return;
      stop();
      owed = 0;
      sounds?.pause();
      set({ playing: false, silent: false });
    },
    next: () => turn(now.at + 1),
    previous: () => turn(now.at - 1),
    /** The part the address names now. */
    show: (to: number) => turn(to),
    pace(chosen: number) {
      seconds = chosen;
      anew();
    },
    setFade(fade: boolean) {
      if (closed) return;
      set({ fade, dark: false });
      waitForDark();
    },
    /** The part's sound is heard, or no longer. */
    sounding(is: boolean) {
      if (closed || is === audible) return;
      audible = is;
      if (is && now.silent) set({ silent: false });
      sign();
    },
    ended() {
      if (closed || !begun || heard) return;
      if (turns === "hand") {
        begun = false;
        return set({ playing: false });
      }
      heard = true;
      run();
    },
    failed() {
      if (!closed && begun && !heard) mute();
    },
    /**
     * The parts are another number of them now, and the one shown stands at `to`; or another stands
     * there, when the one shown was taken away.
     */
    recount(parts: number, to: number, another = false) {
      if (closed) return;
      count = parts;
      if (to !== now.at) set({ at: to });
      if (another && sounds) {
        set({ silent: false });
        fresh(false);
      }
      if (owed) turn(now.at + owed);
    },
    /** The browser's tab is hidden or shown again; hidden, it loses the screen by itself. */
    setShown(is: boolean) {
      if (is !== shown) showings++;
      shown = is;
      refused = false;
      run();
      if (is) keepOn();
      else letGo();
    },
    close() {
      if (closed) return;
      stop();
      closed = true;
      sounds?.pause();
      clearTimeout(dimming);
      clearTimeout(lettingGo);
      letGo();
    },
  };
}
