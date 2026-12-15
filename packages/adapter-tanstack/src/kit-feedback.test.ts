import { afterEach, expect, test, vi } from "vitest";
import { TEMPLATES } from "./templates.gen.js";

type Props = Record<string, unknown>;
type Element = { type: unknown; props: Props };
type Component = (props: Props) => Element;
type Effect = { deps: unknown[]; cleanup?: () => void };
const hooks = vi.hoisted(() => ({
  values: new Map<number, unknown>(),
  effects: new Map<number, Effect>(),
  pending: [] as (() => void)[],
  cursor: 0,
}));

vi.mock("react", () => {
  function useState(initial?: unknown) {
    const at = hooks.cursor++;
    if (!hooks.values.has(at)) {
      hooks.values.set(at, typeof initial === "function" ? initial() : initial);
    }
    return [
      hooks.values.get(at),
      (next: unknown) =>
        hooks.values.set(at, typeof next === "function" ? next(hooks.values.get(at)) : next),
    ];
  }
  return {
    useState,
    useRef: (initial: unknown) => useState(() => ({ current: initial }))[0],
    useId: () => "kit-test-list",
    useEffect(effect: () => (() => void) | undefined, deps: unknown[]) {
      const at = hooks.cursor++;
      const previous = hooks.effects.get(at);
      if (previous && deps.every((value, i) => Object.is(value, previous.deps[i]))) return;
      hooks.pending.push(() => {
        previous?.cleanup?.();
        hooks.effects.set(at, { deps, cleanup: effect() });
      });
    },
  };
});

const element = (type: unknown, props: Props) => ({ type, props });
vi.mock("react/jsx-runtime", () => ({ jsx: element, jsxs: element, Fragment: "fragment" }));
vi.mock("react/jsx-dev-runtime", () => ({ jsxDEV: element, Fragment: "fragment" }));
vi.mock("lucide-react", () => ({ ChevronDown: "i", X: "i" }));
vi.mock("#/components/ui/button", () => ({ Button: "button" }));
vi.mock("#/components/ui/card", () => ({ Card: "section" }));
vi.mock("#/components/ui/input", () => ({ Input: "input", Label: "label", fieldClassName: "" }));
vi.mock("#/lib/utils", () => ({ cn: () => "" }));

const childrenMatching = (node: unknown, filter: (e: Element) => boolean): Element[] => {
  if (Array.isArray(node)) return node.flatMap((child) => childrenMatching(child, filter));
  if (!node || typeof node !== "object") return [];
  const e = node as Element;
  return [...(filter(e) ? [e] : []), ...childrenMatching(e.props?.children, filter)];
};
const byRole = (node: Element, role: string) =>
  childrenMatching(node, (e) => e.props.role === role);

function render(Component: Component, props: Props) {
  hooks.cursor = 0;
  const node = Component(props);
  for (const effect of hooks.pending.splice(0)) effect();
  return node;
}

afterEach(() => {
  for (const effect of hooks.effects.values()) effect.cleanup?.();
  hooks.values.clear();
  hooks.effects.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test("server search has distinct loading, failure, and empty states and leaves the selection alone", async () => {
  vi.useFakeTimers();
  const path: string = "../templates/src/kit/Combobox.tsx";
  const { Combobox } = (await import(path)) as { Combobox: Component };
  const search = vi
    .fn()
    .mockResolvedValueOnce([{ value: "stale", label: "Old result" }])
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValueOnce([]);
  const onChange = vi.fn();
  const draw = () =>
    render(Combobox, {
      id: "choice",
      value: "selected",
      options: [{ value: "selected", label: "Selected" }],
      required: false,
      invalid: false,
      onChange,
      search,
    });
  const input = (node: Element) => {
    const [combobox] = byRole(node, "combobox");
    if (!combobox) throw new Error("Combobox is missing");
    return combobox.props;
  };
  const event = (node: Element, name: string, value?: unknown) => {
    (input(node)[name] as (value?: unknown) => void)(value);
  };
  const status = (node: Element) => byRole(node, "status")[0]?.props.children;

  event(draw(), "onFocus");
  expect(status(draw())).toBe("Loading…");
  await vi.advanceTimersByTimeAsync(250);
  expect(byRole(draw(), "option").map((e) => e.props.children)).toContainEqual([
    "Old result",
    undefined,
  ]);

  event(draw(), "onChange", { target: { value: "broken" } });
  expect(status(draw())).toBe("Loading…");
  expect(byRole(draw(), "option")).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(250);
  expect(status(draw())).toBe("Could not search for options. Please try again.");
  event(draw(), "onKeyDown", { key: "Enter", preventDefault() {} });
  event(draw(), "onBlur");
  expect(input(draw()).value).toBe("Selected");
  expect(onChange).not.toHaveBeenCalled();

  event(draw(), "onChange", { target: { value: "missing" } });
  expect(status(draw())).toBe("Loading…");
  await vi.advanceTimersByTimeAsync(250);
  expect(status(draw())).toBe("Nothing matches “missing”.");
});

test("sign-in announces the existing server message once when submission fails", async () => {
  vi.stubGlobal("window", new EventTarget());
  const path: string = "../templates/src/kit/SignIn.tsx";
  const { SignIn } = (await import(path)) as { SignIn: Component };
  const onProvider = vi.fn().mockRejectedValue(new Error("Sign-in was refused."));
  const draw = () =>
    render(SignIn, {
      appName: "Example",
      providers: ["google"],
      missing: [],
      onProvider,
    });
  expect(byRole(draw(), "alert")).toHaveLength(0);
  const [button] = childrenMatching(draw(), (e) => e.type === "button");
  if (!button) throw new Error("Sign-in button is missing");
  await (button.props.onClick as () => Promise<void>)();
  expect(byRole(draw(), "alert").map((e) => e.props.children)).toEqual(["Sign-in was refused."]);
});

test("the gallery hover follows the motion preference and the down cue stays still", () => {
  const landing = TEMPLATES["src/kit/Landing.tsx"];
  expect(landing).toContain("motion-safe:hover:scale-105");
  expect(landing).not.toContain(
    '"aspect-[3/2] w-full object-cover transition-transform hover:scale-105',
  );
  expect(landing).not.toContain("animate-bounce");
});

test("the route title and action fallback give visitors a next step in either kit language", async () => {
  for (const [language, retry] of [
    ["en", /try again/i],
    ["sv", /försök igen/i],
  ] as const) {
    const path: string = `../templates/src/kit/words/${language}.ts`;
    const { w } = await import(path);
    expect(w.errorTitle).toMatch(retry);
    expect(w.somethingWentWrong).toMatch(retry);
  }
});
