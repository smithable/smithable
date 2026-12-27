import { type ChildProcess, spawn } from "node:child_process";
import { EventEmitter, once } from "node:events";
import { expect, test, vi } from "vitest";
import { previewProcess } from "./preview-process.js";

test("a stop right after a crash starts nothing", () => {
  vi.useFakeTimers();
  try {
    const children: EventEmitter[] = [];
    const preview = previewProcess(
      () => {
        const child = new EventEmitter();
        children.push(child);
        return child;
      },
      () => {},
    );
    preview.start();
    // A crash brings it up again.
    children[0]?.emit("exit");
    vi.advanceTimersByTime(1000);
    expect(children).toHaveLength(2);
    // A stop while a restart waits: nothing starts until asked.
    children[1]?.emit("exit");
    preview.stop();
    vi.advanceTimersByTime(120_000);
    expect(children).toHaveLength(2);
    preview.start();
    expect(children).toHaveLength(3);
    children[2]?.emit("exit");
    preview.close();
    preview.start();
    vi.advanceTimersByTime(120_000);
    expect(children).toHaveLength(3);
    expect(preview.closed.aborted).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

test("a spawn that fails counts as a stop and starts again", () => {
  vi.useFakeTimers();
  try {
    const children: EventEmitter[] = [];
    const preview = previewProcess(
      () => {
        const child = new EventEmitter();
        children.push(child);
        return child;
      },
      () => {},
    );
    preview.start();
    children[0]?.emit("error", new Error("spawn EAGAIN"));
    vi.advanceTimersByTime(1000);
    expect(children).toHaveLength(2);
    // An "exit" may follow the "error": no second restart.
    children[0]?.emit("exit");
    vi.advanceTimersByTime(120_000);
    expect(children).toHaveLength(2);
    preview.close();
  } finally {
    vi.useRealTimers();
  }
});

test("a server that does not heed a stop is killed: the next start waits for it, and close too", async () => {
  // Only the waits here are fake; the servers are real, each caught in an endless loop.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const children: ChildProcess[] = [];
  const said: string[] = [];
  const ended = (child?: ChildProcess) => child?.exitCode !== null || child.signalCode !== null;
  const stuck = async () => {
    const child = children.at(-1) as ChildProcess;
    await once(child.stdout as NodeJS.ReadableStream, "data");
    return child;
  };
  const preview = previewProcess(
    () => {
      const child = spawn(
        process.execPath,
        [
          "-e",
          'process.on("SIGTERM", () => {}); console.log("up"); setImmediate(() => { for (;;); });',
        ],
        { detached: true, stdio: ["ignore", "pipe", "ignore"] },
      );
      children.push(child);
      return child;
    },
    (text) => said.push(text),
  );
  try {
    preview.start();
    const first = await stuck();
    // Retry, twice: one start, and not beside the old server.
    for (let i = 0; i < 2; i++) {
      preview.stop();
      preview.start();
    }
    vi.advanceTimersByTime(4999);
    expect(children).toHaveLength(1);
    expect(ended(first)).toBe(false);
    const exit = once(first, "exit");
    vi.advanceTimersByTime(1);
    expect(await exit).toEqual([null, "SIGKILL"]);
    expect(children).toHaveLength(2);
    expect(said).toEqual(["The preview did not stop when asked to; ending it.\n"]);

    // A stop after a start that still waits: nothing starts.
    const second = await stuck();
    preview.stop();
    preview.start();
    preview.stop();
    const closed = preview.close();
    expect(ended(second)).toBe(false);
    vi.advanceTimersByTime(5000);
    await closed;
    expect(ended(second)).toBe(true);
    expect(children).toHaveLength(2);
  } finally {
    vi.useRealTimers();
    for (const child of children) child.kill("SIGKILL");
  }
}, 30_000);
