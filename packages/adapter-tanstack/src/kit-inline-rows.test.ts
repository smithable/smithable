import { afterEach, expect, test, vi } from "vitest";

// The kit's list edited in place, drawn whole: every component inside it runs with its own state,
// kept by its place in the tree, and a key goes from the field up through the row as in a browser.
type Props = Record<string, unknown>;
type Element = { type: unknown; props: Props; key?: unknown };
type Drawn = { type: string; props: Props; parent?: Drawn; children: Drawn[] };
const hooks = vi.hoisted(() => ({ values: new Map<string, unknown>(), at: "", cursor: 0 }));

vi.mock("react", () => {
  function useState(initial?: unknown) {
    const at = `${hooks.at}#${hooks.cursor++}`;
    if (!hooks.values.has(at)) {
      hooks.values.set(at, typeof initial === "function" ? initial() : initial);
    }
    return [
      hooks.values.get(at),
      (next: unknown) =>
        hooks.values.set(at, typeof next === "function" ? next(hooks.values.get(at)) : next),
    ];
  }
  return {
    useState,
    useRef: (initial: unknown) => useState(() => ({ current: initial }))[0],
    useSyncExternalStore: (_: unknown, now: () => unknown) => now(),
    useId: () => `${hooks.at}#${hooks.cursor++}`,
    // Only a search on the server has an effect here, and these lists have none.
    useEffect() {},
  };
});

const element = (type: unknown, props: Props, key?: unknown) => ({ type, props, key });
vi.mock("react/jsx-runtime", () => ({ jsx: element, jsxs: element, Fragment: "fragment" }));
vi.mock("react/jsx-dev-runtime", () => ({ jsxDEV: element, Fragment: "fragment" }));
vi.mock("lucide-react", () => ({ ChevronDown: "i", X: "i" }));
vi.mock("#/components/ui/button", () => ({ Button: "button" }));
vi.mock("#/components/ui/input", () => ({
  Checkbox: "input",
  Input: "input",
  NativeSelect: "select",
  Textarea: "textarea",
  fieldClassName: "",
}));
vi.mock("#/components/ui/table", () => ({
  Table: "table",
  TableBody: "tbody",
  TableCell: "td",
  TableHead: "th",
  TableHeader: "thead",
  TableRow: "tr",
}));
vi.mock("#/lib/utils", () => ({ cn: () => "" }));

function drawInto(parent: Drawn, node: unknown, at: string): void {
  if (Array.isArray(node)) {
    node.forEach((child, i) => {
      drawInto(parent, child, `${at}/${(child as Element | null)?.key ?? i}`);
    });
    return;
  }
  if (!node || typeof node !== "object") return;
  const { type, props } = node as Element;
  if (typeof type === "function") {
    hooks.at = at;
    hooks.cursor = 0;
    drawInto(parent, type(props), `${at}/${type.name}`);
    return;
  }
  const drawn: Drawn = { type: String(type), props, parent, children: [] };
  parent.children.push(drawn);
  drawInto(drawn, props.children, `${at}/${String(type)}`);
}

const all = (node: Drawn, filter: (d: Drawn) => boolean): Drawn[] => [
  ...(filter(node) ? [node] : []),
  ...node.children.flatMap((child) => all(child, filter)),
];
function one(node: Drawn, filter: (d: Drawn) => boolean): Drawn {
  const [found, ...more] = all(node, filter);
  if (!found || more.length) throw new Error(`${found ? more.length + 1 : 0} found, not one`);
  return found;
}

/** Enter as a browser gives it: up from the field, then a button's click unless it was prevented. */
function pressEnter(target: Drawn) {
  const event = {
    key: "Enter",
    target: { tagName: target.type.toUpperCase() },
    defaultPrevented: false,
    preventDefault() {
      event.defaultPrevented = true;
    },
  };
  for (let at: Drawn | undefined = target; at; at = at.parent) {
    (at.props.onKeyDown as ((e: unknown) => void) | undefined)?.(event);
  }
  if (target.type === "button" && !event.defaultPrevented) {
    (target.props.onClick as () => void)();
  }
}

