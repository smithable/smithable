import type { EditableFile, SpecIR } from "@smithable/core";
import { BackgroundPreview } from "./preview-background";

// Messages from the preview editor in the app's page (packages/cli/src/preview-editor.ts).
export type PreviewMessage =
  | { type: "ready"; documentId?: string }
  | { type: "select-mode-applied"; request: number }
  /** The page failed; it loads itself again. */
  | { type: "errored"; tries: number }
  | { type: "background-seen"; place: string; documentId: string }
  /** The owner pressed the app's Sign out in the preview: it is signed in as nobody now. */
  | { type: "signed-out" }
  /** The page has flashed what a change touched; `key` is the one Studio sent with it. */
  | { type: "flashed"; key: string | null }
  /** The page the preview is on now, e.g. "/customers/12". */
  | {
      type: "navigated";
      path: string;
      documentId: string;
      navigationId: number;
      followContext: number;
    }
  | {
      type: "select";
      concept: string;
      /** A value is a record's or a formula's: it opens its field, never as text to change. */
      /** A picture: a section's, clicked on its picture. */
      part: "field" | "column" | "value" | "menu-item" | "picture" | null;
      page: string | null;
      /** Where the preview was: a part that belongs to no page (the app's menu) is placed by it. */
      path?: string;
      columns: string[] | null;
      label?: string;
      /** Why a section's drawing is not drawn with the records on the page, when it is not. */
      undrawn?: string | null;
      anchor?: { left: number; right: number; top: number; bottom: number };
    }
  /** Escape there, or the part gone; only Escape with nothing selected ends Select. */
  | { type: "selection-cleared"; escape?: boolean }
  | { type: "shift"; on: boolean }
  /** The selected part moved on the screen (the page scrolled or changed size). */
  | {
      type: "selection-moved";
      anchor: { left: number; right: number; top: number; bottom: number };
    }
  | { type: "columns"; page: string; columns: string[] }
  /** A text changed in place; `path` is its place in smithable.content.yml, dot-separated. */
  | { type: "text"; path: string; text: string }
  /** The person clicked or typed in the app, at most once a second; not where or what. */
  | { type: "used" }
  /** Ctrl+Z in the preview, outside a text field. */
  | { type: "undo" }
  /** A sideways swipe over the page where nothing scrolls sideways (a phone, A 174): 1 the next window. */
  | { type: "swipe"; direction: 1 | -1 }
  /** The preview stayed on the held page (a link, the app's own navigation or Back); `path` is where it was going. */
  | { type: "navigation-held"; path: string }
  /** The page loaded without its stylesheet (the theme's variables are missing). */
  | { type: "unstyled" }
  /** What a proposed style rule's selector matches on the page shown (T3060); null: unreadable. */
  | {
      type: "style-matched";
      /** The shown rule's hash, echoed: a late answer for another rule is not this one's. */
      hash: string | null;
      count: number | null;
      page: string | null;
      path: string;
    };

export type Selection = Extract<PreviewMessage, { type: "select" }>;

/**
 * Where someone was in each window (docs/design/studio-v3.md), kept for the browser tab's
 * session: a reload comes back to it.
 */
export interface Place {
  /** No code: its sub view, and the part last picked in the preview. */
  nocode: {
    sub?: string;
    selection?: Selection;
    page?: string;
    /** The preview's page when the place was taken: only leaving it is a move to follow. */
    path?: string;
  };
  /** Code: the file open in the editor. */
  code: { file?: EditableFile };
  /** A phone's one window (studio-v3.md §8). */
  window?: string;
}

/** The preview's window and origin, set by the Preview panel: only they are listened to. */
let previewWindow: Window | null = null;
let previewOrigin = "";
export function setPreview(window: Window | null, url: string) {
  previewWindow = window;
  previewOrigin = new URL(url, location.href).origin;
}
export const previewTarget = () => previewOrigin || "*";

export const backgroundPreview = new BackgroundPreview((place, background) => {
  if (previewOrigin)
    previewWindow?.postMessage(
      { type: "smithable:section-background", place, ...background },
      previewOrigin,
    );
});

/**
 * A theme tried on in the preview (the first-look picker, T1164, and Look's cards): its CSS replaces the app's own
 * in the page and is sent again to each page that loads, until it is let go. Nothing is written.
 */
let triedTheme: string | undefined;
export function tryThemeInPreview(css: string) {
  triedTheme = css;
  previewWindow?.postMessage({ type: "smithable:theme-css", css }, previewTarget());
}
/**
 * Cancel takes the tried theme off this page. Keep only lets it go: the change makes a new
 * page with the real theme, and this one keeps the same look on screen until it is there.
 */
