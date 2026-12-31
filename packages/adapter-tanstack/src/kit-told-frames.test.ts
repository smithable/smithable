import { type AuthIR, type SpecIR, validateAuth, validateSpec, validateUx } from "@smithable/core";
import { afterEach, expect, test, vi } from "vitest";
import { generateApp } from "./generate.js";

// What the app's frames and a conversation say to a screen reader, drawn.
type Props = Record<string, unknown>;
type Element = { type: unknown; props: Props };
type Drawn = { type: string; props: Props };

vi.mock("react", () => ({
  useRef: (current: unknown) => ({ current }),
  useState: (initial: unknown) => [typeof initial === "function" ? initial() : initial, () => {}],
  useId: () => "id",
  useEffect: () => {},
}));
const element = (type: unknown, props: Props) => ({ type, props });
vi.mock("react/jsx-runtime", () => ({ jsx: element, jsxs: element, Fragment: "fragment" }));
vi.mock("react/jsx-dev-runtime", () => ({ jsxDEV: element, Fragment: "fragment" }));
vi.mock("lucide-react", () => ({ LogOut: "i", Menu: "i", X: "i" }));
vi.mock("@tanstack/react-router", () => ({ Link: "a" }));
vi.mock("#/components/ui/badge", () => ({ Badge: "span" }));
vi.mock("#/components/ui/button", () => ({ Button: "button" }));
vi.mock("#/components/ui/card", () => ({ Card: "section" }));
vi.mock("#/components/ui/input", () => ({ Input: "input", Label: "label" }));
vi.mock("#/lib/utils", () => ({ cn: () => "" }));
vi.mock("../templates/src/kit/Settings", () => ({ SettingsButton: "div" }));
vi.mock("../templates/src/kit/AppLink", () => ({ AppLink: "a" }));
vi.mock("../templates/src/kit/Consent", () => ({ ConsentSettings: "button" }));
vi.mock("../templates/src/kit/drawn-path", () => ({ useDrawnPath: () => "/" }));
vi.mock("../templates/src/kit/PersonTime", () => ({ PersonTime: "form" }));
vi.mock("../templates/src/kit/text-zone", () => ({
  useTextApp: () => ({}),
  InTextZone: () => null,
}));

function draw(node: unknown): Drawn[] {
  if (Array.isArray(node)) return node.flatMap(draw);
  if (!node || typeof node !== "object") return [];
  const { type, props } = node as Element;
  if (typeof type !== "function") return [{ type: String(type), props }, ...draw(props.children)];
  return draw(type(props));
}
/** What stands under a node, as it reads. */
const text = (node: unknown): string => {
  if (Array.isArray(node)) return node.map(text).join("");
  if (typeof node === "object" && node) return text((node as Element).props?.children);
  return typeof node === "string" || typeof node === "number" ? String(node) : "";
};

// The kit's files, as the generated apps get them (paths the build does not follow).
const kit = async (name: string) => {
  const path: string = `../templates/src/kit/${name}`;
  return (await import(path)) as Record<string, (props: Props) => unknown>;
};
const { AppShell } = await kit("AppShell.tsx");
const { Thread } = await kit("Thread.tsx");
const { SkipLink } = await kit("SkipLink.tsx");

afterEach(() => vi.unstubAllGlobals());

test("the menu's foot goes where there is no appearance to choose only if it holds nothing else", () => {
  const foot = (props: Props) =>
    draw(element(AppShell as never, { appName: "Salon", menus: [], children: null, ...props }))
      .filter((e) => /border-t/.test(String(e.props.className)))
      .map((e) => e.props["data-part"]);
  // themes.ts hides data-part="appearance" in a theme of one mode.
  expect(new Set(foot({}))).toEqual(new Set(["appearance"]));
  expect(new Set(foot({ onSignOut: () => {} }))).toEqual(new Set([undefined]));
});

test("the menu's groups are labelled lists, a count is said and the skip link leads to main", () => {
  const item = { to: "/bookings", label: "Bookings", access: { roles: ["owner"] } };
  const drawn = draw(
    element(AppShell as never, {
      appName: "Salon",
      menus: [{ name: "desk", label: "The desk", items: [item] }],
      counts: { "/bookings": 3 },
      viewer: { id: "1", name: "Ann", email: "ann@example.com", role: "owner" },
      onSignOut: () => {},
      children: null,
    }),
  );
  const list = drawn.find((d) => d.type === "ul");
  const label = drawn.find((d) => d.props.id === list?.props["aria-labelledby"]);
  expect(text(label?.props.children)).toBe("The desk");
  expect(
    drawn.filter((d) => d.props.className === "sr-only").map((d) => text(d.props.children)),
  ).toContain("3 waiting");
  // With no way to change the name, the email is still in words.
  expect(drawn.map((d) => text(d.props.children))).toContain("ann@example.com");
  const [skip] = draw(element(SkipLink as never, {}));
  const main = drawn.find((d) => d.type === "main");
  expect(skip?.props.href).toBe(`#${main?.props.id}`);
});

test("a message with no writer says whose it is", () => {
  const drawn = draw(
    element(Thread as never, {
      ui: { fields: [] },
      app: {},
      rows: [
        { id: 1, from: "us" },
        { id: 2, from: "them" },
      ],
      text: "body",
      side: { field: "from", ours: "us" },
      empty: "No messages yet",
    }),
  );
  const said = drawn.filter((d) => d.props.className === "sr-only");
  expect(said.map((d) => text(d.props.children))).toEqual(["You", "Them"]);
});

const spec = validateSpec({
  path: "smithable.yml",
  text: "smithable: 0.1\napp: { name: Desk }\nmodels:\n  Note: { fields: { title: string!, to: email! } }\noutgoing:\n  noteAdded: { when: Note created, to: mail, recipient: to }\npages:\n  home:\n    route: /\n    landing:\n      hero:\n  notes: { crud: Note }\n  people: { crud: Note }\n",
}).ir as SpecIR;
const auth = validateAuth(
  {
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\npublic: { pages: [home] }\ndefaultAccess: shared\n",
  },
  spec,
).auth as AuthIR;

test.each([
  ["frames only", "", "<SkipLink />"],
  ["with a bare page", "pages:\n  people:\n    frame: none\n", "&& <SkipLink />}"],
])("the skip link stands once in the root, before the live notices (%s)", (_, ux, link) => {
  const read = validateUx({ path: "smithable.ux.yml", text: `smithableUx: 0.1\n${ux}` }, spec);
  const out = generateApp(spec, { smithableVersion: "0.0.0", auth, ux: read.ux });
  const root = out.find((f) => f.path === "src/routes/__root.tsx")?.content ?? "";
  expect(root).toContain('import { SkipLink } from "#/kit/SkipLink";');
  expect(root.split("<SkipLink />")).toHaveLength(2);
  expect(root).toContain(link);
  // Mail about one record makes the app live: its notices follow the link.
  expect(root).toContain("<Live ");
  expect(root.indexOf("<SkipLink />")).toBeLessThan(root.indexOf("<Live "));
});
