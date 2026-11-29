/**
 * One line per change in Studio's log, with SMITHABLE_TIMINGS set: where the time went from the
 * request to the preview answering again (T1793). It carries an operation's name, a revision,
 * numbers and why packages were installed: never an argument, a file's name or content.
 */
import { AsyncLocalStorage } from "node:async_hooks";

export interface ChangeTiming {
  operation: string;
  since: number;
  /** Where its next lap starts: its own, so another change's laps do not move it. */
  mark: number;
  laps: Record<string, number>;
  installBecause?: string;
  /** The change failed halfway and was put back. */
  rolledBack?: boolean;
}

/** What happened after the operation answered. */
export interface Followed {
  change?: string;
  devServer?: number;
  previewReady?: number;
  /** The preview did not answer cleanly within its wait. */
  previewTimedOut?: boolean;
  /** The packages changed, so the preview was started again. */
  previewRestarted?: boolean;
  mediaSync?: number;
  mediaFiles?: number;
}

const current = new AsyncLocalStorage<ChangeTiming>();

export const changeTiming = (operation: string): ChangeTiming => {
  const now = Date.now();
  return { operation, since: now, mark: now, laps: {} };
};

/** Runs a change so that its laps are kept with it, and no other change's. */
export const during = <T>(timing: ChangeTiming, run: () => T): T => current.run(timing, run);

/** Starts the running change's clock again. */
export function marked(now = Date.now()): void {
  const timing = current.getStore();
  if (timing) timing.mark = now;
}

/**
 * A step of the running change ended: how long it took, by the change's own clock. Undefined
 * outside a change.
 */
export function lapped(step: string, now = Date.now()): number | undefined {
  const timing = current.getStore();
  if (!timing) return undefined;
  const ms = now - timing.mark;
  timing.laps[step] = (timing.laps[step] ?? 0) + ms;
  timing.mark = now;
  return ms;
}

export function installing(why: string): void {
  const timing = current.getStore();
  if (timing) timing.installBecause = why;
}

/** The line's stages, each made of the operation's laps. An undo's own work is in "apply". */
const STAGES = {
  apply: ["start", "repository", "uncommitted", "apply and validate", "required but empty", "undo"],
  snapshot: ["database snapshot"],
  generate: ["generate"],
  install: ["install"],
  tools: ["drizzle-kit", "route generator", "migration", "generate and tools"],
  check: ["data and type check"],
  commit: ["commit"],
};

/** Above this in all, the line is marked as a warning. */
const SLOW = 5000;

export function changeLine(timing: ChangeTiming, after: Followed, now = Date.now()): string {
  const ms: Record<string, number> = {};
  for (const [stage, laps] of Object.entries(STAGES))
    ms[stage] = laps.reduce((sum, lap) => sum + (timing.laps[lap] ?? 0), 0);
  const { change, devServer, previewReady, mediaSync, mediaFiles, ...flags } = after;
  Object.assign(ms, { devServer, previewReady, mediaSync });
  const total = now - timing.since;
  // What no stage covers (the request's own reads, a wait), so the stages add up to the total.
  ms.other = Math.max(0, total - Object.values(ms).reduce((sum, n) => sum + (n ?? 0), 0));
  ms.total = total;
  const line = JSON.stringify({
    change,
    // The name comes with the request: anything but a plain name is not written.
    operation: /^[A-Za-z]{1,60}$/.test(timing.operation) ? timing.operation : "unknown",
    ms,
    mediaFiles,
    install: timing.installBecause,
    rolledBack: timing.rolledBack,
    ...flags,
  });
  return `${total > SLOW ? "[warn] " : ""}[time] change ${line}`;
}
