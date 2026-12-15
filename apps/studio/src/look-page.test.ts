import { describe, expect, it } from "vitest";
import { lookPage, PREVIEW_STARTING, previewAt, previewSettled } from "./look-page";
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
