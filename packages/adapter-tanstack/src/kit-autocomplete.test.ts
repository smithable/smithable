// The browser may offer a visitor their own name, e-mail and phone (T5584, WCAG 1.3.5). Each
// component runs on a small stand-in for React, as in kit-keyboard-reader.test.ts.
import { expect, test, vi } from "vitest";

type Props = Record<string, unknown>;
type Element = { type: unknown; props: Props };
type Component = (props: Props) => Element;

vi.mock("react", () => ({
  useState: (initial?: unknown) => [typeof initial === "function" ? initial() : initial, () => {}],
  useRef: (current: unknown) => ({ current }),
  useLayoutEffect: () => {},
  useImperativeHandle: () => {},
  useId: () => "id-",
  useEffect: () => {},
}));
const element = (type: unknown, props: Props) => ({ type, props });
vi.mock("react/jsx-runtime", () => ({ jsx: element, jsxs: element, Fragment: "fragment" }));
vi.mock("react/jsx-dev-runtime", () => ({ jsxDEV: element, Fragment: "fragment" }));
vi.mock("react-dom", () => ({ flushSync: (change: () => unknown) => change() }));
vi.mock("lucide-react", () =>
  Object.fromEntries(
    "Calculator ChevronDown ChevronUp CircleAlert FilePlus FileText ImageIcon ImagePlus Send X"
      .split(" ")
      .map((name) => [name, "svg"]),
  ),
);
vi.mock("@tanstack/react-router", () => ({ useBlocker: () => ({ status: "idle" }) }));
vi.mock("#/components/ui/button", () => ({ Button: "button", buttonVariants: () => "" }));
vi.mock("#/components/ui/card", () => ({ Card: "section" }));
vi.mock("#/components/ui/input", () => ({
  Checkbox: "input",
  Input: "input",
  Label: "label",
  NativeSelect: "select",
  Textarea: "textarea",
}));
vi.mock("#/lib/utils", () => ({ cn: () => "" }));

const all = (node: unknown): Element[] => {
  if (Array.isArray(node)) return node.flatMap(all);
  if (!node || typeof node !== "object") return [];
  const e = node as Element;
  return [e, ...all(e.props?.children)];
};

const kit = async (file: string) =>
  (await import(`../templates/src/kit/${file}.tsx`)) as Record<string, Component>;

/** What each plain input of the form asks the browser to offer, by field. */
async function offered(fields: [string, string][], ownDetails: boolean, titleField = "who") {
  const { ModelForm } = await kit("ModelForm");
  const { FieldInput } = await kit("FieldInput");
  const drawn = (ModelForm as Component)({
    ui: {
      label: "Booking",
      pluralLabel: "Bookings",
      titleField,
      fields: fields.map(([name, kind]) => ({ name, label: name, kind, required: false })),
    },
    app: {},
    schema: {},
    ownDetails,
    submitLabel: "Send",
    onSubmit: vi.fn(),
  });
  return Object.fromEntries(
    all(drawn)
      .filter((e) => e.type === FieldInput)
      .map((e) => {
        const input = (FieldInput as Component)(e.props);
        return [(e.props.field as { name: string }).name, input.props.autoComplete];
      }),
  );
}

const contact: [string, string][] = [
  ["who", "string"],
  ["mail", "email"],
  ["mobile", "phone"],
  ["note", "string"],
];

test("a visitor's form asks for their e-mail, phone and the name their record is called by", async () => {
  expect(await offered(contact, true)).toEqual({
    who: "name",
    mail: "email",
    mobile: "tel",
    note: undefined,
  });
});

test("a form about someone else asks the browser for nothing", async () => {
  expect(Object.values(await offered(contact, false))).toEqual(Array(4).fill(undefined));
});

test("the field a record is called by is no person's name where nothing asks how to reach them", async () => {
  expect(await offered([["subject", "string"]], true, "subject")).toEqual({ subject: undefined });
});

test("the contact form's own name and e-mail are offered", async () => {
  const { ContactOwner } = await kit("ContactOwner");
  const drawn = (ContactOwner as Component)({ recipient: "owner", onSend: vi.fn() });
  const hints = all(drawn)
    .filter((e) => e.type === "input")
    .map((e) => e.props.autoComplete);
  expect(hints).toEqual(["name", "email"]);
});
