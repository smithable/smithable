// Smithable app kit: tells a screen reader of a change. It writes to the one status region that
// every page has from the start (routes/__root.tsx), the focus staying where it is: a reader tells a
// change inside a region that was there before it. An open dialog hides the rest of the page from it, so
// there the region is made in the dialog.

/** The page's region, by its id. */
export const ANNOUNCER = "announcer";

// What waits for each region, told in one go.
const waiting = new WeakMap<Element, string[]>();

export function announce(text: string) {
  // Nothing to tell on the server.
  if (typeof document === "undefined" || !document.querySelectorAll) return;
  const dialog = [...document.querySelectorAll("dialog[open]")].at(-1);
  let region = dialog ? dialog.querySelector(":scope > [data-part=announce]") : null;
  if (dialog && !region) {
    region = document.createElement("div");
    region.setAttribute("role", "status");
    region.setAttribute("data-part", "announce");
    region.className = "sr-only";
    dialog.append(region);
  }
  region ??= document.getElementById(ANNOUNCER);
  if (!region) return;
  const held = waiting.get(region);
  if (held) {
    if (!held.includes(text)) held.push(text);
    return;
  }
  // Emptied first, and filled a moment later: the same words twice are told twice.
  region.textContent = "";
  const at = region;
  const texts = [text];
  waiting.set(at, texts);
  setTimeout(() => {
    waiting.delete(at);
    // A dialog closed meanwhile takes its region with it: told again where the page now is.
    if (at.isConnected === false || at.closest?.("dialog:not([open])"))
      return texts.forEach(announce);
    at.textContent = texts.join(". ");
  }, 100);
}
