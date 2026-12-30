import { afterEach, beforeEach, expect, test, vi } from "vitest";

// A reading view's sounds (docs/design/sound.md §6): when they start, stop and turn the parts, by a
// fake clock, with a stand-in for the browser's player. The kit files are the app's own.
interface Turned {
  at: number;
  playing: boolean;
  over: boolean;
  dark: boolean;
  silent: boolean;
}
interface Lock {
  release: () => Promise<void>;
  onRelease: (done: () => void) => void;
}
interface Teller {
  touch: () => boolean;
  play: () => void;
  pause: () => void;
  next: () => void;
  previous: () => void;
  pace: (seconds: number) => void;
  setFade: (fade: boolean) => void;
  setShown: (shown: boolean) => void;
  recount: (count: number, at: number, another?: boolean) => void;
  close: () => void;
}
interface Sounds {
  has: (at: number) => boolean;
  play: (at: number, anew: boolean) => void;
  pause: () => void;
  leave: () => void;
}
const kit: string = "../templates/src/kit";
const { turning } = (await import(`${kit}/turning.ts`)) as {
  turning: (options: {
    count: number;
    at: number;
    seconds: number;
    turns: "hand" | "time" | "sound";
    sounds: Sounds;
    askForScreen: (() => Promise<Lock>) | null;
    has?: (at: number) => boolean;
    changed: (now: Turned) => void;
  }) => Teller;
};
const { sounding } = (await import(`${kit}/sounding.ts`)) as {
  sounding: (
    player: unknown,
    source: (at: number) => string | undefined,
    told: () => Teller | null,
  ) => Sounds;
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});
const seconds = (n: number) => vi.advanceTimersByTimeAsync(n * 1000);

/** The browser's player, as far as the view uses it: its events come a moment after what they tell. */
class Player extends EventTarget {
  paused = true;
  ended = false;
  error: object | null = null;
  /** What was heard, each from where it was started. */
  heard: string[] = [];
  /** What the next start is refused with. */
  refuse: string | undefined;
  /** The page's other players, stopped by this one. */
  others = [{ pause: vi.fn() }];
  ownerDocument = { querySelectorAll: () => [this, ...this.others] };
  #src = "";
  #at = 0;
  get src() {
    return this.#src;
  }
  set src(src: string) {
    this.#src = src;
    this.#at = 0;
    this.paused = true;
    this.ended = false;
    this.error = null;
  }
  get currentTime() {
    return this.#at;
  }
  set currentTime(at: number) {
    this.#at = at;
    this.ended = false;
  }
  #tell(name: string) {
    setTimeout(() => this.dispatchEvent(new Event(name)), 0);
  }
  play() {
    if (this.refuse) return Promise.reject(Object.assign(new Error(), { name: this.refuse }));
    if (this.src.includes("gone")) {
      this.error = {};
      this.#tell("error");
      return Promise.reject(Object.assign(new Error(), { name: "NotSupportedError" }));
    }
    if (!this.paused) return Promise.resolve();
    if (this.ended) this.currentTime = 0;
    this.paused = false;
    this.heard.push(this.#at ? `${this.src} on` : this.src);
    this.#tell("play");
    this.#tell("playing");
    return Promise.resolve();
  }
  pause() {
    if (this.paused) return;
    this.paused = true;
    this.#at = 1;
    this.#tell("pause");
  }
  /** It comes to its end. */
  async end() {
    this.paused = true;
    this.ended = true;
    this.#tell("pause");
    this.#tell("ended");
    await vi.advanceTimersByTimeAsync(1);
  }
}

function reading({
  sounds = ["a", "b", "c"],
  turns = "sound",
  ask = null,
  has,
}: {
  sounds?: (string | undefined)[];
  turns?: "hand" | "time" | "sound";
  ask?: (() => Promise<Lock>) | null;
  has?: (at: number) => boolean;
} = {}) {
  const player = new Player();
  let teller: Teller | null = null;
  let now = { at: 0, playing: false, over: false, dark: false, silent: false };
  const one = sounding(
    player,
    (at) => sounds[at],
    () => teller,
  );
  const made = turning({
    count: sounds.length,
    at: 0,
    seconds: 20,
    turns,
    sounds: one,
    askForScreen: ask,
    has,
    changed: (next) => {
      now = next;
    },
  });
  teller = made;
  return { ...made, player, sounds, now: () => now };
}
/** A screen the browser gives, and whether it is held. */
function screen() {
  let held = 0;
  const ask = vi.fn(async (): Promise<Lock> => {
    held++;
    return {
      release: async () => {
        held--;
      },
      onRelease: () => {},
    };
  });
  return { ask, held: () => held };
}

