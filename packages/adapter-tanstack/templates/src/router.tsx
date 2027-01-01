import { type AnyRouter, createRouter, parseSearchWith } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import { Loading } from "./kit/AppShell";
import { ANNOUNCER, announce } from "./kit/announce";
import { focusTarget } from "./kit/focus";
import { listedTree } from "./kit/listed.server";
import { asTyped } from "./kit/params";
import { routeTree } from "./routeTree.gen";

/**
 * A new nonce for every server-rendered page: the Content Security Policy allows its scripts.
 * Base64, as CSP nonces usually are (a hex nonce's digit runs can look like card numbers).
 */
const ssrOptions = createIsomorphicFn().server(() => ({
  nonce: btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))),
}));

/** On the server each route answers only what it is listed with (src/kit/listed.server.ts). */
const listed = createIsomorphicFn()
  .server((tree: typeof routeTree) => listedTree(tree))
  .client((tree: typeof routeTree) => tree);

/**
 * Announces page changes, or focuses the new heading when the old control disappears: the main
 * region where a page has no heading.
 * Moves the keyboard to the part a pressed link names, once its page shows. Only the visitor's own
 * press does: not a first load, Back or a page loading its data again, and not once they have gone
 * on to something else.
 */
function followNavigation(router: AnyRouter) {
  let pathname = router.state.location.pathname;
  let pressed: HTMLAnchorElement | undefined;
  document.addEventListener(
    "click",
    (event) => {
      const link = (event.target as Element).closest<HTMLAnchorElement>("a[href*='#']");
      const elsewhere = event.button || event.metaKey || event.ctrlKey || event.shiftKey;
      pressed = link && !elsewhere && !event.altKey ? link : undefined;
    },
    true,
  );
  router.subscribe("onRendered", ({ toLocation }) => {
    const link = pressed;
    pressed = undefined;
    const held = document.activeElement;
    const changed = pathname !== toLocation.pathname;
    pathname = toLocation.pathname;
    if (link && decodeURIComponent(link.hash) === `#${toLocation.hash}`) {
      if (held !== link && held !== document.body) return;
      const part = document.getElementById(toLocation.hash);
      if (part) {
        // A link pressed again leaves the address as it was, so it is scrolled to here.
        part.scrollIntoView();
        if (focusTarget(part, { preventScroll: true })) return;
      }
    }
    // A filter changes only the search. Leave its control and the reader alone.
    if (!changed) return;
    const heading = document.querySelector("h1");
    const target = heading ?? document.querySelector("main");
    // A framed app the person is not in (Studio's preview) must not take the keyboard.
    if (target && held === document.body && document.hasFocus()) {
      // The last page's words leave with it; what still waits to be told (a "Saved") is told.
      const told = document.getElementById(ANNOUNCER);
      if (told) told.textContent = "";
      target.tabIndex = -1;
      if (!heading) {
        // No ring around the whole region. Another window taking over leaves it focused, and
        // no ring comes with the return.
        target.style.outline = "none";
        target.onblur = () => {
          if (document.activeElement !== target) target.style.outline = "";
        };
        // The region's name does not say which page this is.
        announce(document.title);
      }
      target.focus({ preventScroll: true });
    } else {
      // Say where it led without moving the keyboard: a menu link can keep it.
      announce(heading?.textContent || document.title);
    }
  });
}

export function getRouter() {
  const router = createRouter({
    routeTree: listed(routeTree),
    scrollRestoration: true,
    parseSearch: parseSearchWith(asTyped),
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
    // A page that takes longer than a moment to load shows a placeholder, not the old page.
    defaultPendingComponent: Loading,
    defaultPendingMs: 300,
    defaultPendingMinMs: 300,
    // Page changes cross-fade where the browser has view transitions (the theme's motion).
    defaultViewTransition: true,
    ssr: ssrOptions(),
  });
  // A button or link to a part of a page puts the keyboard there too, so Tab goes on from it.
  if (typeof document !== "undefined") followNavigation(router);
  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
