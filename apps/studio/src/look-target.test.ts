import { describe, expect, it } from "vitest";
import {
  APP,
  afterApply,
  belongs,
  cancelled,
  currentPage,
  decide,
  edit,
  isDirty,
  type LookState,
  opening,
  reconcile,
  sameTarget,
  settleVisit,
  startVisit,
  visitConfirmed,
  visitFailed,
} from "./look-target";

const landings = {
  pages: [
    { id: "home", route: "/" },
    { id: "offer", route: "/offer" },
  ],
};
const page = (route: string) => {
  const found = landings.pages.find((p) => p.route === route);
  return { kind: "page", id: found?.id ?? "none", route } as const;
};
const dirtyPage: LookState = edit(opening(page("/")), { font: "Lora" });
const dirtyApp: LookState = edit(opening(APP), { preset: "warm" });

describe("Look's target", () => {
  it("offers the current page only on a landing page, with the reason otherwise", () => {
    expect(currentPage("/offer?x=1#a", landings)).toEqual({ ok: true, target: page("/offer") });
    const refused = currentPage("/orders", landings);
    expect(refused.ok).toBe(false);
    expect(refused.ok ? "" : refused.reason).toMatch(/landing page/);
  });

  it("switches target freely when clean, and starts the new target with an empty draft", () => {
    const result = decide(opening(APP), { type: "switch", to: page("/") }, landings);
    expect(result).toEqual({ allow: true, state: opening(page("/")) });
  });

  it("refuses a switch, a visit and a page's Customize while dirty, with a reason", () => {
    for (const intent of [
      { type: "switch", to: APP },
      { type: "visit", route: "/offer" },
      { type: "customize" },
    ] as const) {
      const result = decide(dirtyPage, intent, landings);
      expect(result.allow).toBe(false);
    }
    expect(decide(dirtyApp, { type: "switch", to: page("/") }, landings).allow).toBe(false);
    expect(decide(dirtyApp, { type: "visit", route: "/offer" }, landings).allow).toBe(false);
  });

  it("lets a dirty whole-app draft browse the preview and open Customize", () => {
    expect(decide(dirtyApp, { type: "navigate", path: "/orders" }, landings).allow).toBe(true);
    expect(decide(dirtyApp, { type: "customize" }, landings).allow).toBe(true);
  });

  it("denies the preview leaving a dirty page, but not moving within it", () => {
    expect(decide(dirtyPage, { type: "navigate", path: "/offer" }, landings).allow).toBe(false);
    expect(decide(dirtyPage, { type: "navigate", path: "/?a=1#top" }, landings).allow).toBe(true);
    expect(decide(opening(page("/")), { type: "navigate", path: "/offer" }, landings).allow).toBe(
      true,
    );
  });

  it("a clean visit goes to the page and its section, and takes that page as the target", () => {
    const result = decide(
      opening(APP),
      { type: "visit", route: "/offer", section: "pricing" },
      landings,
    );
    expect(result).toEqual({
      allow: true,
      state: opening(page("/offer")),
      go: { route: "/offer", section: "pricing" },
    });
    // A page that cannot have a look of its own is visited, the target stays.
    const plain = decide(opening(APP), { type: "visit", route: "/orders" }, landings);
    expect(plain).toMatchObject({ allow: true, state: opening(APP), go: { route: "/orders" } });
  });

  it("refuses to switch to a page that cannot have its own look", () => {
    expect(decide(opening(APP), { type: "switch", to: page("/orders") }, landings).allow).toBe(
      false,
    );
  });

  it("drops an answer for another target: a stale Apply changes nothing", () => {
    const state = opening(page("/offer"));
    expect(belongs(state, page("/"))).toBe(false);
    const withDraft = edit(state, { font: "Lora" });
    expect(afterApply(withDraft, page("/"), { font: "Lora" })).toBe(withDraft);
  });

  it("keeps what was changed while an Apply was out, and clears what it applied", () => {
    const now = edit(dirtyPage, { density: "compact" });
    const after = afterApply(now, page("/"), { font: "Lora" });
    expect(after.draft).toEqual({ density: "compact" });
    expect(isDirty(afterApply(dirtyPage, page("/"), { font: "Lora" }))).toBe(false);
  });

  it("Cancel drops the draft and keeps the target; the next open starts clean", () => {
    expect(cancelled(dirtyPage)).toEqual(opening(page("/")));
    expect(opening()).toEqual({ target: APP, draft: {} });
  });

  it("goes back to the whole app when the page is no longer a landing page", () => {
    expect(reconcile(dirtyPage, landings).state).toBe(dirtyPage);
    const gone = reconcile(dirtyPage, { pages: [{ id: "offer", route: "/offer" }] });
    expect(gone.state).toEqual(opening(APP));
    expect(gone.note).toMatch(/no longer a landing page/);
    expect(reconcile(dirtyApp, { pages: [] }).state).toBe(dirtyApp);
  });
});