test("nothing is heard before Play; then the next part comes a second after the sound, and the last one stops", async () => {
  const r = reading();
  await seconds(60);
  r.next();
  r.previous();
  await seconds(60);
  expect(r.player.heard).toEqual([]);
  r.play();
  expect(r.player.heard).toEqual(["a"]);
  // One that played on the page behind stops.
  expect(r.player.others[0]?.pause).toHaveBeenCalled();
  await seconds(300);
  expect(r.now()).toMatchObject({ at: 0, playing: true });
  await r.player.end();
  await seconds(0.9);
  expect(r.now().at).toBe(0);
  await seconds(0.1);
  expect(r.now().at).toBe(1);
  expect(r.player.heard).toEqual(["a", "b"]);
  await r.player.end();
  await seconds(1);
  await r.player.end();
  await seconds(1);
  expect(r.now()).toMatchObject({ at: 2, playing: false, over: true });
  await seconds(300);
  expect(r.player.heard).toEqual(["a", "b", "c"]);
  // Again, from the first.
  r.play();
  expect(r.now()).toMatchObject({ at: 0, playing: true, over: false });
  expect(r.player.heard.at(-1)).toBe("a");
});

test("one part alone is heard again from its beginning", async () => {
  const r = reading({ sounds: ["a"] });
  r.play();
  await r.player.end();
  await seconds(1);
  expect(r.now()).toMatchObject({ playing: false, over: true });
  r.play();
  expect(r.player.heard).toEqual(["a", "a"]);
});

test("by hand, Play plays the part's sound and stops at its end", async () => {
  const r = reading({ turns: "hand" });
  r.play();
  await r.player.end();
  expect(r.now()).toMatchObject({ at: 0, playing: false, over: false });
  await seconds(60);
  expect(r.now().at).toBe(0);
  r.play();
  expect(r.player.heard).toEqual(["a", "a"]);
  // Turned while it plays, the next one is heard; after its end, or paused, a turn is silent.
  await seconds(5);
  r.next();
  await seconds(1);
  expect(r.player.heard.at(-1)).toBe("b");
  r.pause();
  r.next();
  await seconds(5);
  expect(r.now()).toMatchObject({ at: 2, playing: false });
  expect(r.player.heard).toHaveLength(3);
});

test("a pause keeps the place in the sound; another part's starts at its beginning", async () => {
  const r = reading();
  r.play();
  await seconds(3);
  r.pause();
  await seconds(1);
  expect(r.player.paused).toBe(true);
  expect(r.now().playing).toBe(false);
  r.play();
  expect(r.player.heard).toEqual(["a", "a on"]);
  // Paused in the second after its end, the next part comes when it goes on.
  await r.player.end();
  await seconds(0.5);
  r.pause();
  await seconds(60);
  expect(r.now().at).toBe(0);
  r.play();
  await seconds(0.6);
  expect(r.now().at).toBe(1);
  expect(r.player.heard.at(-1)).toBe("b");
});

test("a turn by hand stops the sound at once, and of five quick ones only the last one's is heard", async () => {
  const r = reading({ sounds: ["a", "b", "c", "d", "e", "f", "g"] });
  r.play();
  await seconds(2);
  for (let i = 0; i < 5; i++) {
    r.next();
    expect(r.player.paused).toBe(true);
    await seconds(0.1);
  }
  expect(r.now()).toMatchObject({ at: 5, playing: true });
  await seconds(1);
  expect(r.player.heard).toEqual(["a", "f"]);
  // Its end turns one part, not two.
  await r.player.end();
  await seconds(1);
  expect(r.now().at).toBe(6);
});

test("with a time, a part stays for it or for its sound, whichever is longer", async () => {
  const r = reading({ turns: "time" });
  r.play();
  await seconds(5);
  await r.player.end();
  await seconds(14);
  expect(r.now().at).toBe(0);
  await seconds(1);
  expect(r.now().at).toBe(1);
  await seconds(50);
  expect(r.now().at).toBe(1);
  await r.player.end();
  expect(r.now().at).toBe(2);
  // Another pace begins the time anew, and leaves the sound alone.
  await seconds(3);
  r.pace(5);
  await r.player.end();
  await seconds(4.9);
  expect(r.now()).toMatchObject({ playing: true, over: false });
  await seconds(0.1);
  expect(r.now()).toMatchObject({ playing: false, over: true });
  expect(r.player.heard).toEqual(["a", "b", "c"]);
});

test("a part without a sound, or whose sound is gone, waits for a hand and says so", async () => {
  for (const missing of [undefined, "gone"]) {
    const r = reading({ sounds: ["a", missing, "c"] });
    r.play();
    await r.player.end();
    await seconds(1.1);
    expect(r.now()).toMatchObject({ at: 1, playing: true, silent: true });
    await seconds(600);
    expect(r.now().at).toBe(1);
    r.next();
    expect(r.now()).toMatchObject({ at: 2, silent: false });
    await seconds(1);
    expect(r.player.heard).toEqual(["a", "c"]);
    // Back to it and paused: nothing is waited for, and nothing said.
    r.previous();
    await seconds(1);
    expect(r.now().silent).toBe(true);
    r.pause();
    expect(r.now()).toMatchObject({ playing: false, silent: false });
  }
});

