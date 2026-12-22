import { draftAfterApply, draftIsEmpty, type LookDraft } from "./first-look";

// Look's target (T4296, H590): one draft at a time, for the whole app or for the current page.
// What may happen while the draft holds unapplied changes, and which replies still belong to it,
// is decided here, apart from React, so the clean and dirty transitions can be tested.

export type LookTarget = { kind: "app" } | { kind: "page"; id: string; route: string };

export const APP: LookTarget = { kind: "app" };

export const targetKey = (target: LookTarget) =>
  target.kind === "app" ? "app" : `page:${target.id}:${target.route}`;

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

/** Whether a page target still names a landing page: the same id at the same route. */
const landsOn = (landings: Landings, target: Extract<LookTarget, { kind: "page" }>) =>
  landings.pages.some((p) => p.id === target.id && p.route === target.route);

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
      if (intent.to.kind === "page" && !landsOn(landings, intent.to))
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

/** A visit to a page of the list: the target changes only once the preview is there. */
export interface Visit {
  route: string;
  section?: string;
  /** The target the visit makes, once confirmed. */
  to: LookTarget;
  /** Why it did not open (it stays on the target it had). */
  failed?: string;
}

/** The longest a visit waits for the preview to show the page, a sign-in on the way included. */
export const VISIT_MS = 12_000;

export const startVisit = (route: string, section: string | undefined, to: LookTarget): Visit => ({
  route,
  ...(section ? { section } : {}),
  to,
});

/** Whether the preview's page is the one a visit under way is for. A failed visit is over: a late arrival confirms nothing. */
export const visitConfirmed = (visit: Visit | undefined, path: string): visit is Visit =>
  visit !== undefined && visit.failed === undefined && routeOf(path) === visit.route;

/** What the preview's arrival at a visit's page comes to. */
export type Settled =
  | { done: true; target: LookTarget; section?: string }
  | { done: false; reason: string };

/**
 * The preview has reached the page of a visit under way: it is judged again, against the draft and
 * the landing pages as they are now (an edit made meanwhile, a page that went), before the target
 * changes. Nothing is settled while the preview is elsewhere, or for a visit that failed or was
 * dropped.
 */
export function settleVisit(
  state: LookState,
  visit: Visit | undefined,
  path: string,
  landings: Landings,
): Settled | undefined {
  if (!visitConfirmed(visit, path)) return undefined;
  const again = decide(
    state,
    { type: "visit", route: visit.route, ...(visit.section ? { section: visit.section } : {}) },
    landings,
  );
  if (!again.allow) return { done: false, reason: again.reason };
  return {
    done: true,
    target: again.state.target,
    ...(visit.section ? { section: visit.section } : {}),
  };
}

/** A visit that did not open: the page may need a sign-in the preview does not have. */
export const visitFailed = (visit: Visit): Visit => ({
  ...visit,
  failed: `The preview did not open ${visit.route}. It may need you to sign in there. Look still edits what it did; sign in in the preview and press Retry.`,
});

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
  if (state.target.kind === "app" || landsOn(landings, state.target)) return { state };
  return {
    state: { target: APP, draft: {} },
    note: `${state.target.route} is no longer a landing page, so Look is back on the whole app.`,
  };
}
