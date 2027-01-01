import { type AuthIR, type SpecIR, validateAuth, validateSpec } from "@smithable/core";
import { expect, test, vi } from "vitest";
import { generateApp } from "./generate.js";
import { TEMPLATES } from "./templates.gen.js";

type Props = Record<string, unknown>;
type Element = { type: unknown; props: Props };
const element = (type: unknown, props: Props) => ({ type, props });
vi.mock("react", () => ({
  createContext: (value: unknown) => ({ value }),
  useContext: (context: { value: unknown }) => context.value,
  useState: (initial: unknown) => [typeof initial === "function" ? initial() : initial, vi.fn()],
  useRef: (initial: unknown) => ({ current: initial }),
  useSyncExternalStore: (_: unknown, now: () => unknown) => now(),
  useLayoutEffect: () => {},
  useImperativeHandle: () => {},
  useId: () => "id",
  useEffect: vi.fn(),
}));
vi.mock("react/jsx-runtime", () => ({ jsx: element, jsxs: element, Fragment: "fragment" }));
vi.mock("react/jsx-dev-runtime", () => ({ jsxDEV: element, Fragment: "fragment" }));
vi.mock("react-dom", () => ({ flushSync: (change: () => unknown) => change() }));
vi.mock("@tanstack/react-router", () => ({ useBlocker: () => ({ status: "idle" }) }));
vi.mock("lucide-react", () => ({ Calculator: "i", CircleAlert: "i", X: "i" }));
vi.mock("#/lib/utils", () => ({ cn: (...names: unknown[]) => names.filter(Boolean).join(" ") }));
vi.mock("#/components/ui/button", () => ({ Button: "button", buttonVariants: () => "" }));
vi.mock("#/components/ui/card", () => ({ Card: "card" }));
vi.mock("#/components/ui/input", () => ({ Label: "label", Input: "input" }));

const LANDING = "src/kit/Landing.tsx";
const PICTURE = "src/kit/LandingPicture.tsx";
const parts = Object.keys(TEMPLATES).filter((path) => /^src\/kit\/Landing\w+\.tsx$/.test(path));

const app = (pages: string) => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1\napp: { name: Shop }\nmodels:\n  Item: { fields: { name: string! } }\npages:\n${pages}`,
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1\nsignIn: none\npublic: { pages: [${ir.pages.map((page) => page.id).join(", ")}] }\n`,
    },
    ir,
  ).auth as AuthIR;
  return generateApp(ir, { smithableVersion: "0.0.0", auth }).map(({ path }) => path);
};

test("an app with a landing page has every part of it, one without has none", () => {
  expect(parts).toHaveLength(14);
  const has = app("  home: { route: /, landing: { hero: } }\n");
  // The picture beside a records section or behind it comes with such a picture.
  for (const path of [LANDING, ...parts.filter((part) => part !== PICTURE)])
    expect(has, path).toContain(path);
  expect(has).not.toContain(PICTURE);
  const none = app("  items: { crud: Item }\n");
  expect(none.filter((path) => path.startsWith("src/kit/Landing"))).toEqual([]);
  expect(none).toContain("src/kit/RecordView.tsx");
});

test("the landing kit is still taken from one address, with the names it had", () => {
  const names = [...(TEMPLATES[LANDING] ?? "").matchAll(/export \{([^}]*)\} from "\.\/(\w+)";/g)]
    .flatMap(([, list = "", file]) =>
      list
        .split(",")
        .map((name) => name.trim())
        .filter(Boolean)
        .map((name) => ({ name, file })),
    )
    .map(({ name, file }) => {
      const plain = name.replace(/^type /, "");
      const kind = name === plain ? "function" : "(?:interface|type)";
      expect(TEMPLATES[`src/kit/${file}.tsx`], name).toMatch(
        new RegExp(`^export ${kind} ${plain}\\b`, "m"),
      );
      return plain;
    });
  expect(names.sort()).toEqual([
    "Band",
    "CallToAction",
    "Contact",
    "Faq",
    "Features",
    "Gallery",
    "Hero",
    "LandingFooter",
    "LandingGroup",
    "LandingImage",
    "LandingLayout",
    "LandingLink",
    "LandingShortcut",
    "LandingSite",
    "MediaText",
    "Pricing",
    "RecordCards",
    "Section",
    "SectionPresentation",
    "Testimonials",
    "TextSection",
  ]);
});

test("a section takes the shared parts and never the frame, nor the frame a section", () => {
  for (const path of parts) {
    const from = [...(TEMPLATES[path] ?? "").matchAll(/from "\.\/(Landing\w*)";/g)].map(
      ([, file]) => file,
    );
    const shared =
      path === "src/kit/LandingSection.tsx"
        ? ["LandingPicture"]
        : path === "src/kit/LandingRecordCards.tsx"
          ? ["LandingPicture", "LandingSection"]
          : ["LandingSection"];
    expect(from, path).toEqual(shared);
  }
});

const all = (node: unknown): Element[] => {
  if (Array.isArray(node)) return node.flatMap(all);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const e = node as Element;
  return [e, ...all(e.props.children)];
};

test("a form for someone who only reads draws the record's view, a visitor's without empty fields", async () => {
  const formPath: string = "../templates/src/kit/ModelForm.tsx";
  const viewPath: string = "../templates/src/kit/RecordView.tsx";
  const { ModelForm } = (await import(formPath)) as { ModelForm: (props: Props) => Element };
  const { RecordView } = (await import(viewPath)) as { RecordView: (props: Props) => Element };
  const field = (name: string, more: Props = {}) => ({
    name,
    label: name,
    kind: "string",
    required: false,
    ...more,
  });
  const onCancel = vi.fn();
  const draw = (bare: boolean) => {
    const form = ModelForm({
      ui: {
        model: "Item",
        label: "Item",
        pluralLabel: "Items",
        titleField: "name",
        columns: ["name"],
        fields: [field("name"), field("shelf"), field("note"), field("twice", { computed: true })],
        compute: () => ({ twice: "4" }),
      },
      app: { timeZone: "UTC", locale: "en" },
      schema: {},
      initial: { id: 1, name: "Lamp", shelf: "B2", note: "" },
      submitLabel: "Save",
      onSubmit: vi.fn(),
      onCancel,
      readOnly: true,
      bare,
    });
    expect(form.type).toBe(RecordView);
    return RecordView(form.props);
  };
  const shown = (view: Element) =>
    all(view).flatMap((e) => (e.props["data-field"] ? [e.props["data-field"]] : []));
  const view = draw(false);
  expect(view.props["data-part"]).toBe("view");
  // The title is the page's heading already.
  expect(shown(view)).toEqual(["shelf", "note", "twice"]);
  expect(shown(draw(true))).toEqual(["shelf", "twice"]);
  expect(all(view).some((e) => e.type === "form")).toBe(false);
  const [back] = all(view).filter((e) => e.type === "button");
  if (!back) throw new Error("no way back");
  (back.props.onClick as () => void)();
  expect(onCancel).toHaveBeenCalledOnce();
});