test("with a time, a part whose sound cannot be had has its time alone", async () => {
  for (const missing of [undefined, "gone"]) {
    const r = reading({ sounds: [missing, "b"], turns: "time" });
    r.play();
    await seconds(19);
    expect(r.now()).toMatchObject({ at: 0, silent: false });
    await seconds(1);
    expect(r.now().at).toBe(1);
    expect(r.player.heard).toEqual(["b"]);
  }
});

test("a start the browser refuses offers Play again, and one the reader's headset stops is paused", async () => {
  const r = reading();
  r.player.refuse = "NotAllowedError";
  r.play();
  await seconds(1);
  expect(r.now()).toMatchObject({ playing: false, silent: false });
  r.player.refuse = undefined;
  r.play();
  await seconds(1);
  expect(r.now().playing).toBe(true);
  // From outside the view: a headset's button, or a call.
  r.player.pause();
  await seconds(1);
  expect(r.now().playing).toBe(false);
  void r.player.play();
  await seconds(1);
  expect(r.now().playing).toBe(true);
});

test("the dark and a hidden tab leave the sound playing, and the parts it turns", async () => {
  const r = reading({ sounds: ["a", "b", "c", "d"] });
  r.setFade(true);
  r.play();
  r.touch();
  await seconds(121);
  expect(r.now()).toMatchObject({ dark: true, at: 0, playing: true });
  expect(r.player.paused).toBe(false);
  await r.player.end();
  await seconds(1);
  expect(r.now()).toMatchObject({ dark: true, at: 1 });
  // A touch only lights: the sound goes on.
  expect(r.touch()).toBe(false);
  expect(r.now()).toMatchObject({ dark: false, at: 1 });
  expect(r.player.heard).toEqual(["a", "b"]);
  r.setShown(false);
  await r.player.end();
  await seconds(1);
  expect(r.now().at).toBe(2);
  expect(r.player.heard).toEqual(["a", "b", "c"]);
});

test("with a time, the dark lets the sound end and keeps the place", async () => {
  const r = reading({ turns: "time" });
  r.setFade(true);
  r.touch();
  r.pace(120);
  await seconds(115);
  r.play();
  await seconds(6);
  expect(r.now().dark).toBe(true);
  expect(r.player.paused).toBe(false);
  await r.player.end();
  await seconds(600);
  expect(r.now()).toMatchObject({ at: 0, dark: true });
  r.touch();
  await seconds(119);
  expect(r.now().at).toBe(0);
  await seconds(1);
  expect(r.now().at).toBe(1);
  expect(r.player.heard).toEqual(["a", "b"]);
});

test("the screen is kept on while a sound plays, and for ten minutes after it", async () => {
  const s = screen();
  const r = reading({ sounds: ["a"], ask: s.ask });
  r.play();
  await seconds(45 * 60);
  expect(s.held()).toBe(1);
  await r.player.end();
  await seconds(9 * 60);
  expect(s.held()).toBe(1);
  await seconds(61);
  expect(s.held()).toBe(0);
  // One that waits for the network is not heard: the ten minutes run.
  r.play();
  await seconds(1);
  expect(s.held()).toBe(1);
  r.player.dispatchEvent(new Event("waiting"));
  await seconds(601);
  expect(s.held()).toBe(0);
  r.player.dispatchEvent(new Event("playing"));
  await seconds(601);
  expect(s.held()).toBe(1);
});

test("a view that is not to keep the screen on asks for none, also while a sound plays", async () => {
  const s = screen();
  vi.stubGlobal("navigator", { wakeLock: { request: s.ask } });
  const r = reading({ ask: null });
  r.play();
  await seconds(60);
  r.touch();
  expect(s.ask).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

test("the record being read is taken away: its sound stops, and its neighbour's is heard", async () => {
  const r = reading();
  r.play();
  await seconds(2);
  r.sounds.splice(0, 1);
  r.recount(2, 0, true);
  await seconds(1);
  expect(r.now()).toMatchObject({ at: 0, playing: true });
  expect(r.player.heard).toEqual(["a", "b"]);
  // Only moved in the list: its sound goes on.
  r.sounds.unshift("new");
  r.recount(3, 1);
  await seconds(1);
  expect(r.now().at).toBe(1);
  expect(r.player.heard).toEqual(["a", "b"]);
});

test("a part still on its way is heard when it comes", async () => {
  let here = 1;
  const r = reading({ has: (at) => at < here });
  r.play();
  await r.player.end();
  await seconds(30);
  expect(r.now()).toMatchObject({ at: 0, playing: true });
  here = 3;
  r.recount(3, 0);
  await seconds(1);
  expect(r.now().at).toBe(1);
  expect(r.player.heard).toEqual(["a", "b"]);
});

test("closed, it is silent, and nothing starts it again", async () => {
  const r = reading();
  r.play();
  r.next();
  r.close();
  await seconds(60);
  expect(r.player.paused).toBe(true);
  expect(r.player.heard).toEqual(["a"]);
});
