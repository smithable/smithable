// A phone's card for a record: what stands in its lines must be what the browser lets stand there,
// or it rearranges the page the server sent and React draws it again.
import { validateAuth, validateSpec } from "@smithable/core";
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
): { tag: string; part: unknown; src: unknown; around: string[] }[] => {
  if (Array.isArray(node)) return node.flatMap((child) => drawn(child, around));
  if (!node || typeof node !== "object") return [];
  const { type, props } = node as Element;
  if (typeof type === "function") return drawn(type(props), around);
  const tag = String(type);
  return [
    { tag, part: props["data-part"], src: props.src, around },
    ...drawn(props.children, [...around, tag]),
  ];
};

const field = (name: string, kind: string) => ({
  name,
  label: name,
  kind,
  required: false,
  get: (row: Props) => row[name],
});

test("a stacked row without its picture puts no block inside a paragraph", async () => {
  const path: string = "../templates/src/kit/ModelTable.tsx";
  const { ModelTable } = (await import(path)) as { ModelTable: (props: Props) => unknown };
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

test("a model name with an acronym uses the generated upload route for its pictures", async () => {
  const { ir } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Help }
models:
  FAQEntry: { fields: { name: string!, photo: picture } }
pages:
  entries: { crud: FAQEntry }
`,
  });
  if (!ir) throw new Error("The FAQEntry spec did not validate");
  const { auth } = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [entries], read: [FAQEntry] }\n",
    },
    ir,
  );
  if (!auth) throw new Error("The FAQEntry auth file did not validate");
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth });
  const content = (name: string) => files.find((file) => file.path === name)?.content;
  expect(content("src/generated/uploads.ts")).toContain('"faq-entry": {');
  const filesPath = content("src/generated/faq-entry.ts")?.match(/filesPath: "([^"]+)"/)?.[1];
  const path: string = "../templates/src/kit/ModelTable.tsx";
  const { ModelTable } = (await import(path)) as { ModelTable: (props: Props) => unknown };
  const elements = drawn(
    ModelTable({
      ui: {
        model: "FAQEntry",
        filesPath,
        label: "FAQ entry",
        pluralLabel: "FAQ entries",
        titleField: "name",
        columns: ["name", "photo"],
        fields: [field("name", "string"), field("photo", "picture")],
      },
      app: {},
      rows: [{ id: 1, name: "First entry", photo: { file: "faq-entry/example.webp" } }],
    }),
  );
  const addresses = elements.filter((e) => e.tag === "img").map((e) => e.src);
  expect(addresses).toEqual([
    "/files/faq-entry/1/photo?v=example",
    "/files/faq-entry/1/photo?v=example",
  ]);
});

/** The words on a phone's cards, one entry for each run of text. */
const said = (node: unknown): string[] => {
  if (Array.isArray(node)) return node.flatMap(said);
  if (typeof node === "string") return [node];
  if (!node || typeof node !== "object") return [];
  const { type, props } = node as Element;
  return typeof type === "function" ? said(type(props)) : said(props.children);
};

test("a card with two dates says which is which, and one date stands alone", async () => {
  const path: string = "../templates/src/kit/ModelTable.tsx";
  const { ModelTable } = (await import(path)) as { ModelTable: (props: Props) => unknown };
  const words = (dates: string[]) =>
    said(
      ModelTable({
        ui: {
          model: "Loan",
          label: "Loan",
          pluralLabel: "Loans",
          titleField: "book",
          columns: ["book", ...dates],
          fields: [field("book", "string"), ...dates.map((name) => field(name, "date"))],
        },
        app: {},
        rows: [{ id: 1, book: "Emma", lentOn: "2026-12-02", dueOn: "2026-12-30" }],
      }),
    ).join("\n");
  expect(words(["lentOn", "dueOn"])).toMatch(/^lentOn .*2026$/m);
  expect(words(["lentOn", "dueOn"])).toMatch(/^dueOn .*2026$/m);
  expect(words(["lentOn"])).not.toMatch(/^lentOn .*2026$/m);
});

/** The classes of every span drawn. */
const spans = (node: unknown): string[] => {
  if (Array.isArray(node)) return node.flatMap(spans);
  if (!node || typeof node !== "object") return [];
  const { type, props } = node as Element;
  if (typeof type === "function") return spans(type(props));
  return [...(type === "span" ? [String(props.className)] : []), ...spans(props.children)];
};

test("a card's tick box, and its place, are left off paper", async () => {
  const path: string = "../templates/src/kit/ModelTable.tsx";
  const { ModelTable } = (await import(path)) as { ModelTable: (props: Props) => unknown };
  const all = spans(
    ModelTable({
      ui: {
        model: "Pet",
        label: "Pet",
        pluralLabel: "Pets",
        titleField: "name",
        columns: ["name"],
        fields: [field("name", "string")],
      },
      app: {},
      rows: [{ id: 1, name: "Rex" }],
      selection: { ids: new Set(), onChange: () => {} },
    }),
  );
  const slots = all.filter((classes) => classes.includes("size-11"));
  expect(slots.length).toBeGreaterThan(0);
  expect(slots.every((classes) => classes.includes("print:hidden"))).toBe(true);
});
