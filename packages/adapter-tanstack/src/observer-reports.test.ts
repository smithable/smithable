import { afterEach, beforeEach, expect, test, vi } from "vitest";

// An IntersectionObserver may give several reports in one call, oldest first: the header over a
// hero, the compact header and a film follow the last one (T7071). While a full-page picture is
// taken the window has no height for a moment, and one call can hold "gone" and then "back".
// The kit's components are drawn with stand-ins for React, whose state is kept between drawings.
const hooks = vi.hoisted(() => ({
  state: [] as unknown[],
  at: 0,
  effects: [] as (() => unknown)[],
  video: null as unknown,
}));
vi.mock("react", () => ({
  useState: (initial: unknown) => {
    const at = hooks.at++;
    if (at >= hooks.state.length) hooks.state.push(initial);
    const set = (next: unknown) => {
      hooks.state[at] = typeof next === "function" ? next(hooks.state[at]) : next;
    };
    return [hooks.state[at], set];
  },
  useRef: () => ({ current: hooks.video }),
  useId: () => "id",
  useEffect: (effect: () => unknown) => void hooks.effects.push(effect),
}));
const element = vi.hoisted(() => (type: unknown, props: Record<string, unknown>) => ({
  type,
  props,
}));
vi.mock("react/jsx-runtime", () => ({ jsx: element, jsxs: element, Fragment: "fragment" }));
vi.mock("react/jsx-dev-runtime", () => ({ jsxDEV: element, Fragment: "fragment" }));
vi.mock("@tanstack/react-router", () => ({ Link: "a", useRouter: () => ({ invalidate() {} }) }));
vi.mock("lucide-react", () =>
  Object.fromEntries(
    "ArrowLeft Check ChevronDown Clock Mail MapPin Menu Pause Phone Play X"
      .split(" ")
      .map((n) => [n, "svg"]),
  ),
);
vi.mock("#/components/ui/badge", () => ({ Badge: "span" }));
vi.mock("#/components/ui/button", () => ({ buttonVariants: () => "" }));
vi.mock("#/components/ui/card", () => ({ Card: "section" }));
vi.mock("#/lib/utils", () => ({ cn: () => "" }));
vi.mock("../templates/src/kit/AppearancePicker.tsx", () => ({ AppearancePicker: "button" }));
vi.mock("../templates/src/kit/drawn-path.ts", () => ({ useDrawnPath: () => "/" }));
vi.mock("../templates/src/kit/ModelTable.tsx", () => ({
  ModelTable: "table",
  PicturePlaceholder: "span",
}));

type Element = { type: unknown; props: Record<string, unknown> };
type Component = (props: Record<string, unknown>) => Element;
type Report = (entries: { isIntersecting: boolean }[]) => void;

let reports: Report[] = [];
class Observer {
  constructor(report: Report) {
    reports.push(report);
  }
  observe() {}
  disconnect() {}
}

beforeEach(() => {
  hooks.state = [];
  hooks.video = null;
  reports = [];
  vi.stubGlobal("IntersectionObserver", Observer);
});
afterEach(() => vi.unstubAllGlobals());

/** A drawing, and then what it does once it is on the page. */
function draw(component: Component, props: Record<string, unknown>) {
  hooks.at = 0;
  hooks.effects = [];
  const drawn = component(props);
  const effects = hooks.effects;
  return { drawn, run: () => effects.forEach((effect) => void effect()) };
}

/** One call with two reports, the older first. */
function report(older: boolean, newer: boolean) {
  expect(reports).toHaveLength(1);
  reports[0]?.([{ isIntersecting: older }, { isIntersecting: newer }]);
}

const find = (node: unknown, part: string): Element | undefined => {
  if (Array.isArray(node)) return node.map((n) => find(n, part)).find(Boolean);
  if (!node || typeof node !== "object") return;
  const e = node as Element;
  return e.props["data-part"] === part ? e : find(e.props.children, part);
};

// Kit files, as the generated apps get them (paths the build does not follow).
const landingPath: string = "../templates/src/kit/Landing.tsx";
const filmPath: string = "../templates/src/kit/Film.tsx";

/** The header of the site's frame after one call with two reports of what it watches. */
async function header(look: Record<string, unknown>, older: boolean, newer: boolean) {
  const { LandingLayout } = (await import(landingPath)) as { LandingLayout: Component };
  vi.stubGlobal("window", {
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  });
  const bar = { offsetHeight: 64 };
  vi.stubGlobal("document", { querySelector: () => bar });
  const props = { appName: "Northbay", header: look, children: null };
  draw(LandingLayout, props).run();
  report(older, newer);
  return find(draw(LandingLayout, props).drawn, "header")?.props;
}

test.each([
  ["gone and then back", false, true, "dark"],
  ["back and then gone", true, false, undefined],
])("a header over a hero follows the last report: %s", async (_, older, newer, over) => {
  expect((await header({ over: "dark" }, older, newer))?.["data-over"]).toBe(over);
});

test.each([
  ["gone and then back", false, true, undefined],
  ["back and then gone", true, false, { height: 65 }],
])("a compact header follows the last report: %s", async (_, older, newer, style) => {
  expect((await header({ compact: "scroll" }, older, newer))?.style).toEqual(style);
});

test.each([
  ["gone and then back", false, true, "play"],
  ["back and then gone", true, false, "pause"],
])("a film follows the last report: %s", async (_, older, newer, does) => {
  const { Film } = (await import(filmPath)) as { Film: Component };
  const done: string[] = [];
  hooks.video = {
    getAttribute: () => "/film.mp4",
    play: async () => void done.push("play"),
    pause: () => void done.push("pause"),
  };
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal("navigator", {});
  vi.stubGlobal("document", {
    visibilityState: "visible",
    addEventListener() {},
    removeEventListener() {},
  });
  const player = Film({ src: "/film.mp4" });
  draw(player.type as Component, player.props).run();
  report(older, newer);
  expect(done).toEqual([does]);
});
