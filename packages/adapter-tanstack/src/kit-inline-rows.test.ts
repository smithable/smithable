import { afterEach, expect, test, vi } from "vitest";

// The kit's list edited in place, drawn whole: every component inside it runs with its own state,
// kept by its place in the tree, and a key goes from the field up through the row as in a browser.
type Props = Record<string, unknown>;
type Element = { type: unknown; props: Props; key?: unknown };
type Drawn = { type: string; props: Props; parent?: Drawn; children: Drawn[] };
type Blocker = {
  withResolver?: boolean;
  shouldBlockFn: () => Promise<boolean>;
  enableBeforeUnload: () => boolean;
};
const hooks = vi.hoisted(() => ({
  values: new Map<string, unknown>(),
  at: "",
  cursor: 0,
  blocker: undefined as Blocker | undefined,
}));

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
    // The Markdown editor's preview.
    lazy: () => "div",
    Suspense: "div",
    useRef: (initial: unknown) => useState(() => ({ current: initial }))[0],
    useSyncExternalStore: (_: unknown, now: () => unknown) => now(),
    useLayoutEffect: () => {},
    useImperativeHandle: () => {},
    useId: () => `${hooks.at}#${hooks.cursor++}`,
    // Run once: what a row or a form does when it is first shown.
    useEffect: (effect: () => unknown) => void useState(effect),
  };
});

