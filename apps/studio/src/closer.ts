// Whether a stronger model has the request being read now ("Looking closer…"), outside React as the
// log lines are (logs.ts): App hears Studio's events, and only Smith's panel shows this.
import { useSyncExternalStore } from "react";

let closer = false;
const listeners = new Set<() => void>();

export const closerStore = {
  /** True when Studio says so; false when a request is sent. */
  set(now: boolean) {
    closer = now;
    for (const listener of listeners) listener();
  },
  get: () => closer,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

export const useCloser = () => useSyncExternalStore(closerStore.subscribe, closerStore.get);
