import { EventEmitter } from "node:events";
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
    // An "exit" may follow the "error": still one restart.
    children[0]?.emit("exit");
    vi.advanceTimersByTime(1000);
    expect(children).toHaveLength(2);
    vi.advanceTimersByTime(120_000);
    expect(children).toHaveLength(2);
    preview.close();
  } finally {
    vi.useRealTimers();
  }
});