const element = (type: unknown, props: Props, key?: unknown) => ({ type, props, key });
vi.mock("react/jsx-runtime", () => ({ jsx: element, jsxs: element, Fragment: "fragment" }));
vi.mock("react/jsx-dev-runtime", () => ({ jsxDEV: element, Fragment: "fragment" }));
vi.mock("react-dom", () => ({ flushSync: (change: () => unknown) => change() }));
vi.mock("lucide-react", () =>
  Object.fromEntries(
    "Calculator ChevronDown ChevronLeft ChevronRight CircleAlert ImageIcon X"
      .split(" ")
      .map((name) => [name, "i"]),
  ),
);
vi.mock("@tanstack/react-router", () => ({
  useBlocker: (blocker: Blocker) => {
    if (blocker.withResolver) hooks.blocker = blocker;
    return { status: "idle" };
  },
}));
vi.mock("#/components/ui/button", () => ({ Button: "button" }));
vi.mock("#/components/ui/card", () => ({ Card: "section" }));
vi.mock("#/components/ui/input", () => ({
  Checkbox: "input",
  Input: "input",
  Label: "label",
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
vi.mock("#/lib/utils", () => ({ cn: (...names: unknown[]) => names.filter(Boolean).join(" ") }));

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

/** What stands under a node, as it reads. */
const text = (node: unknown): string => {
  if (Array.isArray(node)) return node.map(text).join("");
  if (typeof node === "object" && node) return text((node as Element).props?.children);
  return typeof node === "string" || typeof node === "number" ? String(node) : "";
};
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
  /** What the browser would have in focus where Enter was pressed. */
  return event.target;
}

afterEach(() => {
  hooks.values.clear();
  vi.unstubAllGlobals();
});

const get = (name: string) => (row: Props) => row[name];
const quantity = { name: "quantity", label: "Quantity", kind: "int", get: get("quantity") };
const product = { name: "product", label: "Product", kind: "relation", get: get("product") };
const options = {
  product: [
    { value: 1, label: "Chair" },
    { value: 2, label: "Table" },
  ],
};

/** `closed` is the server's answer, as it is at each drawing; `more` are rows after the first. */
async function page(lists = 1, closed?: Record<number, string>, more: object[] = []) {
  const path: string = "../templates/src/kit/InlineRows.tsx";
  const { InlineRows } = await import(path);
  const create = vi.fn(async () => {});
  const update = vi.fn(async () => {});
  const remove = vi.fn(async () => {});
  const list = {
    ui: { fields: [quantity, product] },
    app: { timeZone: "UTC" },
    rows: [{ id: 7, quantity: 1, product: 1, updatedAt: "then" }, ...more],
    closed,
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
  expect(saved(list)).toHaveBeenCalledExactlyOnceWith(
    ...by,
    { quantity: 3, product: 2 },
    // A new row also names its submission (once.ts).
    ...(part === "new-row" ? [expect.anything()] : []),
  );
});

test("Enter on the remove button removes the row and saves nothing", async () => {
  const { type, removeButton, update, remove } = await page();
  type("row", "quantity", "3");
  pressEnter(removeButton());
  expect(remove).toHaveBeenCalledExactlyOnceWith(7);
  expect(update).not.toHaveBeenCalled();
});

test("a row another record closes is read only and says why; the others stay, and it opens again", async () => {
  const why = "Closed while Status is Approved.";
  const closed: Record<number, string> = { 8: why };
  const more = [{ id: 8, quantity: 5, product: 2, updatedAt: "then" }];
  const { draw } = await page(1, closed, more);
  const parts = (part: string) => all(draw(), (d) => d.props["data-part"] === part);
  const inputs = (row?: Drawn) => (row ? all(row, (d) => d.type === "input").length : -1);
  const buttons = (row?: Drawn) =>
    row ? all(row, (d) => d.type === "button" && d.props["aria-label"] === undefined).length : -1;
  const cells = (row?: Drawn) => (row ? all(row, (d) => d.type === "td").length : -1);

  const [open, shut] = parts("row");
  expect(inputs(open)).toBeGreaterThan(0);
  expect(buttons(open)).toBe(1);
  expect([inputs(shut), buttons(shut)]).toEqual([0, 0]);
  // Its columns stand under the others', the empty last one too.
  expect(cells(shut)).toBe(cells(open));
  expect(parts("row-closed").map((d) => text(d.props.children))).toEqual([why]);
  expect(inputs(parts("new-row")[0])).toBeGreaterThan(0);

  delete closed[8];
  expect(parts("row-closed")).toEqual([]);
  expect(parts("row").map(buttons)).toEqual([1, 1]);
  expect(inputs(parts("row")[1])).toBe(inputs(parts("row")[0]));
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

test("a phone number edited in place gets a text's width, not a number's", async () => {
  const path: string = "../templates/src/kit/InlineRows.tsx";
  const { InlineRows } = await import(path);
  const phone = { name: "phone", label: "Phone", kind: "phone", get: get("phone") };
  const root: Drawn = { type: "main", props: {}, children: [] };
  drawInto(
    root,
    element(InlineRows, {
      ui: { fields: [phone] },
      app: { timeZone: "UTC" },
      rows: [{ id: 7, phone: "+358 40 123 4567" }],
      fields: ["phone"],
      label: "contact",
      update: async () => {},
    }),
    "page",
  );
  const cell = one(root, (d) => d.type === "td" && d.props["data-field"] === "phone");
  expect(cell.props.className).toContain("min-w-44");
});

/** An order's page: its form over its lines, and what the server says of a line without a number. */
async function orderPage() {
  const rowsPath: string = "../templates/src/kit/InlineRows.tsx";
  const formPath: string = "../templates/src/kit/ModelForm.tsx";
  const { InlineRows } = await import(rowsPath);
  const { ModelForm } = await import(formPath);
  const focus = vi.fn();
  // Every id asked for here is a control itself, so the focus goes to it and not into it.
  vi.stubGlobal("document", {
    hasFocus: () => true,
    getElementById: (id: string) => ({ matches: () => true, focus: () => focus(id) }),
  });
  const problem = { expected: "number", code: "invalid_type", path: ["values", "quantity"] };
  const save = vi.fn(async (_id: number, values: Props) => {
    const received = values.quantity === null ? "null" : "NaN";
    if (!Number.isFinite(values.quantity))
      throw new Error(
        JSON.stringify([
          { ...problem, message: `Invalid input: expected number, received ${received}` },
        ]),
      );
  });
  const create = vi.fn((values: Props) => save(0, values));
  const onSubmit = vi.fn(async () => {});
  const beside = new Set();
  const app = { timeZone: "UTC" };
  const note = { name: "note", label: "Note", kind: "string", get: (row: Props) => row.note };
  const page = [
    element(ModelForm, {
      ui: { model: "Order", label: "Order", titleField: "note", fields: [note] },
      app,
      schema: { safeParse: (data: unknown) => ({ success: true, data }) },
      initial: { id: 1, note: "a" },
      submitLabel: "Save",
      rows: beside,
      onSubmit,
    }),
    element(InlineRows, {
      ui: { fields: [quantity, product] },
      app,
      rows: [{ id: 7, quantity: 1, product: 1, updatedAt: "then" }],
      fields: ["quantity", "product"],
      label: "line",
      create,
      update: save,
      options,
      beside,
    }),
  ];
  const draw = () => {
    const root: Drawn = { type: "main", props: {}, children: [] };
    drawInto(root, page, "page");
    return root;
  };
  const field = (part: string, name: string) =>
    one(
      one(
        one(draw(), (d) => d.props["data-part"] === part),
        (d) => d.props["data-field"] === name && d.type === "td",
      ),
      (d) => d.type === "input",
    );
  return {
    draw,
    field,
    type: (part: string, name: string, value: string) =>
      (field(part, name).props.onChange as (e: unknown) => void)({ target: { value } }),
    pick(part: string, name: string, value: string) {
      this.type(part, name, value);
      pressEnter(field(part, name));
    },
    leaveRow: (part: string) =>
      (one(draw(), (d) => d.props["data-part"] === part).props.onBlur as (e: unknown) => void)({
        currentTarget: { contains: () => false },
      }),
    alerts: () => all(draw(), (d) => d.props.role === "alert").map((d) => text(d.props.children)),
    submit: () =>
      (one(draw(), (d) => d.type === "form").props.onSubmit as (e: unknown) => Promise<void>)({
        preventDefault() {},
      }),
    held: () => {
      draw();
      return (hooks.blocker as Blocker).shouldBlockFn();
    },
    asksOnClose: () => {
      draw();
      return (hooks.blocker as Blocker).enableBeforeUnload();
    },
    save,
    create,
    onSubmit,
    focus,
  };
}

test.each([
  { part: "row", typed: "abc", says: "Quantity: Enter a whole number" },
  { part: "new-row", typed: "", says: "Quantity: Required" },
])("a $part that cannot be saved is kept, says why and holds the page", async (at) => {
  const page = await orderPage();
  page.type(at.part, "quantity", at.typed);
  if (at.part === "new-row") page.pick(at.part, "product", "Table");
  page.leaveRow(at.part);
  await vi.waitFor(() => expect(page.alerts()).toEqual([at.says]));
  // Only the field to mend is marked, and what was written stands.
  expect(page.field(at.part, "quantity").props["aria-invalid"]).toBe(true);
  expect(page.field(at.part, "product").props["aria-invalid"]).toBeUndefined();
  expect(page.field(at.part, "quantity").props.value).toBe(at.typed);

  await page.submit();
  expect(page.onSubmit).not.toHaveBeenCalled();
  expect(page.alerts()).toContain(at.says);
  expect(page.alerts().join(" ")).toContain("A line on this page is not saved yet.");
  expect(page.focus).toHaveBeenLastCalledWith(page.field(at.part, "quantity").props.id);
  expect(page.asksOnClose()).toBe(true);
  expect(await page.held()).toBe(true);

  // Mended, the line is saved with the form, and the page may be left.
  page.type(at.part, "quantity", "4");
  await page.submit();
  expect(page.onSubmit).toHaveBeenCalledTimes(1);
  expect(page.alerts()).toEqual([]);
  expect(page.asksOnClose()).toBe(false);
  expect(await page.held()).toBe(false);
});

test("a new line whose save got no answer is sent again only by the person", async () => {
  const page = await orderPage();
  page.save.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  page.type("new-row", "quantity", "3");
  page.leaveRow("new-row");
  const said = "No answer came, so it may have gone through. Look before you try again.";
  await vi.waitFor(() => expect(page.alerts()).toEqual([said]));
  // Neither the focus leaving it nor the form's Save adds it once more.
  page.leaveRow("new-row");
  await page.submit();
  expect(page.create).toHaveBeenCalledTimes(1);
  expect(page.onSubmit).not.toHaveBeenCalled();
  pressEnter(page.field("new-row", "quantity"));
  await vi.waitFor(() => expect(page.field("new-row", "quantity").props.value).toBe(""));
  expect(page.create).toHaveBeenCalledTimes(2);
  // Both are the same submission to the server (once.ts); the next line is another.
  page.type("new-row", "quantity", "3");
  page.leaveRow("new-row");
  await vi.waitFor(() => expect(page.create).toHaveBeenCalledTimes(3));
  const [lost, again, next] = page.create.mock.calls.map((call) => (call as unknown[])[1]);
  expect(again).toEqual(lost);
  expect(next).not.toEqual(lost);
});

test("leaving the page waits for a line being saved, and saves it once", async () => {
  const page = await orderPage();
  let done = () => {};
  page.save.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        done = resolve;
      }),
  );
  page.type("row", "quantity", "3");
  page.leaveRow("row");
  const held = page.held();
  done();
  expect(await held).toBe(false);
  expect(page.save).toHaveBeenCalledTimes(1);
});

test("a row's control gets what the form's gets, a refused save's error too", async () => {
  const path: string = "../templates/src/kit/InlineRows.tsx";
  const { InlineRows } = await import(path);
  const given: Props[] = [];
  const input = (props: Props) => {
    given.push({ ...props, place: hooks.at });
    return null;
  };
  const refusal = new Error("not-free:");
  // A refused Enter asks where the focus is.
  vi.stubGlobal("document", { activeElement: null, body: {}, cookie: "" });
  const update = vi.fn(async (): Promise<void> => {
    throw refusal;
  });
  const startsAt = {
    name: "startsAt",
    label: "Starts at",
    kind: "datetime",
    input,
    get: get("startsAt"),
  };
  const list = element(InlineRows, {
    ui: { fields: [quantity, startsAt] },
    app: { timeZone: "UTC" },
    rows: [{ id: 7, quantity: 1, barberId: 3, updatedAt: "then" }],
    fields: ["quantity", "startsAt"],
    label: "visit",
    update,
  });
  const draw = () => {
    given.length = 0;
    drawInto({ type: "main", props: {}, children: [] }, list, "page");
    return given[0] as Props;
  };
  const row = draw();
  // The barber is not a column of this list, and the picker still knows who is booked.
  expect([row.record, (row.values as Props).barberId, row.refused]).toEqual([7, 3, undefined]);
  (row.set as (name: string, value: string) => void)("quantity", "2");
  expect((draw().values as Props).quantity).toBe("2");
  (draw().onChange as (value: string) => void)("2026-10-05T09:00");
  const shown: Drawn = { type: "main", props: {}, children: [] };
  drawInto(shown, list, "page");
  pressEnter(one(shown, (d) => d.props["data-field"] === "quantity" && d.type === "td"));
  await vi.waitFor(() => expect(draw().refused).toBe(refusal));
  // Another time written since is not the one refused, and the control is told which was.
  (draw().onChange as (value: string) => void)("2026-10-05T10:00");
  expect(draw()).toMatchObject({
    value: "2026-10-05T10:00",
    refused: refusal,
    sent: "2026-10-05T09:00",
  });
  // What the row does not save, it does not hold.
  (draw().set as (name: string, value: string) => void)("barberId", "9");
  expect((draw().values as Props).barberId).toBe(3);

  // An empty row under a barber asks for that barber's times, whom its save names.
  hooks.values.clear();
  given.length = 0;
  const under = element(InlineRows, {
    ui: { fields: [startsAt] },
    app: { timeZone: "UTC" },
    rows: [],
    fields: ["startsAt"],
    label: "visit",
    create: update,
    under: { barberId: "5" },
  });
  const empty = () => {
    given.length = 0;
    const main: Drawn = { type: "main", props: {}, children: [] };
    drawInto(main, under, "page");
    return { main, control: given[0] as Props };
  };
  expect((empty().control.values as Props).barberId).toBe("5");
  // Refused as not free, it still asks for the same barber's times.
  (empty().control.onChange as (value: string) => void)("2026-10-05T09:00");
  pressEnter(one(empty().main, (d) => d.props["data-field"] === "startsAt" && d.type === "td"));
  await vi.waitFor(() => expect(empty().control.refused).toBe(refusal));
  expect((empty().control.values as Props).barberId).toBe("5");
  // Once a save goes through, the refused time may be written again without it.
  update.mockImplementationOnce(async () => {});
  (empty().control.onChange as (value: string) => void)("2026-10-05T11:00");
  pressEnter(one(empty().main, (d) => d.props["data-field"] === "startsAt" && d.type === "td"));
  await vi.waitFor(() => expect(empty().control.value).toBe(""));
  // The control is a new one, which looks for free times again.
  expect(
    all(empty().main, (d) => d.props["data-field"] === "startsAt" && d.type === "td"),
  ).toHaveLength(1);
  // In a new place among the hooks, so with none of the state of before.
  expect(given.at(-1)?.place).toContain("/1/");
  (empty().control.onChange as (value: string) => void)("2026-10-05T09:00");
  expect(empty().control.refused).toBeUndefined();
});

/** A line whose note is Markdown, in Preview, with a document that finds what is drawn. */
async function notePage() {
  const rowsPath: string = "../templates/src/kit/InlineRows.tsx";
  const editorPath: string = "../templates/src/kit/Markdown.tsx";
  const { InlineRows } = await import(rowsPath);
  const { MarkdownEditor } = await import(editorPath);
  const note = { name: "note", label: "Note", kind: "string", input: MarkdownEditor };
  const update = vi.fn(async (): Promise<void> => {});
  const list = element(InlineRows, {
    ui: {
      fields: [quantity, { ...note, get: get("note") }],
    },
    app: { timeZone: "UTC" },
    rows: [{ id: 7, quantity: 1, note: "a", updatedAt: "then" }],
    fields: ["quantity", "note"],
    label: "line",
    update,
  });
  const draw = () => {
    const root: Drawn = { type: "main", props: {}, children: [] };
    drawInto(root, list, "page");
    return root;
  };
  const cell = (name: string) =>
    one(draw(), (d) => d.props["data-field"] === name && d.type === "td");
  const focus = vi.fn();
  const found = (filter: (d: Drawn) => boolean) => all(draw(), filter)[0];
  const document = {
    body: {},
    activeElement: {} as unknown,
    hasFocus: () => true,
    getElementById: (id: string) =>
      found((d) => d.props.id === id && d.type !== "label")
        ? { matches: () => true, focus: () => focus(id) }
        : null,
    querySelector: (selector: string) => {
      const button = found((d) => `[data-writes="${d.props["data-writes"]}"]` === selector);
      return button ? { click: button.props.onClick as () => void } : null;
    },
  };
  vi.stubGlobal("document", document);
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => run());
  const preview = one(cell("note"), (d) => d.type === "button" && text(d) === "Preview");
  (preview.props.onClick as () => void)();
  const quantityField = () => one(cell("quantity"), (d) => d.type === "input");
  (quantityField().props.onChange as (e: unknown) => void)({ target: { value: "2" } });
  const refusal = new Error(
    JSON.stringify([
      { expected: "string", code: "invalid_type", path: ["values", "note"], message: "Required" },
    ]),
  );
  return {
    update,
    refusal,
    document,
    focus,
    enter: () => pressEnter(quantityField()),
    writes: () => all(cell("note"), (d) => d.type === "textarea"),
    alerts: () => all(draw(), (d) => d.props.role === "alert"),
  };
}

