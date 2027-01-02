// The sentences a person reads before something is lost, or when nobody gets in (T5701): each is
// caused by drawing the kit's own component, with stand-ins for React and the parts around it.
import { afterEach, expect, test, vi } from "vitest";

type Props = Record<string, unknown>;
type Element = { type: unknown; props: Props };
type Component = (props: Props) => Element;

const hooks = vi.hoisted(() => ({ values: [] as unknown[], at: 0 }));
vi.mock("react", () => {
  function useState(initial?: unknown) {
    const at = hooks.at++;
    if (!(at in hooks.values))
      hooks.values[at] = typeof initial === "function" ? initial() : initial;
    const set = (next: unknown) => {
      hooks.values[at] = typeof next === "function" ? next(hooks.values[at]) : next;
    };
    return [hooks.values[at], set];
  }
  return {
    useState,
    useRef: (current: unknown) => useState(() => ({ current }))[0],
    useId: () => "id",
    // At the first drawing only: nothing here changes what an effect waits for.
    useEffect(effect: () => unknown) {
      const at = hooks.at++;
      if (at in hooks.values) return;
      hooks.values[at] = true;
      effect();
    },
  };
});
const element = (type: unknown, props: Props) => ({ type, props });
vi.mock("react-dom", () => ({ flushSync: (change: () => unknown) => change() }));
vi.mock("react/jsx-runtime", () => ({ jsx: element, jsxs: element, Fragment: "fragment" }));
vi.mock("react/jsx-dev-runtime", () => ({ jsxDEV: element, Fragment: "fragment" }));
vi.mock("#/components/ui/button", () => ({ Button: "button" }));
vi.mock("#/components/ui/card", () => ({ Card: "section" }));
vi.mock("#/components/ui/input", () => ({ Input: "input", Label: "label" }));
vi.mock("#/lib/utils", () => ({ cn: (...names: unknown[]) => names.filter(Boolean).join(" ") }));
vi.mock("../templates/src/kit/ModelTable.tsx", () => ({ ModelTable: "table" }));
vi.mock("../templates/src/kit/Overflow.tsx", () => ({ RowName: "row-name" }));
vi.mock("../templates/src/kit/SelectionBar.tsx", () => ({ SelectionBar: "nav" }));

afterEach(() => {
  hooks.values.length = 0;
  vi.unstubAllGlobals();
});

const kit = async (file: string) =>
  (await import(`../templates/src/kit/${file}.tsx`)) as Record<string, Component>;
function draw(component: unknown, props: Props) {
  hooks.at = 0;
  return (component as Component)(props);
}
const matching = (node: unknown, filter: (e: Element) => boolean): Element[] => {
  if (Array.isArray(node)) return node.flatMap((child) => matching(child, filter));
  if (!node || typeof node !== "object") return [];
  const e = node as Element;
  return [...(filter(e) ? [e] : []), ...matching(e.props?.children, filter)];
};
const texts = (node: unknown, type: string) =>
  matching(node, (e) => e.type === type).map((e) => e.props.children);

test.each([
  [1, "Remove the record in the trash for good? This cannot be undone."],
  [3, "Remove all 3 in the trash for good? This cannot be undone."],
])("emptying a trash of %i asks first, and says it cannot be undone", async (count, said) => {
  const { TrashTable } = await kit("Trash");
  const { ConfirmDialog } = await kit("ConfirmDialog");
  const drawn = draw(TrashTable, {
    ui: { label: "Customer", pluralLabel: "Customers", columns: [], fields: [] },
    app: {},
    rows: Array.from({ length: count }, (_, i) => ({ id: i + 1 })),
  });
  const [asked] = matching(drawn, (e) => e.type === ConfirmDialog);
  expect(asked?.props.title).toBe(said);
});

test("a record in use that cannot go with what uses it says why it stays", async () => {
  const { TogetherDialog, inUseFacts } = (await kit("Together")) as unknown as {
    TogetherDialog: Component;
    inUseFacts: (error: unknown) => object;
  };
  // As the server refuses the delete.
  const refused = new Error(
    `in-use:${JSON.stringify({
      id: 1,
      title: "Acme",
      model: "Client",
      label: "Client",
      with: [{ model: "Invoice", label: "Invoice", plural: "Invoices", depth: 1, count: 2 }],
      loose: [],
      missing: [],
      together: false,
    })}`,
  );
  const drawn = draw(TogetherDialog, {
    facts: inUseFacts(refused),
    what: "“Acme”",
    rootLabel: "Client",
  });
  expect(texts(drawn.props.heading, "h2")).toEqual([
    "“Acme” is used by 2 invoices, so it cannot be deleted.",
  ]);
});

