import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readingTime, SHOW_MS, stayAt, VOICE_MS } from "./walk-time";

const line = "This is the bookings page, for admins.";

describe("a stop of Smith's walk", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  // The preview shows the stop's page at once, unless a test says otherwise.
  const at = () => {
    const next = vi.fn();
    const here = stayAt(line, next);
    here.shown();
    return { next, ...here };
  };

  it("goes on when its line has been read, with no voice or one that was quicker", () => {
    const silent = at();
    const quick = at();
    quick.voice(true);
    vi.advanceTimersByTime(1000);
    quick.voice(false);
    vi.advanceTimersByTime(readingTime(line) - 1001);
    expect(silent.next).not.toHaveBeenCalled();
    expect(quick.next).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(silent.next).toHaveBeenCalledTimes(1);
    expect(quick.next).toHaveBeenCalledTimes(1);
  });
  it("waits for a slower voice to finish, and goes on once", () => {
    const { next, voice } = at();
    voice(true);
    vi.advanceTimersByTime(readingTime(line) + 4000);
    expect(next).not.toHaveBeenCalled();
    voice(false);
    expect(next).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(VOICE_MS * 2);
    expect(next).toHaveBeenCalledTimes(1);
  });
  it("is not held for ever by a voice that never says it is done", () => {
    const { next, voice } = at();
    voice(true);
    vi.advanceTimersByTime(readingTime(line) + VOICE_MS);
    expect(next).toHaveBeenCalledTimes(1);
    // Its late end is not a second step: that would skip a stop.
    voice(false);
    voice(true);
    voice(false);
    vi.advanceTimersByTime(VOICE_MS * 2);
    expect(next).toHaveBeenCalledTimes(1);
  });
  it("goes nowhere once it is left, before its line was read or while the voice went on", () => {
    for (const passed of [0, readingTime(line) + 1000]) {
      const { next, voice, stop } = at();
      voice(true);
      vi.advanceTimersByTime(passed);
      stop();
      voice(false);
      vi.advanceTimersByTime(VOICE_MS * 2);
      expect(next).not.toHaveBeenCalled();
    }
  });
  it("told late of a voice, or twice, still waits for its end", () => {
    const { next, voice } = at();
    vi.advanceTimersByTime(readingTime(line) - 1);
    voice(true);
    voice(true);
    vi.advanceTimersByTime(5000);
    expect(next).not.toHaveBeenCalled();
    voice(false);
    expect(next).toHaveBeenCalledTimes(1);
  });
  it("starts its line's time once the preview shows its page, and only once (T4520)", () => {
    const next = vi.fn();
    const here = stayAt(line, next);
    vi.advanceTimersByTime(SHOW_MS - 1000);
    expect(next).not.toHaveBeenCalled();
    here.shown();
    vi.advanceTimersByTime(readingTime(line) - 1);
    here.shown();
    expect(next).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(next).toHaveBeenCalledTimes(1);
  });
  it("is not held for ever by a page that never shows", () => {
    const next = vi.fn();
    const here = stayAt(line, next);
    vi.advanceTimersByTime(SHOW_MS + readingTime(line) - 1);
    expect(next).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(next).toHaveBeenCalledTimes(1);
    // Shown late, it is no second step.
    here.shown();
    vi.advanceTimersByTime(SHOW_MS + readingTime(line));
    expect(next).toHaveBeenCalledTimes(1);
  });
  it("left before its page showed, goes nowhere", () => {
    const next = vi.fn();
    const here = stayAt(line, next);
    here.stop();
    here.shown();
    vi.advanceTimersByTime(SHOW_MS + readingTime(line) + VOICE_MS);
    expect(next).not.toHaveBeenCalled();
  });
});
