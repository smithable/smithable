import type { ChildProcess } from "node:child_process";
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
        return child as ChildProcess;
      },
      () => {},
    );
    preview.start();
    // A crash brings it up again.
    children[0]?.emit("exit");
    vi.advanceTimersByTime(1000);
    expect(children).toHaveLength(2);
    // Stopped and started by hand while a restart waits: one start, not two.
    children[1]?.emit("exit");
    preview.stop();
    preview.start();
    vi.advanceTimersByTime(120_000);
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
