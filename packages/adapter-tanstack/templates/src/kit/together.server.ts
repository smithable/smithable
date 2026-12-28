// Smithable app kit: several changes, all or nothing (docs/design/custom-code-surface.md §3.2).
// What your own code calls is in src/generated/use/together.server.ts; this runs it: one
// transaction, each step's own checks inside it, and what follows a change after the commit.
import { db } from "#/db";
import type { Viewer } from "./access";
import { accepted, type Caller, current, type Steps, stepping } from "./caller.server";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

declare class Marked {
  /** In types only: nothing your code writes is a claim. */
  private readonly marked: true;
}

/**
 * An incoming call's claim: given to `together`, the call is marked done in the commit of its
 * writes, so a second delivery is a repeat. It says nothing and does nothing by itself.
 */
export type Claim = Marked;

/** Each claim made, by the generated handler of an incoming call and by nothing else, and the call it is of. */
const claims = new WeakMap<object, { mark: (tx: Tx) => void; within: object | undefined }>();

/** What marks a call done, as a claim too: a handler from before calls it with its own transaction. */
export function claimOf(mark: (tx: Tx) => void): Claim & ((tx: Tx) => void) {
  claims.set(mark, { mark, within: current() });
  return mark as Claim & ((tx: Tx) => void);
}

/** A change made in a transaction, and what follows it once that is committed: files, then hooks. */
export interface Written<Row> {
  row: Row;
  after: () => Promise<void>;
}

declare class HandedOut {
  /** In types only: a run is made below and nowhere else. */
  private readonly handedOut: true;
}

/** One `together` as it runs, for the functions it gives: whom they act as is looked up by it, never said. */
export type Run = HandedOut;

interface Running {
  viewer: Viewer | null;
  tx: Tx;
  steps: Steps;
  /** What follows the changes made so far. */
  after: Written<unknown>["after"][];
}
const running = new WeakMap<object, Running>();

/** A step: refused once its callback has ended, and after one that was refused, also when that was caught. */
function step<T>(run: Run, work: (now: Running) => T): T {
  const now = running.get(run);
  if (!now) throw new Error("Only together gives the functions that make its steps.");
  if (now.steps.ended)
    throw new Error(
      "This together has ended: its functions work only inside the function it runs.",
    );
  if (now.steps.wrong) throw now.steps.wrong.error;
  try {
    return work(now);
  } catch (error) {
    now.steps.wrong = { error };
    throw error;
  }
}

/** A step that reads, in the transaction. */
export function reads<T>(run: Run, work: (viewer: Viewer | null, tx: Tx) => T): T {
  return step(run, ({ viewer, tx }) => work(viewer, tx));
}

/**
 * A step that changes a record: what follows it waits for the commit. The callback gets a copy, so
 * what it does to it changes neither what the hooks are given nor which files are cleaned up.
 */
export function writes<Row>(run: Run, work: (viewer: Viewer | null) => Written<Row>): Row {
  return step(run, ({ viewer, after }) => {
    const written = work(viewer);
    after.push(written.after);
    return structuredClone(written.row);
  });
}

/** Runs the callback in one transaction as the caller, then what follows its changes. */
export async function allOrNothing<Use, T>(
  caller: Caller | null,
  uses: (run: Run) => Use,
  callback: (use: Use) => T,
  claim: Claim | undefined,
): Promise<T> {
  const viewer = accepted(caller);
  const claimed = claim === undefined ? undefined : claims.get(Object(claim));
  if (claim !== undefined && (!claimed || claimed.within !== current()))
    throw new Error(
      "This claim is not the one this incoming call was given. Pass that on as it is.",
    );
  const after: Running["after"] = [];

  const result = db.transaction((tx) => {
    claimed?.mark(tx);
    return stepping((steps) => {
      const run = {} as Run;
      running.set(run, { viewer, tx, steps, after });
      const given = callback(uses(run));
      if (typeof (given as { then?: unknown } | undefined)?.then === "function") {
        // Its own failure, once its steps are refused, is this one's.
        Promise.resolve(given).catch(() => {});
        throw new Error(
          "What together runs is done at once: give it a function that is not async and returns no promise. Read what you need before it, and send mail or call a service after it.",
        );
      }
      return given;
    });
  });

  // Saved. Every step's hooks run, whatever another's do; the first failure is then the answer,
  // marked as one that came after the change (committed, src/generated/hooks.ts).
  let failed: { error: unknown } | undefined;
  for (const follow of after)
    try {
      await follow();
    } catch (error) {
      failed ??= { error };
    }
  if (failed) throw failed.error;
  return result;
}
