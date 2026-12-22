// The request a stronger model has now ("Looking closer…"), by the name it was sent with, outside
// React as the log lines are (logs.ts): App hears Studio's events, and only Smith's panel shows this.
import { useSyncExternalStore } from "react";

let turn: string | undefined;
const listeners = new Set<() => void>();

export const closerStore = {
  set(now: string) {
    turn = now;
    for (const listener of listeners) listener();
  },
  get: () => turn,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

/** Whether the request sent as `mine` is the one: a late word of an earlier one is not. */
export const useCloser = (mine: string | undefined) => {
  const now = useSyncExternalStore(closerStore.subscribe, closerStore.get);
  return mine !== undefined && now === mine;
};
