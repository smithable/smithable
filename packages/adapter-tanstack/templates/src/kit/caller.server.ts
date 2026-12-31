// Smithable app kit: who your own code acts as (docs/design/custom-code-surface.md §2). Access
// rests on the caller given to the functions in src/generated/use, so a caller is handed out and
// never made up: this module remembers each one it made, and for which request.
import { AsyncLocalStorage } from "node:async_hooks";
import type { Viewer } from "./access";
import { currentRequest, outsideTrace } from "./trace.server";

declare class HandedOut {
  /** In types only: a viewer written by hand, or a copy of a caller, is no Caller. */
  private readonly handedOut: true;
}

/** Who is asking, as the app handed it out: a viewer that cannot be changed. */
export type Caller = Readonly<Viewer> & HandedOut;

/** Work that no request asked for (a timer, a job): each run is its own, as each request is. */
const runs = new AsyncLocalStorage<{ viewer: Viewer | null }>();
/** The request or the run this is part of, to tell it from every other. */
export const current = (): object | undefined => currentRequest() ?? runs.getStore();
/**
 * The run this is part of, with whom it is for; undefined in a request. The clock it runs by may
 * still hold the request that started it, so a run is asked before any session is read.
 */
export const currentRun = (): { viewer: Viewer | null } | undefined =>
  currentRequest() ? undefined : runs.getStore();
/** The app itself, while a timer or a job of its own runs; undefined in a request. */
export const ownWork = (): Viewer | undefined => {
  const viewer = currentRun()?.viewer;
  return viewer?.system ? viewer : undefined;
};
/** A new run as the viewer. */
const runAs = <T>(viewer: Viewer | null, run: () => T): T => runs.run({ viewer }, run);

/** A test's callers, which count in every request the test makes. */
const TEST = {};
/** Each caller made, and the request or run it counts in. */
const made = new WeakMap<object, object>();

function make(viewer: Viewer, within: object): Caller {
  const caller = Object.freeze({ ...viewer }) as Caller;
  made.set(caller, within);
  return caller;
}

/** The viewer as a caller of the current request; null, a visitor, stays null. */
export function handOut(viewer: Viewer | null): Caller | null {
  if (viewer === null) return null;
  const within = current();
  if (!within) throw new Error("A caller is handed out within a request or a job only.");
  // One of this request's already: a hook gets the caller whose change it follows.
  return made.get(viewer) === within ? (viewer as Caller) : make(viewer, within);
}

/** What a custom action's `touches` lets it write: a model whole, or by update these fields. */
export interface Contract {
  action: string;
  writes: Readonly<Record<string, true | readonly string[]>>;
}
/** The contract of the action that runs, if it has one. */
const contracts = new AsyncLocalStorage<Contract | undefined>();

/**
 * Runs your own code as the viewer: within the current request, else as a run of its own. An
 * action's contract holds until it has run, whatever file its code is in; a hook that follows
 * comes through here again, without one.
 */
export function asCaller<T>(
  viewer: Viewer | null,
  run: (caller: Caller | null) => T,
  contract?: Contract,
): T {
  return contracts.run(contract, () =>
    current() ? run(handOut(viewer)) : runAs(viewer, () => run(handOut(viewer))),
  );
}

/** The values, when the action that runs may write them by its contract; anything else is refused. */
export function contracted<V extends object>(
  model: string,
  how: "create" | "update" | "remove",
  values: V,
): V {
  const contract = contracts.getStore();
  const may = contract?.writes[model];
  if (!contract || may === true) return values;
  // Read once: what is checked is what is written.
  const given = Object.entries(values).filter(([, value]) => value !== undefined);
  const beyond = given.map(([key]) => key).filter((key) => !may?.includes(key));
  if (may && how === "update" && typeof values !== "function" && !beyond.length)
    return Object.fromEntries(given) as V;
  throw new Error(
    `The action ${contract.action} may not ${how} ${model}${beyond.length && may && how === "update" ? `.${beyond.join(", ")}` : ""}: its touches ${may ? `name only ${may.map((f) => `${model}.${f}`).join(", ")}` : `do not name it under writes`}.`,
  );
}

/**
 * Runs a job of the app's own (src/custom/hooks.ts, daily) as the app itself, as a timer runs: no
 * role's grants apply, and Activity names the job. Each is a run of its own and part of no
 * request, also when a request started the clock it runs by.
 */
export function asApp<T>(job: string, run: (caller: Caller) => T): T {
  const viewer: Viewer = { id: `timer:${job}`, name: "", email: "", role: "", system: true };
  return outsideTrace(() =>
    contracts.run(undefined, () => runAs(viewer, () => run(handOut(viewer) as Caller))),
  );
}

/** The steps of one `together` (together.server.ts): over, or refused by what went wrong. */
export interface Steps {
  ended?: boolean;
  wrong?: { error: unknown };
}
let steps: Steps | undefined;

/**
 * Runs the function given to `together`. It is done at once, so nothing else runs meanwhile, and
 * whatever asks for a caller then was called by it, beside the steps it was given: a change with
 * its own hooks, which could not be undone. That is refused, and all of it with it.
 */
export function stepping<T>(run: (steps: Steps) => T): T {
  const mine: Steps = {};
  steps = mine;
  try {
    const result = run(mine);
    if (mine.wrong) throw mine.wrong.error;
    return result;
  } finally {
    mine.ended = true;
    steps = undefined;
  }
}

/** The caller, when the app made it for this request; anything else is refused. */
export function accepted(caller: Caller | null): Viewer | null {
  if (steps) {
    steps.wrong ??= {
      error: new Error(
        "Inside together, use the functions it gives (use.orders.update(…)): one of src/generated/use called beside them is no part of it.",
      ),
    };
    throw steps.wrong.error;
  }
  if (caller === null) return null;
  const within = made.get(caller);
  if (within && (within === TEST || within === current())) return caller;
  throw new Error(
    within
      ? "This caller was handed out for another request. Ask currentCaller() in each request, and never keep one."
      : "This caller was not handed out by the app. Pass on the one your code was given, or currentCaller(), never a copy.",
  );
}

/** Whether this is a caller handed to your own code, which decides by itself whom a record names. */
export const ownCode = (viewer: Viewer | null): boolean => viewer !== null && made.has(viewer);

/** A caller for a test (src/kit/testing.ts); never outside a test run: the build fixes the mode. */
export function testCaller(viewer: Viewer): Caller {
  if (import.meta.env.MODE !== "test")
    throw new Error("A test's caller is made in a test run only.");
  return make(viewer, TEST);
}
