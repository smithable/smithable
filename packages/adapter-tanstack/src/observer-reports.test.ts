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
  return {
    drawn,
    run: () => {
      const cleanups = effects.map((effect) => effect());
      return () => {
        for (const cleanup of cleanups) if (typeof cleanup === "function") cleanup();
      };
    },
  };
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

async function film(play = vi.fn(async () => {})) {
  const { Film } = (await import(filmPath)) as { Film: Component };
  const pause = vi.fn();
  hooks.video = { getAttribute: () => "/film.mp4", play, pause };
  const less = Object.assign(new EventTarget(), { matches: false });
  const print = Object.assign(new EventTarget(), { matches: false });
  const connection = Object.assign(new EventTarget(), { saveData: false });
  const tab = Object.assign(new EventTarget(), { visibilityState: "visible" });
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "180ms" }));
  vi.stubGlobal("matchMedia", (query: string) => (query === "print" ? print : less));
  vi.stubGlobal("navigator", { connection });
  vi.stubGlobal("document", tab);
  const player = draw(Film, { src: "/film.mp4" }).drawn;
  // Give the nested component its own hooks.
  hooks.state = [];
  const render = (paused = false) => draw(player.type as Component, { ...player.props, paused });
  const cleanup = render().run();
  const show = (...heights: number[]) =>
    reports.at(-1)?.(
      heights.map((height) => ({
        isIntersecting: height > 0,
        boundingClientRect: { height: 300 },
        intersectionRect: { width: 1, height },
      })),
    );
  return { play, pause, show, render, cleanup, less, print, tab, connection };
}

test.each([
  [0, 100.01, true],
  [200, 99.99, false],
  [200, 100, false],
  [200, 0, false],
])("film with a sliver of width, reports %s then %s", async (older, newer, runs) => {
  const { show, play, pause } = await film();
  show(older, newer);
  expect(play).toHaveBeenCalledTimes(runs ? 1 : 0);
  expect(pause).toHaveBeenCalledTimes(runs ? 0 : 1);
});

test("zero visible width stops the film even at full height", async () => {
  const { play, pause } = await film();
  const entry = {
    isIntersecting: true,
    boundingClientRect: { height: 300 },
    intersectionRect: { width: 0, height: 300 },
  };
  reports[0]?.([entry]);
  expect(play).not.toHaveBeenCalled();
  expect(pause).toHaveBeenCalledOnce();
});

test("film returns with the tab, but a visitor's pause survives scrolling and tab changes", async () => {
  const { show, play, pause, tab, render, cleanup } = await film();
  const visibility = (state: string) => {
    tab.visibilityState = state;
    tab.dispatchEvent(new Event("visibilitychange"));
  };
  show(300);
  visibility("hidden");
  expect(pause).toHaveBeenCalledOnce();
  visibility("visible");
  expect(play).toHaveBeenCalledTimes(2);
  cleanup();
  render(true).run();
  show(0);
  show(300);
  visibility("hidden");
  visibility("visible");
  expect(play).toHaveBeenCalledTimes(2);
});

test.each(["less", "print", "connection"] as const)(
  "film respects %s before and during play",
  async (key) => {
    const f = await film();
    const source = f[key];
    const change = (on: boolean) => {
      if ("matches" in source) source.matches = on;
      else source.saveData = on;
      source.dispatchEvent(new Event("change"));
    };
    change(true);
    f.show(300);
    expect(f.play).not.toHaveBeenCalled();
    change(false);
    await Promise.resolve();
    expect(f.play).toHaveBeenCalledOnce();
    f.pause.mockClear();
    change(true);
    expect(f.pause).toHaveBeenCalledOnce();
    expect(find(f.render().drawn, "film")?.props["data-playing"]).toBeUndefined();
  },
);

test.each([true, false])(
  "a rejected play only removes the film if still current (%s)",
  async (current) => {
    const f = await film(
      vi.fn(async () => {
        throw new Error("blocked");
      }),
    );
    f.show(300);
    if (!current) f.show(0);
    await Promise.resolve();
    expect(f.render().drawn === null).toBe(current);
  },
);

test("a browser interruption keeps the film and the next visible report retries play", async () => {
  const play = vi
    .fn(async () => {})
    .mockRejectedValueOnce(new DOMException("hidden", "AbortError"));
  const f = await film(play);
  f.show(300);
  await Promise.resolve();
  expect(find(f.render().drawn, "film")).toBeDefined();
  f.show(300);
  await Promise.resolve();
  expect(play).toHaveBeenCalledTimes(2);
  expect(find(f.render().drawn, "film")?.props["data-playing"]).toBe("");
});

/** The film's button, drawn while there is something to stop, and the section it listens on. */
async function clicks() {
  const f = await film();
  let selection = true;
  vi.stubGlobal("getSelection", () => ({ isCollapsed: selection }));
  const area = Object.assign(new EventTarget(), {
    contains: () => true,
    style: { setProperty: vi.fn(), removeProperty: vi.fn() },
  });
  // The film is the section's right half: 500 to 1000 across, 0 to 600 down.
  Object.assign(hooks.video as object, {
    closest: () => area,
    getBoundingClientRect: () => ({ left: 500, right: 1000, top: 0, bottom: 600 }),
  });
  f.show(300);
  await Promise.resolve();
  const button = (f.render().drawn.props.children as unknown[]).flat().at(-1) as Element;
  const toggle = vi.fn();
  const stop = draw(button.type as Component, {
    ...button.props,
    box: { current: hooks.video },
    toggle,
  }).run();
  const send = (type: string, x: number, y: number, control?: object) =>
    area.dispatchEvent(
      Object.defineProperty(
        Object.assign(new Event(type, { cancelable: true }), { clientX: x, clientY: y }),
        "target",
        { value: { closest: () => control ?? null } },
      ),
    );
  return {
    area,
    toggle,
    stop,
    mark: (on: boolean) => {
      selection = !on;
    },
    press: (x: number, y: number) => send("pointerdown", x, y),
    click: (x: number, y: number, control?: object) => send("click", x, y, control),
  };
}

test("a click on the film stops it: not on a control, beside it, after a drag or with text marked", async () => {
  const { area, toggle, stop, mark, press, click } = await clicks();
  press(700, 300);
  click(702, 301);
  expect(toggle).toHaveBeenCalledTimes(1);
  // A link over it, the words beside it, and a drag that ends on it.
  click(700, 300, {});
  click(100, 300);
  press(600, 300);
  click(700, 300);
  expect(toggle).toHaveBeenCalledTimes(1);
  // Text marked, and the click that only takes the marking away.
  mark(true);
  press(700, 300);
  click(700, 300);
  press(700, 300);
  mark(false);
  click(700, 300);
  expect(toggle).toHaveBeenCalledTimes(1);
  press(700, 300);
  click(700, 300);
  // The section itself may be a place the keyboard is sent to.
  click(700, 300, area);
  expect(toggle).toHaveBeenCalledTimes(3);
  stop();
  click(700, 300);
  expect(toggle).toHaveBeenCalledTimes(3);
});
