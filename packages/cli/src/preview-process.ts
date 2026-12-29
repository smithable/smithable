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

/** How long a server that was asked to stop has before it is made to. */
const STOP_GRACE = 5000;

/** What is used of the started process: studio.ts starts it. */
export interface PreviewChild {
  pid?: number | undefined;
  on: (event: "exit" | "error", listener: () => void) => unknown;
}

export interface PreviewProcess {
  start: () => void;
  stop: () => void;
  /** Resolves once the server is gone, at the latest soon after the grace. */
  close: () => Promise<void>;
  /** Cuts the grace short: a server that is still ending goes now. */
  hurry: () => void;
  /** This process is ending with no time to ask: the server goes now. */
  drop: () => void;
  /** Aborts on `close`: what waits for the preview stops waiting. */
  closed: AbortSignal;
}

/**
 * The preview's server process. When it stops by itself (a crash), it starts again: at once for
 * the first few stops in a minute, then with a growing pause up to two minutes, and never for
 * good, so a burst of crashes after a broken change does not leave the preview dead until a
 * restart. `stop` ends it and any restart that was waiting; after `close` nothing starts again.
 *
 * A server caught in an endless loop never gets to a request to stop, so after a grace it is
 * killed. A start waits until the old server is gone, since that one has the port.
 */
export function previewProcess(
  spawn: () => PreviewChild,
  log: (text: string) => void,
): PreviewProcess {
  let current: PreviewChild | undefined;
  let waiting: ReturnType<typeof setTimeout> | undefined;
  let restarts: number[] = [];
  /** The server that was asked to stop and is not gone yet, and what follows once it is. */
  let ending: { child: PreviewChild; hard: ReturnType<typeof setTimeout> } | undefined;
  let startNext = false;
  const gone = Promise.withResolvers<void>();
  const closing = new AbortController();
  // Its own process group, so what it started goes with it. False when there is none to signal.
  const kill = (child: PreviewChild, signal: "SIGTERM" | "SIGKILL") => {
    if (!child.pid) return false;
    try {
      return process.kill(-child.pid, signal);
    } catch {
      return false;
    }
  };
  const hurry = () => {
    if (ending) kill(ending.child, "SIGKILL");
  };
  const drop = () => {
    if (current) kill(current, "SIGKILL");
    hurry();
  };
  const stop = () => {
    clearTimeout(waiting);
    startNext = false;
    const child = current;
    current = undefined;
    if (!child || !kill(child, "SIGTERM")) return;
    const hard = setTimeout(() => {
      log("The preview did not stop when asked to; ending it.\n");
      hurry();
    }, STOP_GRACE);
    ending = { child, hard };
  };
  const start = () => {
    if (closing.signal.aborted) return;
    clearTimeout(waiting);
    if (ending) {
      startNext = true;
      return;
    }
    const child = spawn();
    current = child;
    // A spawn that failed says "error" and no "exit"; unheard, it would end Studio itself.
    const stopped = () => {
      if (current !== child) return;
      current = undefined;
      restarts = [...restarts.filter((t) => Date.now() - t < RESTART_WINDOW), Date.now()];
      const delay = previewRestartDelay(restarts.length);
      log(
        delay > 1000
          ? `The preview keeps stopping; trying again in ${Math.round(delay / 1000)} s.\n`
          : "The preview stopped; starting it again.\n",
      );
      waiting = setTimeout(start, delay);
    };
    child.on("exit", () => {
      // What it started and left behind may still have the port.
      kill(child, "SIGKILL");
      if (ending?.child !== child) return stopped();
      clearTimeout(ending.hard);
      ending = undefined;
      if (closing.signal.aborted) gone.resolve();
      else if (startNext) start();
    });
    // With a pid it did start (a kill that failed, say), and its "exit" tells when it ends.
    child.on("error", () => {
      if (!child.pid) stopped();
    });
  };
  const close = () => {
    closing.abort();
    stop();
    if (!ending) gone.resolve();
    return gone.promise;
  };
  return { start, stop, close, hurry, drop, closed: closing.signal };
}
