// A pane opens on the latest project (T2185, T2260): the page's copy can be older than the disk for
// as long as the preview takes to answer after a change made elsewhere, and a form that starts from
// it has its first change refused, or puts an older value back.
import { type ReactNode, useEffect, useState } from "react";

/** How long a pane waits for the project; a daemon slower than this leaves it on the page's copy. */
const WAIT_MS = 5000;

/** Settles once the load has ended, also when it failed, or after the wait. It never rejects. */
export function loadedOrLate(load: () => Promise<unknown>, wait = WAIT_MS): Promise<void> {
  return new Promise((open) => {
    const late = setTimeout(open, wait);
    // Inside a promise, so a load that throws at once counts as failed too.
    new Promise((loaded) => loaded(load()))
      .catch(() => undefined)
      .finally(() => {
        clearTimeout(late);
        open();
      });
  });
}

/**
 * Looks for something that comes on the screen with a pane until it is there, and says so when it
 * never comes. It looks for longer than a pane may wait for the project, so a slow load is not
 * taken for a missing place. Returns the way to stop looking.
 */
export function lookInPane<T>(
  find: () => T | undefined,
  found: (it: T) => void,
  missing: () => void,
  wait = WAIT_MS + 5000,
): () => void {
  const until = Date.now() + wait;
  const look = () => {
    const it = find();
    if (it !== undefined) found(it);
    else if (Date.now() < until) timer = setTimeout(look, 100);
    else missing();
  };
  let timer = setTimeout(look, 150);
  return () => clearTimeout(timer);
}

/**
 * Keeps hold of a place on the page: the same element while it is there, and the one that took its
 * place when a pane made its form anew. `came` is called once with each new one.
 */
export function keptOrAnew<T extends { isConnected: boolean }>(
  first: T | undefined,
  find: () => T | undefined,
  came: (it: T) => void,
): () => T | undefined {
  let it = first;
  return () => {
    if (it?.isConnected) return it;
    it = find();
    if (it) came(it);
    return it;
  };
}

/**
 * Whether a pane may show its form: false from its opening until the project is loaded. Once true
 * it stays true, so nothing typed is ever taken down by a load. Without a load it is true at once.
 */
export function useLatest(load?: () => Promise<unknown>): boolean {
  const [ready, setReady] = useState(!load);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the pane opens.
  useEffect(() => {
    if (!load) return;
    let closed = false;
    void loadedOrLate(load).then(() => {
      if (!closed) setReady(true);
    });
    return () => {
      closed = true;
    };
  }, []);
  return ready;
}

/** Holds back a pane that takes its starting values from the project as it is made. */
export function OnLatest({
  load,
  waiting,
  children,
}: {
  load: () => Promise<unknown>;
  /** Shown meanwhile, where an empty place would look broken. */
  waiting?: ReactNode;
  children: ReactNode;
}) {
  return useLatest(load) ? children : waiting;
}
