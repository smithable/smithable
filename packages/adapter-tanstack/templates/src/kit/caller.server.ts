// Smithable app kit: who your own code acts as (docs/design/custom-code-surface.md §2). Access
// rests on the caller given to the functions in src/generated/use, so a caller is handed out and
// never made up: this module remembers each one it made, and for which request.
import { AsyncLocalStorage } from "node:async_hooks";
import type { Viewer } from "./access";
import { currentRequest } from "./trace.server";

declare class HandedOut {
  /** In types only: a viewer written by hand, or a copy of a caller, is no Caller. */
  private readonly handedOut: true;
}

/** Who is asking, as the app handed it out: a viewer that cannot be changed. */
export type Caller = Readonly<Viewer> & HandedOut;

/** Work that no request asked for (a timer, a job): each run is its own, as each request is. */
const runs = new AsyncLocalStorage<object>();
const current = (): object | undefined => currentRequest() ?? runs.getStore();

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

/** Runs your own code as the viewer: within the current request, else as a run of its own. */
export function asCaller<T>(viewer: Viewer | null, run: (caller: Caller | null) => T): T {
  return current() ? run(handOut(viewer)) : runs.run({}, () => run(handOut(viewer)));
}

/** The caller, when the app made it for this request; anything else is refused. */
export function accepted(caller: Caller | null): Viewer | null {
  if (caller === null) return null;
  const within = made.get(caller);
  if (within && (within === TEST || within === current())) return caller;
  throw new Error(
    within
      ? "This caller was handed out for another request. Ask currentCaller() in each request, and never keep one."
      : "This caller was not handed out by the app. Pass on the one your code was given, or currentCaller(), never a copy.",
  );
}

/** A caller for a test (src/kit/testing.ts); never outside a test run: the build fixes the mode. */
export function testCaller(viewer: Viewer): Caller {
  if (import.meta.env.MODE !== "test")
    throw new Error("A test's caller is made in a test run only.");
  return make(viewer, TEST);
}
