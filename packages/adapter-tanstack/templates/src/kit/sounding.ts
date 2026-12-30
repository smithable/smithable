// Smithable app kit: the one player of a reading view (docs/design/sound.md §6). It is given each
// part's sound in turn, for a phone may refuse a second one that no press started. turning.ts says when.

/** The parts' sounds, as the view starts and stops them. */
export interface Sounds {
  /** Whether the part has one. */
  has: (at: number) => boolean;
  /** Plays the part's: from its beginning when `anew`, else from where it was stopped. */
  play: (at: number, anew: boolean) => void;
  pause: () => void;
}
/** Who is told what the player does, whoever asked for it. */
interface Told {
  play(): void;
  pause(): void;
  /** It is heard now, or no longer: also while it waits for the network. */
  sounding(is: boolean): void;
  ended(): void;
  /** It cannot be had: gone, no sound, or no network. */
  failed(): void;
}

export function sounding(
  player: HTMLAudioElement,
  source: (at: number) => string | undefined,
  told: () => Told | null,
): Sounds & { leave: () => void } {
  let given: string | undefined;
  /** It is to play: a stop that nobody here asked for is the reader's own, by a headset or a call. */
  let meant = false;
  const listening = new AbortController();
  // An event may come after the player was given another sound: what it is now decides, not the event.
  const on = (name: string, is: () => boolean, then: () => void) =>
    player.addEventListener(name, () => is() && then(), { signal: listening.signal });
  const done = () => {
    meant = false;
    told()?.sounding(false);
  };
  on(
    "playing",
    () => meant && !player.paused,
    () => told()?.sounding(true),
  );
  on(
    "waiting",
    () => meant,
    () => told()?.sounding(false),
  );
  on(
    "play",
    () => !meant && !player.paused,
    () => told()?.play(),
  );
  on(
    "pause",
    () => meant && player.paused && !player.ended,
    () => told()?.pause(),
  );
  on(
    "ended",
    () => meant && player.ended,
    () => {
      done();
      told()?.ended();
    },
  );
  on(
    "error",
    () => meant && player.error !== null,
    () => {
      done();
      told()?.failed();
    },
  );
  return {
    has: (at) => source(at) !== undefined,
    play(at, anew) {
      const src = source(at);
      if (!src) return;
      meant = true;
      // One started on the page behind the view stops.
      for (const other of player.ownerDocument.querySelectorAll("audio"))
        if (other !== player) other.pause();
      if (src !== given || player.error) {
        given = src;
        player.src = src;
      } else if (anew) player.currentTime = 0;
      player.play().catch((error: unknown) => {
        // The browser wants a press first: Play is offered again. Any other failure is told above.
        if (meant && src === given && (error as Error).name === "NotAllowedError") told()?.pause();
      });
    },
    pause() {
      done();
      player.pause();
    },
    leave: () => listening.abort(),
  };
}
