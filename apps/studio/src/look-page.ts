import type { PreviewMessage } from "./preview";

// Which page Look opens, and when: the preview signs itself in as it starts, by way of its
// sign-in page, and a Look opened before that is over would show that page, or none.

const signsIn = (pathname: string) => pathname === "/sign-in" || pathname === "/sign-up";

/** The page the preview is going to: from its sign-in page, the one that sign-in goes on to. */
export function lookPage(path: string): string {
  const at = new URL(path, "http://preview");
  if (!signsIn(at.pathname)) return path;
  const next = at.searchParams.get("redirect") ?? "/";
  // A page of the app only, as the app's own sign-in takes it; and never sign-in again.
  if (!/^\/(?![/\\])/.test(next) || signsIn(new URL(next, at).pathname)) return "/";
  return next;
}

export interface PreviewAt {
  ready: boolean;
  path?: string;
  /** Signed out there by the owner: it stays on the sign-in page, so nothing is to be waited for. */
  signedOut: boolean;
}
export const PREVIEW_STARTING: PreviewAt = { ready: false, signedOut: false };

/** What the preview's messages say of where it is. */
export function previewAt(was: PreviewAt, message: PreviewMessage): PreviewAt {
  if (message.type === "ready") return was.ready ? was : { ...was, ready: true };
  if (message.type === "signed-out") return was.signedOut ? was : { ...was, signedOut: true };
  if (message.type !== "navigated") return was;
  const signedOut = was.signedOut && signsIn(new URL(message.path, "http://preview").pathname);
  return message.path === was.path && signedOut === was.signedOut
    ? was
    : { ...was, path: message.path, signedOut };
}

/** Whether the preview shows a page of the app, or a sign-in page it will not leave by itself. */
export const previewSettled = ({ ready, path, signedOut }: PreviewAt) =>
  ready && path !== undefined && (signedOut || !signsIn(new URL(path, "http://preview").pathname));
