import { constants } from "node:os";

export const SHUTDOWN_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
type ShutdownSignal = (typeof SHUTDOWN_SIGNALS)[number];
const STOP_GRACE = 5_000;

interface OwnedProcess {
  readonly pid?: number | undefined;
  kill(signal: NodeJS.Signals): boolean;
  once(event: "exit" | "close" | "error", listener: () => void): unknown;
}

const active = new Set<{
  stop: (signal: ShutdownSignal) => Promise<void>;
  kill: () => void;
}>();
let exitSignal: ShutdownSignal | undefined;

function forward(signal: ShutdownSignal): void {
  // A host such as Studio or the theme lab can have its own cleanup to finish.
  if (process.listenerCount(signal) === 1) exitSignal ??= signal;
  for (const child of active) void child.stop(signal);
}

function killRemaining(): void {
  for (const child of active) child.kill();
}

/** Keep responsibility for a child and the processes it starts until it finishes. */
export function ownedChild<C extends OwnedProcess>(start: (detached: boolean) => C) {
  const detached = process.platform !== "win32";
  const child = start(detached);
  const gone = Promise.withResolvers<void>();
  let hard: ReturnType<typeof setTimeout> | undefined;
  let finished = false;

  function send(signal: ShutdownSignal | "SIGKILL"): void {
    if (!child.pid) return;
    try {
      if (detached) process.kill(-child.pid, signal);
      else child.kill(signal === "SIGHUP" ? "SIGTERM" : signal);
    } catch {
      // It can exit between getting the pid and sending the signal.
    }
  }

  function stop(signal: ShutdownSignal = "SIGTERM"): Promise<void> {
    if (!finished && child.pid && hard === undefined) {
      send(signal);
      hard = setTimeout(() => send("SIGKILL"), STOP_GRACE);
      hard.unref();
    }
    return gone.promise;
  }

  const owned = { stop, kill: () => send("SIGKILL") };
  function finish(): void {
    if (finished) return;
    finished = true;
    clearTimeout(hard);
    // On POSIX, the group can outlive its leader and still hold pipes or the listening port.
    if (detached) owned.kill();
    active.delete(owned);
    gone.resolve();
    if (active.size) return;
    for (const signal of SHUTDOWN_SIGNALS) process.off(signal, forward);
    process.off("exit", killRemaining);
    if (exitSignal)
      setImmediate(() => {
        if (exitSignal && !active.size) process.exit(128 + constants.signals[exitSignal]);
      });
  }

  child.once("exit", finish);
  child.once("close", finish);
  child.once("error", () => {
    if (!child.pid) finish();
  });
  if (child.pid) {
    if (!active.size) {
      // Check for a host listener before Node removes any one-time listeners for this signal.
      for (const signal of SHUTDOWN_SIGNALS) process.prependListener(signal, forward);
      process.once("exit", killRemaining);
    }
    active.add(owned);
    if (exitSignal) void stop(exitSignal);
  }

  return { child, stop };
}