export function letGoTriedTheme(takeOff: boolean) {
  triedTheme = undefined;
  if (takeOff)
    previewWindow?.postMessage({ type: "smithable:theme-css", css: "" }, previewTarget());
}

/**
 * A style rule Smith proposes (T3060), shown in the preview in its own sheet and sent again to
 * each page that loads, until Apply or Discard lets it go. Nothing is written.
 */
let shownStyle: { css: string; selector: string; hash: string } | undefined;
export function showStyleInPreview(
  style: { css: string; selector: string; hash: string } | undefined,
) {
  shownStyle = style;
  previewWindow?.postMessage(
    {
      type: "smithable:style-css",
      css: style?.css ?? "",
      selector: style?.selector,
      hash: style?.hash,
    },
    previewTarget(),
  );
}

const SHOWN = "smithable:show-ai-badges";
/**
 * Whether this person shows the AI badges in Studio's preview (picture-kinds.md §3). The preview
 * server's own rule hides them before the first paint; shown, the page has the published rule.
 */
export function badgesShownHere() {
  try {
    return localStorage.getItem(SHOWN) === "1";
  } catch {
    return false;
  }
}
export function showBadgesInPreview(on: boolean) {
  try {
    localStorage.setItem(SHOWN, on ? "1" : "0");
  } catch {}
  previewWindow?.postMessage({ type: "smithable:show-badges", on }, previewTarget());
}
if (typeof window !== "undefined")
  window.addEventListener("message", (e) => {
    if (!isPreviewMessage(e)) return;
    if (e.data.type === "background-seen" && typeof e.data.place === "string")
      backgroundPreview.seen(e.data.place, e.data.documentId);
    if (e.data.type === "navigated" && shownStyle)
      previewWindow?.postMessage({ type: "smithable:style-css", ...shownStyle }, previewTarget());
    if (e.data.type !== "ready") return;
    // A reloaded frame has lost the hold: put it back before anything else.
    if (heldPage !== null)
      previewWindow?.postMessage({ type: "smithable:hold-page", route: heldPage }, previewTarget());
    if (triedTheme !== undefined)
      previewWindow?.postMessage({ type: "smithable:theme-css", css: triedTheme }, previewTarget());
    if (shownStyle)
      previewWindow?.postMessage({ type: "smithable:style-css", ...shownStyle }, previewTarget());
    if (typeof e.data.documentId === "string") backgroundPreview.loaded(e.data.documentId);
    if (badgesShownHere())
      previewWindow?.postMessage({ type: "smithable:show-badges", on: true }, previewTarget());
  });

/** A section picked before the page loaded again is marked again in the new page. */
export function reselectInPreview(concept: string) {
  previewWindow?.postMessage({ type: "smithable:reselect", concept }, previewTarget());
}

/** Keep the preview on this page (a path) until it is let go (null): it refuses to leave and says so. */
let heldPage: string | null = null;
export function holdPreviewPage(route: string | null) {
  heldPage = route;
  previewWindow?.postMessage({ type: "smithable:hold-page", route }, previewTarget());
}
/** The page the preview is held on, if any: Studio's own address bar keeps to it too. */
export const heldPreviewPage = () => heldPage;

/** Bring a section of the page into view, without selecting it (the page waits a little for it). */
export function scrollPreviewToSection(section: string, route: string) {
  previewWindow?.postMessage(
    { type: "smithable:scroll-to-section", section, route },
    previewTarget(),
  );
}

export function clearPreviewSelection() {
  previewWindow?.postMessage({ type: "smithable:clear-selection" }, previewTarget());
}

/** Keep the selected part above a Studio sheet, within the existing preview. */
export function revealPreviewSelection(bottom: number) {
  if (previewOrigin && bottom > 0 && Number.isFinite(bottom))
    previewWindow?.postMessage({ type: "smithable:reveal-selection", bottom }, previewOrigin);
}

let followContext = 0;
export const previewFollowContext = () => followContext;
/** An explicit editor destination wins over already queued messages from the preview. */
export function advancePreviewContext() {
  followContext++;
  previewWindow?.postMessage(
    { type: "smithable:follow-context", context: followContext },
    previewTarget(),
  );
  return followContext;
}

/**
 * The operation a change made in the preview runs: columns moved, or a text changed in place.
 * Studio runs it whichever windows are open (a text changed with No code closed was lost).
 */
