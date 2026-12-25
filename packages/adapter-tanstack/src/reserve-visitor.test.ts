import { beforeEach, expect, test, vi } from "vitest";

type Props = Record<string, unknown>;
type Element = { type: unknown; props: Props };

const state = vi.hoisted(() => ({ places: undefined as unknown, first: true }));
// The block's first state is its places: given here as already loaded.
vi.mock("react", () => ({
  useEffect: () => {},
  useRef: () => ({ current: null }),
  useState: (initial: unknown) => {
    const value = state.first ? state.places : initial;
    state.first = false;
    return [value, () => {}];
  },
}));
const element = (type: unknown, props: Props) => ({ type, props });
vi.mock("react/jsx-runtime", () => ({ jsx: element, jsxs: element, Fragment: "fragment" }));
vi.mock("react/jsx-dev-runtime", () => ({ jsxDEV: element, Fragment: "fragment" }));
vi.mock("lucide-react", () => ({ CircleAlert: "i", CircleCheck: "i" }));
vi.mock("#/components/ui/button", () => ({ Button: "button", buttonVariants: () => "as-button" }));
vi.mock("../templates/src/kit/AppLink", () => ({ AppLink: "a" }));
vi.mock("../templates/src/kit/model", () => ({ textMarker: () => ({}) }));
vi.mock("../templates/src/kit/time-text", () => ({}));

const text = (node: unknown): string =>
  Array.isArray(node)
    ? node.map(text).join("")
    : typeof node === "string" || typeof node === "number"
      ? String(node)
      : node && typeof node === "object"
        ? text((node as Element).props?.children)
        : "";
const find = (node: unknown, type: string): Element[] =>
  Array.isArray(node)
    ? node.flatMap((child) => find(child, type))
    : node && typeof node === "object"
      ? [
          ...((node as Element).type === type ? [node as Element] : []),
          ...find((node as Element).props?.children, type),
        ]
      : [];

beforeEach(() => vi.resetModules());

/** What a visitor reads on a session with this many places left of eight. */
async function visitor(language: string, left: number, more: Props = {}) {
  const words: string = `../templates/src/kit/words/${language}.ts`;
  const { w } = (await import(words)) as { w: Record<string, unknown> };
  vi.doMock("../templates/src/kit/words", () => ({ w }));
  state.places = { left, max: 8, canBook: false, signedIn: false, ...more };
  state.first = true;
  const path: string = "../templates/src/kit/Reserve.tsx";
  const { Reserve } = (await import(path)) as { Reserve: (props: Props) => Element };
  const block = Reserve({ id: 1, load: () => {}, book: () => {}, cancel: () => {} });
  return { text: text(block), links: find(block, "a"), buttons: find(block, "button") };
}

for (const [language, full, book, signIn] of [
  ["en", "FullBooked? Sign in", "Sign in to book", "Sign in"],
  ["sv", "FullbokatHar du bokat? Logga in", "Logga in för att boka", "Logga in"],
] as const)
  test(`a visitor is asked to sign in to book only where there are places (${language}, T3769)`, async () => {
    const taken = await visitor(language, 0);
    expect(taken.text).toBe(full);
    // A plain link for who has booked already, no button to book.
    expect(taken.links.map((link) => [text(link), link.props.className])).toEqual([
      [signIn, "underline"],
    ]);
    const free = await visitor(language, 3);
    expect(free.links.map((link) => [text(link), link.props.className])).toEqual([
      [book, "as-button"],
    ]);
    // Both come back to the page after signing in.
    for (const { links } of [taken, free])
      expect(links[0]?.props.href).toBe("/sign-in?redirect=%2F");
    // Someone signed in is told it is full and nothing else.
    const member = await visitor(language, 0, { signedIn: true, canBook: true });
    expect([member.links, member.buttons]).toEqual([[], []]);
  });