test.each(["the field", "the body"])(
  "a save refused after Enter takes the person from %s to the refused field",
  async (where) => {
    const page = await notePage();
    page.update.mockRejectedValueOnce(page.refusal);
    expect(page.writes()).toEqual([]);
    const at = page.enter();
    page.document.activeElement = where === "the field" ? at : page.document.body;
    await vi.waitFor(() => expect(page.focus).toHaveBeenCalledTimes(1));
    expect(page.focus).toHaveBeenCalledWith(page.writes()[0]?.props.id);
  },
);

test("a refusal after the person has moved on leaves the focus where it is", async () => {
  const page = await notePage();
  let refuse = () => {};
  page.update.mockImplementationOnce(
    () =>
      new Promise<void>((_, reject) => {
        refuse = () => reject(page.refusal);
      }),
  );
  page.document.activeElement = page.enter();
  page.document.activeElement = {};
  refuse();
  await vi.waitFor(() => expect(page.alerts()).toHaveLength(1));
  expect(page.focus).not.toHaveBeenCalled();
  expect(page.writes()).toEqual([]);
});

test("the focus moved on before the refused field's frame stays where it is", async () => {
  const page = await notePage();
  const frames: (() => void)[] = [];
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => frames.push(run));
  page.update.mockRejectedValueOnce(page.refusal);
  page.document.activeElement = page.enter();
  await vi.waitFor(() => expect(frames).toHaveLength(1));
  page.document.activeElement = {};
  frames[0]?.();
  expect(page.writes()).toHaveLength(1);
  expect(page.focus).not.toHaveBeenCalled();
});

test("a refused save moves no focus to a field in an app the person is not in", async () => {
  const page = await notePage();
  page.document.hasFocus = () => false;
  page.update.mockRejectedValueOnce(
    new Error(
      JSON.stringify([
        { expected: "number", code: "invalid_type", path: ["values", "quantity"], message: "" },
      ]),
    ),
  );
  // A frame the person has left keeps the field as its active element.
  page.document.activeElement = page.enter();
  await vi.waitFor(() => expect(page.alerts()).toHaveLength(1));
  await new Promise((done) => setTimeout(done));
  expect(page.focus).not.toHaveBeenCalled();
});

test("a save that goes through on Enter moves no focus", async () => {
  const page = await notePage();
  page.document.activeElement = page.enter();
  await vi.waitFor(() => expect(page.update).toHaveBeenCalledTimes(1));
  await new Promise((done) => setTimeout(done));
  expect(page.focus).not.toHaveBeenCalled();
  expect(page.writes()).toEqual([]);
});
