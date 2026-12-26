import { afterEach, expect, test, vi } from "vitest";

// The kit's language switch, called as a plain function on a router that is where a test says.
type Props = Record<string, unknown>;
type At = { searchStr: string };
const router = vi.hoisted(() => ({
  state: { location: { searchStr: "" } } as { location: At; resolvedLocation?: At },
}));
const saveLanguage = vi.hoisted(() => vi.fn(async () => {}));
const element = (type: unknown, props: Props) => ({ type, props });
vi.mock("react/jsx-runtime", () => ({ jsx: element, jsxs: element, Fragment: "fragment" }));
vi.mock("react/jsx-dev-runtime", () => ({ jsxDEV: element, Fragment: "fragment" }));
vi.mock("@tanstack/react-router", () => ({
  useRouterState: ({ select }: { select: (state: unknown) => unknown }) => select(router.state),
}));
vi.mock("#/generated/languages", () => ({
  OFFERED: { main: "en", others: ["sv", "fi"], public: ["/", "/menu"] },
}));
vi.mock("#/generated/my-language", () => ({ saveLanguage }));

// The kit's file, as the generated apps get it (a path the build does not follow).
const path: string = "../templates/src/kit/Languages.tsx";
type Link = { props: { href: string; onClick: (event: unknown) => void } };
const { LanguageSwitch, Alternates } = (await import(path)) as {
  LanguageSwitch(props: { path: string }): { props: { children: Link[] } };
  Alternates(props: { path: string }): unknown;
};
const links = (page: string, search: string, next = search) => {
  router.state = { resolvedLocation: { searchStr: search }, location: { searchStr: next } };
  return LanguageSwitch({ path: page }).props.children;
};
const hrefs = (...at: Parameters<typeof links>) => links(...at).map((link) => link.props.href);

afterEach(() => vi.unstubAllGlobals());

test("a public page's links keep the search part of its address", () => {
  const search = "?q=Soup&sort=-price";
  expect(hrefs("/menu", search)).toEqual([`/sv/menu${search}`, `/fi/menu${search}`]);
  expect(hrefs("/", "?q=Soup")).toEqual(["/sv?q=Soup", "/fi?q=Soup"]);
  expect(hrefs("/menu", "")).toEqual(["/sv/menu", "/fi/menu"]);
});

test("the search is the drawn page's while the next one loads, and the request's on the server", () => {
  expect(hrefs("/menu", "?q=Soup", "?q=Tea")[0]).toBe("/sv/menu?q=Soup");
  router.state = { location: { searchStr: "?q=Tea" } };
  expect(LanguageSwitch({ path: "/menu" }).props.children[0]?.props.href).toBe("/sv/menu?q=Tea");
});

test("a signed-in page is shown again at its own address, search included", async () => {
  const assign = vi.fn();
  vi.stubGlobal("document", { cookie: "" });
  vi.stubGlobal("location", { assign });
  const [swedish] = links("/orders", "?status=open");
  expect(swedish?.props.href).toBe("/orders?status=open");
  const preventDefault = vi.fn();
  swedish?.props.onClick({ preventDefault });
  expect(preventDefault).toHaveBeenCalled();
  expect(saveLanguage).toHaveBeenCalledWith({ data: "sv" });
  await vi.waitFor(() => expect(assign).toHaveBeenCalledExactlyOnceWith("/orders?status=open"));
});

test("what search engines are told of has no search part", () => {
  router.state = { location: { searchStr: "?q=Soup" } };
  expect(JSON.stringify(Alternates({ path: "/menu" }))).not.toContain("Soup");
});
