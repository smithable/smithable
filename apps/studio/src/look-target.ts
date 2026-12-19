import { draftAfterApply, draftIsEmpty, type LookDraft } from "./first-look";

// Look's target (T4296, H590): one draft at a time, for the whole app or for the current page.
// What may happen while the draft holds unapplied changes, and which replies still belong to it,
// is decided here, apart from React, so the clean and dirty transitions can be tested.

export type LookTarget = { kind: "app" } | { kind: "page"; id: string; route: string };

export const APP: LookTarget = { kind: "app" };

export const targetKey = (target: LookTarget) =>
  target.kind === "app" ? "app" : `page:${target.route}`;

export const sameTarget = (a: LookTarget, b: LookTarget) => targetKey(a) === targetKey(b);

/** The path of an address without its query and fragment. */
export const routeOf = (path: string) => path.split(/[?#]/)[0] || "/";

export interface LookState {
  target: LookTarget;
  /** The only draft: tried in the preview, kept by Apply, for `target`. */
  draft: LookDraft;
}

export const opening = (target: LookTarget = APP): LookState => ({ target, draft: {} });

export const isDirty = (state: LookState) => !draftIsEmpty(state.draft);

/** The pages that can carry a look of their own: landing pages (spec: a landing page's `theme`). */
export interface Landings {
  pages: readonly { id: string; route: string }[];
}

const landingAt = (landings: Landings, route: string) =>
  landings.pages.find((p) => p.route === route);

export type PageChoice = { ok: true; target: LookTarget } | { ok: false; reason: string };

/** Whether the page the preview is on can be the target, and the reason when it cannot. */
export function currentPage(path: string, { pages }: Landings): PageChoice {
  const route = routeOf(path);
  const page = landingAt({ pages }, route);
  if (page) return { ok: true, target: { kind: "page", id: page.id, route } };
  return {
    ok: false,
    reason:
      "Only a landing page can have a look of its own. Choose Whole app, or open a landing page.",
  };
}

/** What a person or the preview asks of Look while a target is open. */
export type Intent =
  /** The Whole app / Current page choice. */
  | { type: "switch"; to: LookTarget }
  /** A click on a page or section of the list of customized pages. */
  | { type: "visit"; route: string; section?: string }
  /** Customize: the theme lab. */
  | { type: "customize" }
  /** The preview is about to go to this address (a link, the address bar, history). */
  | { type: "navigate"; path: string };

export type Decision =
  | { allow: true; state: LookState; go?: { route: string; section?: string } }
  | { allow: false; reason: string };

const DIRTY = "You have changes that are not applied. Apply or cancel them first.";

/**
 * What an intent does. A dirty draft holds its target: switching target, visiting a page or a
 * section, Customize on a page, and a preview that leaves the page are all refused, each with its
 * reason. A clean draft lets all of them through. Whole app keeps the preview free to browse.
 */
export function decide(state: LookState, intent: Intent, landings: Landings): Decision {
  const dirty = isDirty(state);
  switch (intent.type) {
    case "switch": {
      if (sameTarget(state.target, intent.to)) return { allow: true, state };
      if (dirty) return { allow: false, reason: DIRTY };
      if (intent.to.kind === "page" && !landingAt(landings, intent.to.route))
        return { allow: false, reason: "That page cannot have a look of its own." };
      return { allow: true, state: { target: intent.to, draft: {} } };
    }
    case "visit": {
      if (dirty) return { allow: false, reason: DIRTY };
      const go = { route: intent.route, ...(intent.section ? { section: intent.section } : {}) };
      // Looking at a customized page means looking at that page's own look.
      const landing = landingAt(landings, intent.route);
      const target: LookTarget = landing
        ? { kind: "page", id: landing.id, route: landing.route }
        : state.target;
      return { allow: true, state: { target, draft: {} }, go };
    }
    case "customize":
      // The lab is for the app's theme; a page's unapplied draft stays where it is.
      if (state.target.kind === "page" && dirty) return { allow: false, reason: DIRTY };
      return { allow: true, state };
    case "navigate": {
      if (state.target.kind === "app" || !dirty) return { allow: true, state };
      // Moving within the page (its query or fragment, an anchor) is not leaving it.
      return routeOf(intent.path) === state.target.route
        ? { allow: true, state }
        : { allow: false, reason: "Apply or cancel the changes to this page before you leave it." };
    }
  }
}

/**
 * Whether a reply (a write, an answer, a preview message) still belongs to the open target: one
 * that was asked for another target, or another page, is dropped and applies to nothing.
 */
export const belongs = (state: LookState, asked: LookTarget) => sameTarget(state.target, asked);

/** The draft after an Apply of `applied` for `asked`: a change made meanwhile stays, and nothing else is touched. */
export function afterApply(state: LookState, asked: LookTarget, applied: LookDraft): LookState {
  if (!belongs(state, asked)) return state;
  return { ...state, draft: draftAfterApply(state.draft, applied) };
}

/** A change in the draft, for the open target. */
export function edit(state: LookState, change: LookDraft): LookState {
  return { ...state, draft: { ...state.draft, ...change } };
}

/** Cancel: the draft is dropped; the target stays. */
export const cancelled = (state: LookState): LookState => ({ ...state, draft: {} });

/**
 * The target after the app's pages changed under it (an Undo elsewhere, another writer): a page
 * target whose page can no longer have a look of its own goes back to the whole app, saying so.
 */
export function reconcile(
  state: LookState,
  landings: Landings,
): { state: LookState; note?: string } {
  if (state.target.kind === "app" || landingAt(landings, state.target.route)) return { state };
  return {
    state: { target: APP, draft: {} },
    note: `${state.target.route} is no longer a landing page, so Look is back on the whole app.`,
  };
}