export function previewEdit(
  message: PreviewMessage,
): { op: "setColumns" | "setText"; args: Record<string, unknown> } | undefined {
  if (message.type === "columns")
    return { op: "setColumns", args: { page: message.page, columns: message.columns } };
  if (message.type === "text")
    return { op: "setText", args: { path: message.path.split("."), text: message.text } };
  return undefined;
}

/** A message from the preview's own frame and origin, not from any other window. */
export function isPreviewMessage(e: MessageEvent): e is MessageEvent<PreviewMessage> {
  return (
    e.source !== null &&
    e.source === previewWindow &&
    e.origin === previewOrigin &&
    typeof e.data === "object" &&
    e.data !== null &&
    (e.data as { source?: string }).source === "smithable-preview" &&
    // Every navigation consumer, including the address field, needs a string path.
    (e.data.type !== "navigated" || typeof e.data.path === "string")
  );
}

/**
 * What a change touched, as the preview marks it: a field ("field:Customer.phone"), a model's
 * table or form ("model:Customer") or a text ("text:pages.home.hero.title"). The preview flashes
 * them once it has reloaded with the change.
 */
export function touched(
  operation: { op: string; args: Record<string, unknown> } | undefined,
): string[] {
  if (!operation) return [];
  const { op, args } = operation;
  const model = typeof args.model === "string" ? args.model : undefined;
  if (op === "setText" && Array.isArray(args.path)) return [`text:${args.path.join(".")}`];
  if (model && typeof args.field === "string" && /Field|Label|Help/.test(op))
    return [`field:${model}.${args.field}`];
  if (model && op === "renameField" && typeof args.to === "string")
    return [`field:${model}.${args.to}`];
  if (model && /^(addModel|setCapacity|setModelLabel|setOwner)/.test(op)) return [`model:${model}`];
  // A grant names the kinds of record (or pages) it is about.
  if (op === "grant" && Array.isArray(args.names) && typeof args.what === "string")
    return (args.names as string[])
      .filter((n) => n !== "all" && n !== "none")
      .map((n) => (args.what === "pages" ? `page:${n}` : `model:${n}`));
  return [];
}

/**
 * A generated module without components, read by the pages for its words (`pages.ts`, a model's
 * module, `app.ts`): the preview's dev server passes its hot update, and the components that
 * read it show the new text in place (words-once.md §3), so a change that rewrote only such
 * modules needs no reload. The same test as the preview plugin's.
 */
const WORDS_MODULE = /^src\/generated\/[a-z0-9-]+\.ts$/;

/**
 * Whether a change touches the page the preview is on (`path`), so it is loaded again: false
 * only when sure it does not: a change that rewrote only words modules (`rewritten`, the
 * generated files it changed), whichever page is shown; a change to a field, a record's text or
 * a page's text of another kind of record or page than the ones it shows (with those its links
 * name). Everything else (the menu, the look, access, an undo, a change made by hand) loads it
 * again.
 */
export function touchesPage(
  operation: { op: string; args: Record<string, unknown> } | undefined,
  path: string,
  ir: SpecIR | undefined,
  rewritten?: string[],
): boolean {
  if (rewritten?.length && rewritten.every((file) => WORDS_MODULE.test(file))) return false;
  if (!operation || !ir) return true;
  const { op, args } = operation;
  const bare = path.split(/[?#]/)[0] || "/";
  const page = ir.pages
    .filter((p) => p.route === bare || (p.route !== "/" && bare.startsWith(`${p.route}/`)))
    .sort((a, b) => b.route.length - a.route.length)[0];
  if (!page) return true;
  const pattern = page.pattern;
  const own =
    "model" in pattern
      ? [pattern.model]
      : (pattern.kind === "data" || pattern.kind === "review") && !pattern.all
        ? pattern.models
        : undefined;
  // A landing page, a dashboard, all the data: whatever changes may be on it.
  if (!own) return true;
  const shown = new Set(own);
  for (const name of own)
    for (const f of ir.models.find((m) => m.name === name)?.fields ?? [])
      if (f.type.kind === "relation") shown.add(f.type.model);
  const model = typeof args.model === "string" ? args.model : undefined;
  if (op === "addModel") return false;
  if (model && /^(add|change|remove|rename)Field$|^setFieldRules$/.test(op))
    return shown.has(model);
  if (op === "setText" && Array.isArray(args.path)) {
    const [area, name] = args.path as string[];
    if (area === "models" && name) return shown.has(name);
    // A page's title is in every page's menu; its other texts are on the page alone.
    if (area === "pages" && name) return name === page.id || args.path[2] === "title";
  }
  return true;
}
