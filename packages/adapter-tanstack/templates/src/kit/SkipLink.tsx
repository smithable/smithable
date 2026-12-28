// Smithable app kit: the link past the menu. The first of a page, seen when the keyboard reaches
// it.
import { w } from "./words";

/** The id of the page's `main`, which takes the keyboard when the link is followed. */
export const MAIN = "main-content";

export function SkipLink() {
  return (
    <a
      href={`#${MAIN}`}
      data-part="skip"
      className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-card focus:px-4 focus:py-3 focus:text-card-foreground focus:shadow-md focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
    >
      {w.skipToContent}
    </a>
  );
}
