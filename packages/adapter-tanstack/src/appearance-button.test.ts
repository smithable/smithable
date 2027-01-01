import { afterEach, expect, test, vi } from "vitest";

// The gear and its window, called as plain functions: the window is open when a test says so, and
// no effect runs, as before the page has loaded.
const state = vi.hoisted(() => ({ open: false }));
const element = (type: unknown, props: Record<string, unknown>) => ({ type, props });
vi.mock("react", () => ({
  // The window's own state is the one that starts at false.
  useState: (first: unknown) => [
    first === false ? state.open : typeof first === "function" ? first() : first,
    () => {},
  ],
  useEffect: () => {},
  useEffectEvent: (effect: unknown) => effect,
  useLayoutEffect: () => {},
  useId: () => "id",
  useRef: () => ({ current: null }),
}));
vi.mock("react/jsx-runtime", () => ({ jsx: element, jsxs: element, Fragment: "fragment" }));
vi.mock("react/jsx-dev-runtime", () => ({ jsxDEV: element, Fragment: "fragment" }));
vi.mock("lucide-react", () => ({ Monitor: "i", Moon: "i", Settings: "i", Sun: "i", X: "i" }));
vi.mock("#/components/ui/button", () => ({ Button: "button" }));
vi.mock("#/components/ui/input", () => ({
  Input: "input",
  Label: "label",
  NativeSelect: "select",
}));
vi.mock("#/lib/utils", () => ({ cn: (...names: unknown[]) => names.filter(Boolean).join(" ") }));
vi.mock("../templates/src/kit/time-text", () => ({ personNow: () => ({}) }));
// The kit's own words.ts is English alone: here the language is the test's.
const spoken = vi.hoisted(() => ({ w: {} as Record<string, unknown> }));
vi.mock("../templates/src/kit/words", () => ({
  w: new Proxy({}, { get: (_, key) => spoken.w[key as string] }),
}));

// Kit files, as the generated apps get them (paths the build does not follow).
const path: string = "../templates/src/kit/Settings.tsx";
const timePath: string = "../templates/src/kit/PersonTime.tsx";
const wordsPath = (language: string): string => `../templates/src/kit/words/${language}.ts`;

type Drawn = { type: unknown; props: Record<string, unknown> };
/** Every element drawn, the kit's own components among them opened up. */
function all(node: unknown): Drawn[] {
  if (Array.isArray(node)) return node.flatMap(all);
  if (!node || typeof node !== "object") return [];
  const { type, props } = node as Drawn;
  if (typeof type === "function") return all(type(props));
  return [{ type, props }, ...all(props.children)];
}

const drawn = async (props: Record<string, unknown> = {}, language = "en") => {
  spoken.w = ((await import(wordsPath(language))) as { w: Record<string, unknown> }).w;
  const { SettingsButton } = (await import(path)) as {
    SettingsButton: (props: Record<string, unknown>) => unknown;
  };
  return all(SettingsButton(props));
};

/** What the menu gives a signed-in person's window. */
const ownTime = async () => {
  const { PersonTime } = (await import(timePath)) as { PersonTime: unknown };
  return { type: PersonTime, props: { onTime: async () => {} } };
};

let saved: string | null = null;
const browser = (kept: string | null) => {
  saved = kept;
  vi.stubGlobal("window", {
    localStorage: {
      getItem: () => saved,
      setItem: (_: string, value: string) => {
        saved = value;
      },
      removeItem: () => {
        saved = null;
      },
    },
    dispatchEvent: () => true,
  });
};
const radios = (page: Drawn[]) => page.filter((e) => e.props.type === "radio");

afterEach(() => {
  vi.unstubAllGlobals();
  state.open = false;
});

test.each([
  ["en", "Settings"],
  ["sv", "Inställningar"],
])("in %s the gear and its window are named %s", async (language, name) => {
  const page = await drawn({}, language);
  const gear = page.find((e) => e.type === "button");
  expect(gear?.props["aria-label"]).toBe(name);
  expect(gear?.props.title).toBe(name);
  const window = page.find((e) => e.type === "dialog");
  const title = page.find((e) => e.props.id === window?.props["aria-labelledby"]);
  expect(title?.props.children).toBe(name);
});

test("the gear is the appearance's own only where it holds nothing else", async () => {
  const part = async (props: Record<string, unknown>) =>
    (await drawn(props)).find((e) => e.type === "button")?.props["data-part"];
  // themes.ts and Studio's preview hide data-part="appearance" where there is none to choose.
  expect(await part({})).toBe("appearance");
  expect(await part({ children: null })).toBe("appearance");
  expect(await part({ children: "the chime" })).toBe("settings");
});

test("a closed window draws no choice: four hundred time zones are no part of every page", async () => {
  const page = await drawn({ children: await ownTime() });
  expect(radios(page)).toEqual([]);
  expect(page.some((e) => e.type === "datalist")).toBe(false);
});

test.each([
  [null, "system"],
  ["light", "light"],
  ["dark", "dark"],
])("with %s kept, the open window shows %s chosen", async (kept, chosen) => {
  browser(kept);
  state.open = true;
  const shown = radios(await drawn());
  expect(shown.map((e) => e.props.value)).toEqual(["system", "light", "dark"]);
  expect(shown.filter((e) => e.props.checked).map((e) => e.props.value)).toEqual([chosen]);
});

test.each([
  ["light", "light"],
  ["dark", "dark"],
  ["system", null],
])("choosing %s keeps %s in the browser", async (mode, kept) => {
  browser(mode === "light" ? "dark" : "light");
  state.open = true;
  const choice = radios(await drawn()).find((e) => e.props.value === mode);
  const choose = choice?.props.onChange as (() => void) | undefined;
  choose?.();
  expect(saved).toBe(kept);
});

test("the time zone and clock are a signed-in person's alone", async () => {
  browser(null);
  state.open = true;
  const zones = (page: Drawn[]) => page.filter((e) => e.type === "datalist").length;
  expect(zones(await drawn())).toBe(0);
  expect(zones(await drawn({ children: await ownTime() }))).toBe(1);
});
