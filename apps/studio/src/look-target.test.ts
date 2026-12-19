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
