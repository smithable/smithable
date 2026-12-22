import { createRouter } from "@tanstack/react-router";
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
  router.subscribe("onRendered", ({ toLocation, hrefChanged }) => {
    if (typeof document === "undefined" || !toLocation.hash) return;
    // The same place loaded again (fresh data) leaves the keyboard be; its link pressed again
    // does not.
    const pressed = document.activeElement?.closest("a[href*='#']");
    if (!hrefChanged && !pressed) return;
    const part = document.getElementById(toLocation.hash);
    if (!part) return;
    // The router scrolls to a new address; a link pressed again is scrolled to here.
    if (pressed) part.scrollIntoView();
    if (part.tabIndex < 0) part.tabIndex = -1;
    part.focus({ preventScroll: true });
  });
  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