const kept = "Arctic Outdoor Co keeps its values; 3 orders move to it, and ";
test.each([
  ["trash", [], `${kept}Arctic Outdoor goes to the trash.`],
  ["gone", [], `${kept}Arctic Outdoor is deleted for good.`],
  ["some", [], `${kept}those of Arctic Outdoor you may delete go to the trash, the rest stay.`],
  ["stays", [], `${kept}Arctic Outdoor stays, since you may not delete it.`],
  [
    "gone",
    ["phone"],
    "Arctic Outdoor Co keeps its values and takes phone from Arctic Outdoor; 3 orders move to it, and Arctic Outdoor is deleted for good.",
  ],
])("a merge says before it what goes where (%s, taking %j)", async (goes, taken, said) => {
  const { MergeDialog } = await kit("MergeDialog");
  const preview = vi.fn().mockResolvedValue({
    records: [{ id: 1 }, { id: 2 }],
    titles: ["Arctic Outdoor Co", "Arctic Outdoor"],
    asked: [],
    refs: {},
    taken,
    moves: [{ model: "Order", label: "Order", plural: "Orders", count: 3 }],
    goes,
    emptied: [],
    removable: false,
    refused: null,
  });
  const props = {
    label: "Merge",
    ui: { label: "Customer", fields: [] },
    app: {},
    sides: [
      { id: 1, title: "Arctic Outdoor Co" },
      { id: 2, title: "Arctic Outdoor" },
    ],
    into: "chosen",
    preview,
  };
  const sentence = () =>
    matching(draw(MergeDialog, props), (e) => e.props.role === "status").map(
      (e) => e.props.children,
    );
  await vi.waitFor(() => expect(sentence()).toEqual([said]));
  expect(preview).toHaveBeenCalledWith([1, 2]);
});

test("a merge distinguishes two records with the same name", async () => {
  const { MergeDialog } = await kit("MergeDialog");
  const preview = vi.fn().mockResolvedValue({
    records: [
      { id: 2, email: "second@example.test" },
      { id: 1, email: "first@example.test" },
    ],
    titles: ["Sam", "Sam"],
    asked: [],
    refs: {},
    taken: [],
    moves: [],
    goes: "trash",
    ownerAddressesLeft: [1],
    emptied: [],
    removable: false,
    refused: null,
  });
  const render = () =>
    draw(MergeDialog, {
      label: "Merge",
      ui: { label: "Person", fields: [{ name: "email", label: "Email", kind: "email" }] },
      app: {},
      sides: [
        { id: 2, title: "Sam" },
        { id: 1, title: "Sam" },
      ],
      into: "chosen",
      preview,
    });
  await vi.waitFor(() => {
    expect(texts(render(), "option")).toEqual([
      "Sam · second@example.test",
      "Sam · first@example.test",
    ]);
  });
  expect(texts(render(), "li")).toContain(
    "The owner address on Sam · first@example.test does not move to the kept record.",
  );
  expect(preview).toHaveBeenCalledWith([2, 1]);
});

test.each([
  [
    "no way to sign in is set up",
    { providers: [] },
    "Signing in is not available right now. Please contact whoever runs Acme.",
  ],
  [
    "codes cannot be mailed",
    { providers: ["email"], codes: false, onSendCode: vi.fn(), onCode: vi.fn() },
    "Signing in by email is not available yet: Acme cannot send mail. Please contact whoever runs it.",
  ],
])("the sign-in page says who to ask when %s", async (_, props, said) => {
  vi.stubGlobal("window", new EventTarget());
  const { SignIn } = await kit("SignIn");
  const drawn = draw(SignIn, { appName: "Acme", missing: [], onProvider: vi.fn(), ...props });
  expect(texts(drawn, "p")).toEqual([said]);
});
