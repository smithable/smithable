import { expect, test, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({ useRouterState: () => undefined }));
// The kit's drawn-path.ts, as the generated apps get it (a path the build does not follow).
const path: string = "../templates/src/kit/drawn-path.ts";
type At = { pathname: string };
const { drawnPath } = (await import(path)) as {
  drawnPath(state: {
    matches: (At & { routeId: string })[];
    resolvedLocation?: At;
    location: At;
  }): string;
};

const root = { routeId: "__root__", pathname: "/" };
const at = (pathname: string) => ({ pathname });
const page = (pathname: string) => [root, { routeId: pathname, pathname }];

test("the path is the drawn page's, and changes in the same step as the page", () => {
  const steps = [
    { matches: page("/about"), resolvedLocation: at("/about"), location: at("/about") },
    // The next page is asked for and loads: the one before is still drawn.
    { matches: page("/about"), resolvedLocation: at("/about"), location: at("/") },
    // The router draws the next page before it says so in resolvedLocation (T4813).
    { matches: page("/"), resolvedLocation: at("/about"), location: at("/") },
    { matches: page("/"), resolvedLocation: at("/"), location: at("/") },
  ];
  expect(steps.map(drawnPath)).toEqual(["/about", "/about", "/", "/"]);
});

test("a list's address has no slash at its end, and an address with no page is the location's", () => {
  expect(drawnPath({ matches: page("/orders/"), location: at("/orders") })).toBe("/orders");
  expect(drawnPath({ matches: [root], location: at("/nowhere") })).toBe("/nowhere");
  expect(
    drawnPath({ matches: [root], resolvedLocation: at("/nowhere"), location: at("/about") }),
  ).toBe("/nowhere");
  expect(drawnPath({ matches: [], location: at("/") })).toBe("/");
});