afterEach(() => hooks.values.clear());

const quantity = { name: "quantity", label: "Quantity", kind: "int" };
const product = { name: "product", label: "Product", kind: "relation" };
const options = {
  product: [
    { value: 1, label: "Chair" },
    { value: 2, label: "Table" },
  ],
};

async function page(lists = 1) {
  const path: string = "../templates/src/kit/InlineRows.tsx";
  const { InlineRows } = await import(path);
  const create = vi.fn(async () => {});
  const update = vi.fn(async () => {});
  const remove = vi.fn(async () => {});
  const list = {
    ui: { fields: [quantity, product] },
    app: { timeZone: "UTC" },
    rows: [{ id: 7, quantity: 1, product: 1, updatedAt: "then" }],
    fields: ["quantity", "product"],
    label: "line",
    create,
    update,
    remove,
    options,
  };
  const draw = () => {
    const root: Drawn = { type: "main", props: {}, children: [] };
    drawInto(
      root,
      Array.from({ length: lists }, (_, i) => element(InlineRows, list, `list-${i}`)),
      "page",
    );
    return root;
  };
  /** A field of the stored row or of the empty one, as it is now. */
  const field = (part: string, name: string) =>
    one(
      one(
        one(draw(), (d) => d.props["data-part"] === part),
        (d) => d.props["data-field"] === name && d.type === "td",
      ),
      (d) => d.type === "input",
    );
  const type = (part: string, name: string, value: string) =>
    (field(part, name).props.onChange as (e: unknown) => void)({ target: { value } });
  const removeButton = () =>
    one(
      one(draw(), (d) => d.props["data-part"] === "row"),
      (d) => d.type === "button" && d.props["aria-label"] === undefined,
    );
  return { draw, field, type, removeButton, create, update, remove };
}

test("Enter in a field saves the row once, with what was written", async () => {
  const { field, type, update } = await page();
  type("row", "quantity", "3");
  pressEnter(field("row", "quantity"));
  expect(update).toHaveBeenCalledExactlyOnceWith(7, { quantity: 3, product: 1 });
  await vi.waitFor(() => expect(field("row", "quantity").props.value).toBe("3"));
  pressEnter(field("row", "quantity"));
  expect(update).toHaveBeenCalledTimes(1);
});

test.each([
  { part: "row", saved: (p: Awaited<ReturnType<typeof page>>) => p.update, by: [7] },
  { part: "new-row", saved: (p: Awaited<ReturnType<typeof page>>) => p.create, by: [] },
])("a choice picked with Enter is in what the $part saves", async ({ part, saved, by }) => {
  const list = await page();
  list.type(part, "quantity", "3");
  list.type(part, "product", "Tab");
  pressEnter(list.field(part, "product"));
  // The first Enter picks and saves nothing; the row is saved, with the choice, by the next.
  expect(saved(list)).not.toHaveBeenCalled();
  expect(list.field(part, "product").props.value).toBe("Table");
  pressEnter(list.field(part, "product"));
  expect(saved(list)).toHaveBeenCalledExactlyOnceWith(...by, { quantity: 3, product: 2 });
});

test("Enter on the remove button removes the row and saves nothing", async () => {
  const { type, removeButton, update, remove } = await page();
  type("row", "quantity", "3");
  pressEnter(removeButton());
  expect(remove).toHaveBeenCalledExactlyOnceWith(7);
  expect(update).not.toHaveBeenCalled();
});

test("two lists on a page share no id, and each label leads to the field in its own cell", async () => {
  const { draw } = await page(2);
  const root = draw();
  const ids = all(root, (d) => d.props.id !== undefined).map((d) => d.props.id);
  expect(new Set(ids).size).toBe(ids.length);
  const labels = all(root, (d) => d.type === "label");
  // Two lists, each with a stored row and an empty one, of two fields.
  expect(labels).toHaveLength(8);
  for (const label of labels) {
    const cell = label.parent as Drawn;
    expect(one(cell, (d) => d.type === "input").props.id).toBe(label.props.htmlFor);
  }
});
