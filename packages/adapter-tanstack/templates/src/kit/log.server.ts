// Smithable app kit: the app log (docs/design/logging.md §3.2). One JSON line on standard output
// per message, with the time, the level, the request's trace id and who it was for: what happened,
// with named values, never a record's contents. Custom code logs the same way:
//   log.warn("Payment provider slow", { ms: 5200 })
// An error also gets a fault line, in codes alone (faults.server.ts): the kit names its place,
// custom code names none and is "own-code".
import { AccessDenied, Conflict } from "./access";
import { fault, type Place } from "./faults.server";
import { BadInput } from "./refusal";
import { traceFault, traceId, traceWhoNow } from "./trace.server";
import { w } from "./words";

type Values = Record<string, unknown>;

function write(
  level: "info" | "warn" | "error",
  message: string,
  values: Values = {},
  place?: Place,
  error: unknown = values.error,
): void {
  const named = Object.fromEntries(
    Object.entries(values).map(([key, value]) => [
      key,
      // An error keeps its message and stack, which JSON would otherwise drop.
      value instanceof Error ? { message: value.message, stack: value.stack } : value,
    ]),
  );
  // The kit's fields last: a value named "message" or "level" never replaces them.
  const line = {
    ...named,
    time: new Date().toISOString(),
    log: "app",
    level,
    trace: traceId(),
    who: traceWhoNow(),
    message,
  };
  (level === "info" ? process.stdout : process.stderr).write(`${JSON.stringify(line)}\n`);
  if (!place) return;
  markLogged(error);
  traceFault();
  fault(place, error);
}

export const log = {
  info: (message: string, values?: Values) => write("info", message, values),
  /** `place` only for a warning that is a fault all the same, such as a mail that is tried again. */
  warn: (message: string, values?: Values, place?: Place, error?: unknown) =>
    write("warn", message, values, place, error),
  /** `error`: the error itself, where the values may not hold it; only its code is looked at. */
  error: (message: string, values?: Values, place: Place = "own-code", error?: unknown) =>
    write("error", message, values, place, error),
};

/**
 * A database error as people may see it: a unique value already taken, a record still in use,
 * or, on an add or a change (`missing` given), a reference to a record that is not there, named
 * by its field when `missing` finds it. Anything else goes to the app log; the page gets a plain
 * apology with the request's reference, which finds the log line.
 */
export function refusal(error: unknown, missing?: () => string | undefined): Error {
  // A refusal the app made itself (an owner that must be someone, a place that is full, a locked
  // field) as it is.
  if (error instanceof AccessDenied || error instanceof Conflict || error instanceof BadInput)
    return error;
  const message = error instanceof Error ? error.message : "";
  // With several columns (unique per owner), the last one is the field.
  const column = /UNIQUE constraint failed: (?:\w+\.\w+, )*\w+\.(\w+)/.exec(message)?.[1];
  if (column) return new Conflict(`taken:${column}`);
  if (message.includes("FOREIGN KEY constraint failed")) {
    if (!missing) return new Conflict("in-use");
    const field = missing();
    return new BadInput(field ? w.notThere(field) : w.someNotThere);
  }
  log.error("A change could not be saved", { error }, "save");
  const reference = traceId();
  return new Error(w.wentWrongReference(reference));
}

/**
 * Whether nobody foresaw an error: a program's own mistake (a TypeError), or what the database, the
 * disk or the network says. What the app means to say is a plain Error or one of its refusals, and
 * values that do not fit are the caller's.
 */
export function unforeseen(error: unknown): error is Error {
  if (!(error instanceof Error)) return false;
  if (error.name === "ZodError" || error.name === "AbortError") return false;
  const { code, cause, status, statusCode } = error as unknown as Record<string, unknown>;
  const answered = typeof status === "number" ? status : statusCode;
  if (typeof answered === "number" && answered < 500) return false;
  return error.name !== "Error" || code !== undefined || cause !== undefined;
}

const told = new WeakSet<Error>();
/** Says that an error is in the log already, in words of its own, so that it is not logged again. */
export function markLogged(error: unknown): void {
  if (error instanceof Error) told.add(error);
}

/**
 * What the log keeps of an error nobody foresaw: its kind, its code and where it happened. Not its
 * message, which can repeat what was sent: JSON.parse quotes it, and a failed query lists its values.
 */
function withoutWords(error: Error) {
  const { code, cause } = error as { code?: unknown; cause?: { code?: unknown } };
  const said = String(code ?? cause?.code);
  // The message ends the stack's first lines. A stack with another message than the error's is left out.
  const stack = error.stack ?? "";
  const words = error.message ? `: ${error.message}\n` : "\n";
  const start = stack.indexOf(words);
  const known = start >= 0 && !stack.slice(0, start).includes("\n");
  return {
    name: /^\w{1,60}$/.test(error.name) ? error.name : undefined,
    code: /^[A-Z][A-Z0-9_]{1,40}$/.test(said) ? said : undefined,
    at: (known ? stack.slice(start + words.length) : "")
      .split("\n")
      .flatMap((line) => /^ {4}at (.+)$/.exec(line)?.[1] ?? []),
  };
}

/**
 * Runs one of the app's functions. An error nobody foresaw is logged before it goes on to the page:
 * the answer that carries it is a 200, so neither the access line nor the front door tells of it.
 */
export async function watched<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    // Once, also when one function calls another.
    if (unforeseen(error) && !told.has(error)) {
      markLogged(error);
      log.error("A function of the app failed", { error: withoutWords(error) }, "function");
    }
    throw error;
  }
}
