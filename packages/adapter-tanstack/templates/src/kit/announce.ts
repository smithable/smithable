// Smithable app kit: tells a screen reader of a change. It writes to the one status region that
// every page has from the start (routes/__root.tsx), the focus staying where it is: a reader tells a
// change inside a region that was there before it. An open dialog hides the rest of the page from it, so
// there the region is made in the dialog.

/** The page's region, by its id. */
export const ANNOUNCER = "announcer";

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
  // Emptied first, and filled a moment later: the same words twice are told twice.
  region.textContent = "";
  const at = region;
  setTimeout(() => {
    at.textContent = text;
  }, 100);
}
