import { afterEach, expect, test, vi } from "vitest";

// The footer's appearance button, called as a plain function: the state is what a test says the
// page has read so far, and no effect runs, as before the page has loaded.
const state = vi.hoisted(() => ({ read: "system" }));
const element = (type: unknown, props: Record<string, unknown>) => ({ type, props });
vi.mock("react", () => ({ useState: () => [state.read, () => {}], useEffect: () => {} }));
vi.mock("react/jsx-runtime", () => ({ jsx: element, jsxs: element, Fragment: "fragment" }));
vi.mock("react/jsx-dev-runtime", () => ({ jsxDEV: element, Fragment: "fragment" }));
vi.mock("lucide-react", () => ({ Monitor: "i", Moon: "i", Sun: "i" }));
// The kit's own words.ts is English alone: here the language is the test's.
const spoken = vi.hoisted(() => ({ w: {} as Record<string, unknown> }));
vi.mock("../templates/src/kit/words", () => ({
  w: new Proxy({}, { get: (_, key) => spoken.w[key as string] }),
}));

// Kit files, as the generated apps get them (paths the build does not follow).
const path: string = "../templates/src/kit/AppearancePicker.tsx";
const wordsPath = (language: string): string => `../templates/src/kit/words/${language}.ts`;

type Button = { type: string; props: Record<string, unknown> & { onClick: () => void } };
const button = async (read: string, language = "en") => {
  state.read = read;
  spoken.w = ((await import(wordsPath(language))) as { w: Record<string, unknown> }).w;
  const { AppearancePicker } = (await import(path)) as {
    AppearancePicker: (props: { icon: boolean }) => Button;
  };
  return AppearancePicker({ icon: true });
};

afterEach(() => vi.unstubAllGlobals());

test.each([
  ["en", "system", "Appearance: System. Switch to Light"],
  ["en", "light", "Appearance: Light. Switch to Dark"],
  ["en", "dark", "Appearance: Dark. Switch to System"],
  ["sv", "system", "Utseende: System. Byt till Ljust"],
  ["sv", "light", "Utseende: Ljust. Byt till Mörkt"],
  ["sv", "dark", "Utseende: Mörkt. Byt till System"],
])("in %s, the button on %s is named: %s", async (language, choice, name) => {
  const { type, props } = await button(choice, language);
  expect(type).toBe("button");
  expect(props["aria-label"]).toBe(name);
  expect(props.title).toBe(name);
});

test.each([
  [null, "light"],
  ["light", "dark"],
  ["dark", null],
])("a click before the page has read the saved choice (%s) goes on from it", async (kept, next) => {
  let saved: string | null = kept;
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
  (await button("system")).props.onClick();
  expect(saved).toBe(next);
});