describe("a visit to a page of the list", () => {
  it("changes nothing until the preview shows that page, and says so only then", () => {
    const visit = startVisit("/offer", "pricing", page("/offer"));
    expect(visitConfirmed(visit, "/")).toBe(false);
    // The sign-in page on the way is not the page.
    expect(visitConfirmed(visit, "/sign-in?redirect=/offer")).toBe(false);
    expect(visitConfirmed(visit, "/offer?x=1#top")).toBe(true);
  });

  it("a visit that timed out is over: a late arrival confirms nothing, and a retry starts again", () => {
    const failed = visitFailed(startVisit("/offer", undefined, page("/offer")));
    expect(failed.failed).toMatch(/sign in/);
    expect(visitConfirmed(failed, "/offer")).toBe(false);
    expect(visitConfirmed(undefined, "/offer")).toBe(false);
    const retry = { ...failed, failed: undefined };
    expect(visitConfirmed(retry, "/offer")).toBe(true);
  });

  it("a visit to a page that cannot have its own look keeps the target", () => {
    const result = decide(opening(page("/")), { type: "visit", route: "/orders" }, landings);
    expect(result).toMatchObject({ allow: true, go: { route: "/orders" } });
    expect(result.allow && result.state.target).toEqual(page("/"));
  });

  it("two page targets are the same only with the same id and route", () => {
    expect(sameTarget(page("/"), page("/"))).toBe(true);
    expect(sameTarget({ kind: "page", id: "other", route: "/" }, page("/"))).toBe(false);
    expect(sameTarget(APP, page("/"))).toBe(false);
  });

  it("a page target whose id now names another route is reconciled away", () => {
    const moved = reconcile(dirtyPage, { pages: [{ id: "home", route: "/start" }] });
    expect(moved.state.target).toEqual(APP);
  });
});

describe("settling a visit when the preview arrives", () => {
  const visit = startVisit("/offer", "pricing", page("/offer"));

  it("changes the target to the page, with its section, when the draft is clean", () => {
    expect(settleVisit(opening(APP), visit, "/offer", landings)).toEqual({
      done: true,
      target: page("/offer"),
      section: "pricing",
    });
  });

  it("waits while the preview is elsewhere, and for a visit that failed or was dropped", () => {
    expect(settleVisit(opening(APP), visit, "/", landings)).toBeUndefined();
    expect(settleVisit(opening(APP), visitFailed(visit), "/offer", landings)).toBeUndefined();
    expect(settleVisit(opening(APP), undefined, "/offer", landings)).toBeUndefined();
  });

  it("timeout, then an edit, then Retry: refused, and a late arrival changes nothing", () => {
    const failed = visitFailed(visit);
    const edited = edit(opening(page("/")), { font: "Lora" });
    // Retry asks again, with the draft as it is: refused.
    const retry = decide(edited, { type: "visit", route: failed.route }, landings);
    expect(retry.allow).toBe(false);
    // The failed visit is over: arriving at the page later settles nothing.
    expect(settleVisit(edited, failed, "/offer", landings)).toBeUndefined();
  });

  it("an edit made while the visit was under way stops it at arrival: the draft stays on its page", () => {
    const edited = edit(opening(page("/")), { density: "compact" });
    const settled = settleVisit(edited, visit, "/offer", landings);
    expect(settled).toMatchObject({ done: false });
    expect(edited.target).toEqual(page("/"));
  });

  it("takes the target from the landing pages as they are at arrival, not as they were at the click", () => {
    const moved = { pages: [{ id: "offer", route: "/offer" }] };
    expect(settleVisit(opening(APP), visit, "/offer", moved)).toMatchObject({
      done: true,
      target: { kind: "page", id: "offer", route: "/offer" },
    });
    // The page stopped being a landing page: the visit still opens it, the target stays.
    expect(settleVisit(opening(APP), visit, "/offer", { pages: [] })).toMatchObject({
      done: true,
      target: APP,
    });
  });
});
