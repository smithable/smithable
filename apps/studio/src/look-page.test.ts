import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  lookPage,
  PREVIEW_STARTING,
  previewAt,
  previewSettled,
  SIGN_IN_MS,
  START_MS,
  waitForPreview,
} from "./look-page";
import type { PreviewMessage } from "./preview";

const navigated = (path: string): PreviewMessage => ({
  type: "navigated",
  path,
  documentId: "document",
  navigationId: 1,
  followContext: 0,
});
const settled = (...messages: PreviewMessage[]) =>
  previewSettled(messages.reduce(previewAt, PREVIEW_STARTING));

describe("the page Look opens", () => {
  it("is the one the preview is on", () => {
    for (const path of ["/", "/cases", "/cases/12?tab=mail"]) expect(lookPage(path)).toBe(path);
  });
  it("is the one sign-in goes on to, never sign-in itself", () => {
    expect(lookPage("/sign-in?redirect=%2Fcases%3Fpage%3D2")).toBe("/cases?page=2");
    expect(lookPage("/sign-in?as=u1&redirect=/")).toBe("/");
    expect(lookPage("/sign-up")).toBe("/");
    expect(lookPage("/sign-in?redirect=%2Fsign-in")).toBe("/");
  });
  it("is a page of the app only", () => {
    for (const next of ["//other.test", "/\\other.test", "https://other.test/", "cases"])
      expect(lookPage(`/sign-in?redirect=${encodeURIComponent(next)}`)).toBe("/");
  });
});

describe("Look waits for the preview", () => {
  it("with a private home, until it has signed in", () => {
    const start = [navigated("/sign-in?redirect=%2Fcases"), { type: "ready" } as const];
    expect(settled()).toBe(false);
    expect(settled(...start)).toBe(false);
    expect(settled(...start, navigated("/cases"))).toBe(true);
  });
  it("with a public home, until its page is up", () => {
    expect(settled(navigated("/"))).toBe(false);
    expect(settled(navigated("/"), { type: "ready" })).toBe(true);
    expect(settled({ type: "ready" }, navigated("/"))).toBe(true);
  });
  it("not where the owner signed out and the sign-in page stays", () => {
    const out = [{ type: "ready" }, { type: "signed-out" }, navigated("/sign-in")] as const;
    expect(settled(...out)).toBe(true);
    // Signed in again, a later sign-in page is one on the way.
    expect(settled(...out, navigated("/cases"), navigated("/sign-in?redirect=/"))).toBe(false);
  });
});

describe("how long Look waits", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const started = () => {
    const open = vi.fn();
    const wait = waitForPreview(open);
    let at = PREVIEW_STARTING;
    wait.heard(at);
    const say = (...messages: PreviewMessage[]) => {
      for (const message of messages) {
        at = previewAt(at, message);
        wait.heard(at);
      }
    };
    return { open, say, stop: wait.stop };
  };
  const ready: PreviewMessage = { type: "ready" };
  const signIn = navigated("/sign-in?redirect=%2Fcases");

  it("opens at once when the preview is settled, and only once", () => {
    const { open, say } = started();
    say(navigated("/"), ready);
    expect(open).toHaveBeenCalledTimes(1);
    say(navigated("/about"));
    vi.advanceTimersByTime(START_MS * 2);
    expect(open).toHaveBeenCalledTimes(1);
  });
  it("is still waiting for a slow start long after a minute, with a public and a private home", () => {
    const shop = started();
    const desk = started();
    vi.advanceTimersByTime(100_000);
    expect(shop.open).not.toHaveBeenCalled();
    shop.say(navigated("/"), ready);
    expect(shop.open).toHaveBeenCalledTimes(1);
    desk.say(signIn, ready);
    vi.advanceTimersByTime(SIGN_IN_MS - 1);
    expect(desk.open).not.toHaveBeenCalled();
    desk.say(navigated("/cases"));
    expect(desk.open).toHaveBeenCalledTimes(1);
  });
  it("waits a shorter time at a sign-in page that stays, not started again by more of it", () => {
    const { open, say } = started();
    say(signIn, ready);
    vi.advanceTimersByTime(SIGN_IN_MS - 1);
    say(navigated("/sign-in"), ready, signIn);
    expect(open).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(open).toHaveBeenCalledTimes(1);
  });
  it("never waits longer than its whole time, whatever the preview says", () => {
    const { open, say } = started();
    vi.advanceTimersByTime(START_MS - 10);
    say(signIn, ready);
    vi.advanceTimersByTime(9);
    expect(open).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(open).toHaveBeenCalledTimes(1);
  });
  it("opens nothing once the editor is closed", () => {
    const { open, say, stop } = started();
    say(signIn, ready);
    stop();
    say(navigated("/cases"));
    vi.advanceTimersByTime(START_MS);
    expect(open).not.toHaveBeenCalled();
  });
});
