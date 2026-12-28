// Smithable app kit: tells a screen reader of a change. It writes to the one status region that
// every page has from the start (routes/__root.tsx), the focus staying where it is: a reader tells a
// change inside a region that was there before it. An open dialog hides the rest of the page from it, so
// there the region is made in the dialog.

/** The page's region, by its id. */
export const ANNOUNCER = "announcer";

// What waits to be told, in one go.
let waiting: string[] | undefined;

/** Where a reader listens now: in the open dialog that holds the keyboard (else the last one, else the page). */
function heard(): Element | null {
  const dialog =
    document.activeElement?.closest?.("dialog[open]") ??
    [...document.querySelectorAll("dialog[open]")].at(-1);
  if (!dialog) return document.getElementById(ANNOUNCER);
  let region = dialog.querySelector(":scope > [data-part=announce]");
  if (!region) {
    const made = document.createElement("div");
    made.setAttribute("role", "status");
    made.setAttribute("data-part", "announce");
    made.className = "sr-only";
    // Opened again, a dialog must not tell what it told last time.
    dialog.addEventListener("close", () => {
      made.textContent = "";
    });
    dialog.append(made);
    region = made;
  }
  return region;
}

/** Fills the region a moment after it was emptied, in the dialog or on the page a reader is in by then. */
function deliver(emptied: Element, texts: string[]) {
  setTimeout(() => {
    const region = heard();
    if (region && region !== emptied) {
      region.textContent = "";
      return deliver(region, texts);
    }
    waiting = undefined;
    if (region) region.textContent = texts.join(". ");
  }, 100);
}

export function announce(text: string) {
  // Nothing to tell on the server.
  if (typeof document === "undefined" || !document.querySelectorAll) return;
  if (waiting) {
    // Said once, in its latest place: the last words told are the ones that hold.
    const said = waiting.indexOf(text);
    if (said >= 0) waiting.splice(said, 1);
    waiting.push(text);
    return;
  }
  const region = heard();
  if (!region) return;
  // Emptied first, and filled a moment later: the same words twice are told twice.
  region.textContent = "";
  waiting = [text];
  deliver(region, waiting);
}
