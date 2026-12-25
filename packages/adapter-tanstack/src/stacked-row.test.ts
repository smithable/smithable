// A phone's card for a record: what stands in its lines must be what the browser lets stand there,
// or it rearranges the page the server sent and React draws it again.
import { expect, test, vi } from "vitest";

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
vi.mock("@tanstack/react-router", () => ({ useRouter: () => ({ invalidate() {} }) }));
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

/** The elements drawn, the kit's own components drawn out, each with its part and the tags around it. */
const drawn = (
  node: unknown,
  around: string[] = [],
): { tag: string; part: unknown; around: string[] }[] => {
  if (Array.isArray(node)) return node.flatMap((child) => drawn(child, around));
  if (!node || typeof node !== "object") return [];
  const { type, props } = node as Element;
  if (typeof type === "function") return drawn(type(props), around);
  const tag = String(type);
  return [{ tag, part: props["data-part"], around }, ...drawn(props.children, [...around, tag])];
};

test("a stacked row without its picture puts no block inside a paragraph", async () => {
  const path: string = "../templates/src/kit/ModelTable.tsx";
  const { ModelTable } = (await import(path)) as { ModelTable: (props: Props) => unknown };
  const field = (name: string, kind: string) => ({
    name,
    label: name,
    kind,
    required: false,
    get: (row: Props) => row[name],
  });
  const elements = drawn(
    ModelTable({
      ui: {
        model: "Pet",
        label: "Pet",
        pluralLabel: "Pets",
        titleField: "name",
        columns: ["name", "photo"],
        fields: [field("name", "string"), field("photo", "picture")],
      },
      app: {},
      rows: [{ id: 1, name: "Rex", photo: null }],
    }),
  );
  // The placeholder, once on the phone's card and once in the wide table.
  const placeholders = elements.filter((e) => e.part === "placeholder");
  expect(placeholders.filter((e) => e.around.includes("li"))).toHaveLength(1);
  expect(placeholders.filter((e) => e.around.includes("td"))).toHaveLength(1);
  expect(elements.filter((e) => e.tag === "div" && e.around.includes("p"))).toEqual([]);
});
