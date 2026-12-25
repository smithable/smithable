// A list visitors see opens its records by real links, which whoever follows links (a search engine)
// can follow; a list behind sign-in keeps its buttons (T5330).
import { type AuthIR, type SpecIR, validateAuth, validateSpec } from "@smithable/core";
import { expect, test, vi } from "vitest";
import { generateApp } from "./generate.js";

// csv-read.ts is core's csv.ts, copied into each app (scripts/embed.mjs).
vi.mock("./csv-read", () => import("../../core/src/csv.js"));

type Props = Record<string, unknown>;
type Element = { type: unknown; props: Props };

vi.mock("react", () => ({
  createContext: (value: unknown) => ({ value }),
  useState: (initial?: unknown) => [initial, () => {}],
  useRef: (current: unknown) => ({ current }),
  useSyncExternalStore: (_: unknown, now: () => unknown) => now(),
  useEffect: () => {},
}));
const element = (type: unknown, props: Props) => ({ type, props });
vi.mock("react/jsx-runtime", () => ({ jsx: element, jsxs: element, Fragment: "fragment" }));
vi.mock("react/jsx-dev-runtime", () => ({ jsxDEV: element, Fragment: "fragment" }));
vi.mock("lucide-react", () =>
  Object.fromEntries(
    "ArrowDown ArrowUp ChevronLeft ChevronRight Download Heart ImageIcon X"
      .split(" ")
      .map((name) => [name, "svg"]),
  ),
);
// The router's own link, as the kit's AppLink draws it.
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, search: _search, hash: _hash, ...props }: Props) =>
    element("a", { href: to, ...props }),
  useRouter: () => ({ invalidate() {} }),
}));
vi.mock("#/components/ui/badge", () => ({ Badge: "span" }));
vi.mock("#/components/ui/button", () => ({ Button: "button" }));
vi.mock("#/components/ui/card", () => ({ Card: "section" }));
vi.mock("#/components/ui/table", () => ({
  Table: "table",
  TableBody: "tbody",
  TableCell: "td",
  TableHead: "th",
  TableHeader: "thead",
  TableRow: "tr",
}));
vi.mock("#/lib/utils", () => ({ cn: () => "" }));

const drawn = (node: unknown): { tag: unknown; props: Props }[] => {
  if (Array.isArray(node)) return node.flatMap(drawn);
  if (!node || typeof node !== "object") return [];
  const { type, props } = node as Element;
  if (typeof type === "function") return drawn(type(props));
  return [{ tag: type, props }, ...drawn(props.children)];
};

const openers = async (more: Props) => {
  const path: string = "../templates/src/kit/ModelTable.tsx";
  const { ModelTable } = (await import(path)) as { ModelTable: (props: Props) => unknown };
  const name = { name: "name", label: "Name", kind: "string", get: (row: Props) => row.name };
  return drawn(
    ModelTable({
      ui: {
        model: "Pet",
        label: "Pet",
        pluralLabel: "Pets",
        titleField: "name",
        columns: ["name"],
        fields: [name],
      },
      app: {},
      rows: [{ id: 7, name: "Rex" }],
      onOpen: () => {},
      ...more,
    }),
  )
    .filter((e) => e.props["data-part"] === "record-open")
    .map((e) => ({ tag: e.tag, href: e.props.href, id: e.props["data-record-id"] }));
};

test("a row with an address is a link to it, once on the phone's card and once in the table", async () => {
  const link = { tag: "a", href: "/pets/7", id: "7" };
  expect(await openers({ href: (row: Props) => `/pets/${row.id}` })).toEqual([link, link]);
});

test("a row without one is a button", async () => {
  const button = { tag: "button", href: undefined, id: "7" };
  expect(await openers({})).toEqual([button, button]);
});

// The builder's own files: visitors open the home page and the projects; what people ask is the builder's.
const raw = import.meta.glob("../../../examples/builder/smithable*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const at = (file: string) => raw[`../../../examples/builder/${file}`] as string;
const addresses = (authFile: string, spec = at("smithable.yml")) => {
  const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
  const auth = validateAuth({ path: "smithable.auth.yml", text: authFile }, ir).auth as AuthIR;
  return generateApp(ir, { smithableVersion: "0.0.0", auth })
    .filter((f) => f.path.startsWith("src/routes/"))
    .flatMap((f) => [...f.content.matchAll(/\bhref=\{\(\w+\) => `(.*?)\$\{\w+\.id\}`\}/g)])
    .map((m) => m[1]);
};
const auth = at("smithable.auth.yml");
const changed = (from: string, to: string) => {
  expect(auth).toContain(from);
  return auth.split(from).join(to);
};

test("a page visitors may open, of records they may read, gets addresses, and no other does", () => {
  expect(addresses(auth)).toEqual(["/projects/"]);
});

test("not when the page is behind sign-in, nor when its records are", () => {
  expect(addresses(changed("[home, projects, privacy]", "[home, privacy]"))).toEqual([]);
  expect(addresses(changed("read: [Service, Project]", "read: [Service]"))).toEqual([]);
});

// A record page's related list and a dashboard's list lead to another page than their own: a link
// needs both open. A service's page lists its projects; the start page
// is given a list of what people ask.
test("a list that leads to another page has addresses only when visitors may open both", () => {
  const spec = at("smithable.yml")
    .split("    dashboard:\n")
    .join("    dashboard:\n      recent: { list: Enquiry }\n");
  expect(spec).toContain("recent:");
  const open = (pages: string, read = "Service, Project") =>
    addresses(
      auth
        .split("[home, projects, privacy]")
        .join(`[${pages}]`)
        .split("read: [Service, Project]")
        .join(`read: [${read}]`),
      spec,
    ).sort();
  expect(open("home, projects, services, privacy")).toEqual([
    "/projects/",
    "/projects/",
    "/services/",
  ]);
  expect(open("home, services, privacy")).toEqual(["/services/"]);
  const asked = "Service, Project, Enquiry";
  expect(open("home, start, privacy", asked)).toEqual([]);
  expect(open("home, enquiries, privacy", asked)).toEqual(["/enquiries/"]);
  expect(open("home, start, enquiries, privacy", asked)).toEqual(["/enquiries/", "/enquiries/"]);
});
