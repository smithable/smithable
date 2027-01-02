import { afterEach, expect, test, vi } from "vitest";

// The order page opened from a record's link (?from=<id>): called as a plain function, its
// effects run at once, so what it chooses is what it keeps for the tab.
const page = vi.hoisted(() => ({
  search: {} as Record<string, unknown>,
  navigate: (() => {}) as (to: { search: (now: object) => object }) => void,
}));
const element = () => null;
vi.mock("react", () => ({
  useState: (v: unknown) => [v, () => {}],
  useEffect: (run: () => void) => run(),
  useEffectEvent: (run: unknown) => run,
}));
vi.mock("react/jsx-runtime", () => ({ jsx: element, jsxs: element, Fragment: "fragment" }));
vi.mock("react/jsx-dev-runtime", () => ({ jsxDEV: element, Fragment: "fragment" }));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => page.navigate,
  useRouter: () => ({}),
  useSearch: () => page.search,
}));
vi.mock("lucide-react", () => ({ Minus: "i", Plus: "i" }));
vi.mock("#/components/ui/button", () => ({ Button: "button" }));
vi.mock("#/components/ui/card", () => ({ Card: "div" }));
vi.mock("../templates/src/kit/AiMark", () => ({ AiMarked: "div" }));
vi.mock("../templates/src/kit/AppShell", () => ({ PageHeader: "div" }));
vi.mock("../templates/src/kit/focus", () => ({ useStepFocus: () => null }));
vi.mock("../templates/src/kit/format", () => ({ moneyText: () => "" }));
vi.mock("../templates/src/kit/ModelForm", () => ({ ModelForm: "form" }));
vi.mock("../templates/src/kit/time-text", () => ({}));
vi.mock("../templates/src/kit/words", () => ({
  w: {
    orderBar: () => "",
    orderClosed: () => "",
    orderEmpty: "",
    orderSend: "",
    addOne: () => "",
    orderRemove: () => "",
  },
}));

// A kit file, as the generated apps get it (a path the build does not follow).
const path: string = "../templates/src/kit/OrderPage.tsx";

const choice = (id: number, available = true) => ({ id, name: `No ${id}`, price: 100, available });

/** Opens the page on an address and gives what the tab keeps and where the address goes. */
async function opened(search: Record<string, unknown>, kept?: object, open = true) {
  page.search = search;
  let stored = kept ? JSON.stringify(kept) : null;
  let address: object | undefined;
  page.navigate = (to) => {
    address = to.search(search);
  };
  vi.stubGlobal("window", { location: { pathname: "/ask" } });
  vi.stubGlobal("sessionStorage", {
    getItem: () => stored,
    setItem: (_: string, value: string) => {
      stored = value;
    },
    removeItem: () => {
      stored = null;
    },
  });
  const { OrderPage } = (await import(path)) as { OrderPage: (props: object) => unknown };
  OrderPage({
    title: "Ask",
    menu: { choices: [choice(1), choice(2), choice(3, false)], open, opens: null },
    sections: [],
    app: { currency: "EUR" },
    ui: { fields: [] },
    least: 2,
    most: 9,
  });
  return { chosen: JSON.parse(stored ?? "{}") as object, address };
}

afterEach(() => vi.unstubAllGlobals());

test("an offered record is chosen beside what was chosen before, and leaves the address", async () => {
  const { chosen, address } = await opened({ from: 2 }, { 1: 3 });
  expect(chosen).toEqual({ 1: 3, 2: 2 });
  expect(address).toEqual({ from: undefined });
});

test("a record chosen already keeps its count", async () => {
  expect((await opened({ from: 2 }, { 2: 5 })).chosen).toEqual({ 2: 5 });
});

test.each([
  ["taken away", 3],
  ["unknown", 99],
  ["broken", "2x"],
  ["absent", undefined],
])("a record that is %s is passed over", async (_, from) => {
  expect((await opened({ from })).chosen).toEqual({});
});

test("nothing is chosen while orders are not taken", async () => {
  expect((await opened({ from: 2 }, undefined, false)).chosen).toEqual({});
});
