import { useRouterState } from "@tanstack/react-router";

type Drawn = {
  matches: { routeId: string; pathname: string }[];
  resolvedLocation?: { pathname: string };
  location: { pathname: string };
};

/**
 * The address of the page that is drawn. While the next page loads it is still the one before, and
 * it changes in the same step as the page: the router's resolvedLocation comes one step later, so a
 * frame chosen by it is drawn around the next page first, and the page is then made a second time.
 * An address with no page has only the root to draw; there the location says it.
 */
export function drawnPath({ matches, resolvedLocation, location }: Drawn): string {
  const page = matches.at(-1);
  if (!page || page.routeId === "__root__") return (resolvedLocation ?? location).pathname;
  return page.pathname.replace(/(.)\/$/, "$1");
}

export const useDrawnPath = () => useRouterState({ select: drawnPath });
