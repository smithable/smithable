import { type AnyRouter, createRouter } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import { Loading } from "./kit/AppShell";
import { routeTree } from "./routeTree.gen";

/**
 * A new nonce for every server-rendered page: the Content Security Policy allows its scripts.
 * Base64, as CSP nonces usually are (a hex nonce's digit runs can look like card numbers).
 */
const ssrOptions = createIsomorphicFn().server(() => ({
  nonce: btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))),
}));

/**
 * Puts the keyboard on the part of that id, in view. A page in another frame can be drawn again a
 * moment after it shows, replacing the part: it is followed until the visitor moves the keyboard
 * or goes elsewhere.
 */
function follow(id: string, at: string, until: number, held?: HTMLElement) {
  if (location.href !== at) return;
  let part = held;
  // On the part, or on nothing once the part is gone; anywhere else, the visitor has moved on.
  if (part && document.activeElement !== (part.isConnected ? part : document.body)) return;
  if (!part?.isConnected) {
    const next = document.getElementById(id);
    if (next) {
      part = next;
      // A link pressed again leaves the address as it was, so it is scrolled to here.
      part.scrollIntoView();
      if (part.tabIndex < 0) part.tabIndex = -1;
      part.focus({ preventScroll: true });
    } else if (!part) return;
  }
  if (performance.now() < until) requestAnimationFrame(() => follow(id, at, until, part));
}

/**
 * Moves the keyboard to the part a pressed link names, once its page shows. Only the visitor's own
 * press does: not a first load, Back or a page loading its data again, and not once they have gone
 * on to something else.
 */
function followParts(router: AnyRouter) {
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
    if (!link || decodeURIComponent(link.hash) !== `#${toLocation.hash}`) return;
    if (held !== link && held !== document.body) return;
    follow(toLocation.hash, location.href, performance.now() + 2000);
  });
}

export function getRouter() {
  const router = createRouter({
    routeTree,
    scrollRestoration: true,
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
  if (typeof document !== "undefined") followParts(router);
  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
