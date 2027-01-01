// Smithable app kit: one id for one request, and a line for every request (docs/design/
// logging.md §2 and §3.1). The id is in the W3C traceparent format that OpenTelemetry uses: a
// caller's or the front door's is continued, otherwise one is made. Code never passes it on by
// hand: the logs ask this module.
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { fault } from "./faults.server";
import { now } from "./now";
import { LOOK_HEADER, LOOK_RANGE } from "./show-window";

interface Trace {
  traceId: string;
  spanId: string;
  /** The request's one time: every read of what is on show weighs records at it (show-window.md §4). */
  at: number;
  /**
   * The time a person chose to look at (show-window.md §6), as their tab sent it: read only for
   * the records they may change, never for a write; undefined when they look at now.
   */
  lookAt?: number;
  /** Who the request is for, once known: a user's id or a key's name. */
  who?: string;
  role?: string;
  /** The client, for the audit log (docs/design/logging.md §3.3). */
  address?: string;
  browser?: string;
  /** How a change was asked for, when not by a page: "Ask" (docs/design/assistant.md §7). */
  through?: string;
  /** Whether a fault of this request is in the log already. */
  faulted?: boolean;
}

const store = new AsyncLocalStorage<Trace>();
const TRACEPARENT = /^[0-9a-f]{2}-([0-9a-f]{32})-[0-9a-f]{16}-[0-9a-f]{2}$/;
const hex = (bytes: number) => randomBytes(bytes).toString("hex");

/** The request's one time, taken when it began; outside a request (a timer), the time now. */
export function requestNow(): Date {
  const at = store.getStore()?.at;
  return at === undefined ? now() : new Date(at);
}

/** The time the request looks at, when its person chose one (see Trace.lookAt). */
export function lookingAt(): Date | undefined {
  const at = store.getStore()?.lookAt;
  return at === undefined ? undefined : new Date(at);
}

/** A tab's chosen time (LOOK_HEADER): milliseconds since 1970, within ten years of now. */
function lookAt(request: Request, now: number): number | undefined {
  const given = Number(request.headers.get(LOOK_HEADER));
  return given && Number.isSafeInteger(given) && Math.abs(given - now) < LOOK_RANGE
    ? given
    : undefined;
}

/** The current request itself, to tell it from every other; undefined outside a request. */
export function currentRequest(): object | undefined {
  return store.getStore();
}

/** The current request's trace id; undefined outside a request. */
export function traceId(): string | undefined {
  return store.getStore()?.traceId;
}

/** Who the current request is for, as far as known: the app log names them. */
export function traceWhoNow(): string | undefined {
  return store.getStore()?.who;
}

/** The current request's id, who and the client; outside a request, nothing (the app's own work). */
export function traceDetails(): Omit<Trace, "spanId" | "at" | "faulted"> | undefined {
  const trace = store.getStore();
  if (!trace) return undefined;
  const { spanId: _, at: __, faulted: ___, ...details } = trace;
  return details;
}

/** Runs the app's own work started from a request outside it, e.g. sending what it queued. */
export function outsideTrace<T>(run: () => T): T {
  return store.exit(run);
}

/** Says who the request is for (the viewer, a key), for the access line. */
export function traceWho(who: string, role?: string): void {
  const trace = store.getStore();
  if (trace) Object.assign(trace, { who, role });
}

/** Says how the request's changes were asked for ("Ask"), for the audit log. */
export function traceThrough(through: string): void {
  const trace = store.getStore();
  if (trace) trace.through = through;
}

/** Says that a fault of the request is logged, so that its answer is not counted as another. */
export function traceFault(): void {
  const trace = store.getStore();
  if (trace) trace.faulted = true;
}

/**
 * The address and path as the access line keeps them: a query's names, never its values, and
 * never a sent document's link (/d/<token>, record-documents.md §5) or a pay link (/p/<token>,
 * payments.md §4.1).
 */
export function loggedPath(url: URL): string {
  const names = [...new Set(url.searchParams.keys())];
  const path = url.pathname.replace(/^\/([dp])\/[^/]+/, (_, kind) => `/${kind}/…`);
  return names.length ? `${path}?${names.join("&")}` : path;
}

/**
 * Runs one request inside its trace, answers with its traceparent and writes its access line:
 * the time, the id, what was asked, the answer, who asked and from where. No cookies, keys,
 * bodies or query values.
 */
export async function traced(
  request: Request,
  address: string | undefined,
  run: () => Promise<Response>,
): Promise<Response> {
  const given = TRACEPARENT.exec(request.headers.get("traceparent") ?? "")?.[1];
  // An all-zero id is invalid in the standard: a new one is made instead.
  const traceId = given && !/^0+$/.test(given) ? given : hex(16);
  const at = now().getTime();
  const trace: Trace = {
    traceId,
    spanId: hex(8),
    at,
    lookAt: lookAt(request, at),
    address,
    browser: request.headers.get("user-agent") ?? undefined,
  };
  const started = performance.now();
  const line = (status: number, size?: number, error?: string) => {
    process.stdout.write(
      `${JSON.stringify({
        time: new Date().toISOString(),
        log: "access",
        trace: traceId,
        method: request.method,
        path: loggedPath(new URL(request.url)),
        status,
        ms: Math.round(performance.now() - started),
        who: trace.who ?? "visitor",
        ...(trace.role ? { role: trace.role } : {}),
        address,
        browser: request.headers.get("user-agent") ?? undefined,
        size,
        error,
      })}\n`,
    );
    // A failure nothing else has told of.
    if (status === 500 && !trace.faulted) fault("request");
  };
  let response: Response;
  try {
    response = await store.run(trace, run);
  } catch (error) {
    // A request that throws is in the log too, as the 500 it becomes, with the error's kind; one
    // the browser left before its answer (another page, a closed tab) is no fault: a 499.
    if (request.signal.aborted && error === request.signal.reason) line(499);
    else line(500, undefined, error instanceof Error ? error.name : typeof error);
    throw error;
  }
  const traceparent = `00-${traceId}-${trace.spanId}-01`;
  try {
    response.headers.set("traceparent", traceparent);
  } catch {
    // A response whose headers are fixed (a redirect made by Response.redirect): copied.
    response = new Response(response.body, response);
    response.headers.set("traceparent", traceparent);
  }
  line(response.status, Number(response.headers.get("content-length")) || undefined);
  return response;
}
