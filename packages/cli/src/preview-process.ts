/** Stops within this long count towards the pause between restarts. */
export const RESTART_WINDOW = 10 * 60_000;

/**
 * How long to wait before starting the preview again after its n-th stop in the window: at
 * once (a second) for the first five, then 10 s, 20 s, 40 s, 80 s and two minutes from then on.
 */
export function previewRestartDelay(stopsInWindow: number): number {
  if (stopsInWindow <= 5) return 1000;
  return Math.min(120_000, 10_000 * 2 ** (stopsInWindow - 6));
}

/** What is used of the started process: studio.ts starts it. */
export interface PreviewChild {
  pid?: number | undefined;
  on: (event: "exit" | "error", listener: () => void) => unknown;
}

export interface PreviewProcess {
  start: () => void;
  stop: () => void;
  close: () => void;
  /** Aborts on `close`: what waits for the preview stops waiting. */
  closed: AbortSignal;
}

/**
 * The preview's server process. When it stops by itself (a crash), it starts again: at once for
 * the first few stops in a minute, then with a growing pause up to two minutes, and never for
 * good, so a burst of crashes after a broken change does not leave the preview dead until a
 * restart. `stop` ends it and any restart that was waiting; after `close` nothing starts again.
 */
export function previewProcess(
  spawn: () => PreviewChild,
  log: (text: string) => void,
): PreviewProcess {
  let current: PreviewChild | undefined;
  let waiting: ReturnType<typeof setTimeout> | undefined;
  let restarts: number[] = [];
  const closing = new AbortController();
  // Its own process group, so what it started goes with it, also when it has itself ended.
  const end = () => {
    const child = current;
    current = undefined;
    if (child?.pid) {
      try {
        process.kill(-child.pid);
      } catch {}
    }
  };
  const stop = () => {
    clearTimeout(waiting);
    end();
  };
  const start = () => {
    if (closing.signal.aborted) return;
    clearTimeout(waiting);
    const child = spawn();
    current = child;
    // A spawn that failed says "error" and no "exit"; unheard, it would end Studio itself.
    const stopped = () => {
      if (current !== child) return;
      end();
      restarts = [...restarts.filter((t) => Date.now() - t < RESTART_WINDOW), Date.now()];
      const delay = previewRestartDelay(restarts.length);
      log(
        delay > 1000
          ? `The preview keeps stopping; trying again in ${Math.round(delay / 1000)} s.\n`
          : "The preview stopped; starting it again.\n",
      );
      waiting = setTimeout(start, delay);
    };
    child.on("exit", stopped);
    // With a pid it did start (a kill that failed, say), and its "exit" tells when it ends.
    child.on("error", () => {
      if (!child.pid) stopped();
    });
  };
  const close = () => {
    closing.abort();
    stop();
  };
  return { start, stop, close, closed: closing.signal };
}
