// A total over related records is the server's: someone may read a record and not all of its
// lines, so the form keeps the total it was given until an entry the total reads is changed.
import { afterEach, expect, test, vi } from "vitest";

type Props = Record<string, unknown>;
type Element = { type: unknown; props: Props };
const hooks = vi.hoisted(() => ({ values: new Map<number, unknown>(), cursor: 0 }));

vi.mock("react", () => {
  function useState(initial?: unknown) {
    const at = hooks.cursor++;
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
    useRef: (current: unknown) => useState(() => ({ current }))[0],
    useSyncExternalStore: (_: unknown, now: () => unknown) => now(),
    useLayoutEffect: () => {},
    useImperativeHandle: () => {},
    useId: () => "form",
    useEffect: () => {},
  };
});
const element = (type: unknown, props: Props) => ({ type, props });
vi.mock("react/jsx-runtime", () => ({ jsx: element, jsxs: element, Fragment: "fragment" }));
vi.mock("react/jsx-dev-runtime", () => ({ jsxDEV: element, Fragment: "fragment" }));
vi.mock("react-dom", () => ({ flushSync: (change: () => unknown) => change() }));
vi.mock("lucide-react", () =>
  Object.fromEntries(
    "Calculator CircleAlert ChevronLeft ChevronRight ImageIcon X"
      .split(" ")
      .map((name) => [name, "svg"]),
  ),
);
vi.mock("@tanstack/react-router", () => ({ useBlocker: () => ({ status: "idle" }) }));
vi.mock("#/components/ui/button", () => ({ Button: "button" }));
vi.mock("#/components/ui/card", () => ({ Card: "section" }));
vi.mock("#/components/ui/input", () => ({ Input: "input", Label: "label", fieldClassName: "" }));
vi.mock("#/lib/utils", () => ({ cn: () => "" }));
vi.mock("../templates/src/kit/FieldInput", () => ({ FieldInput: "field-input" }));

const all = (node: unknown): Element[] => {
  if (Array.isArray(node)) return node.flatMap(all);
  if (!node || typeof node !== "object") return [];
  const e = node as Element;
  return [e, ...all(e.props?.children)];
};
const text = (node: unknown): string => {
  if (Array.isArray(node)) return node.map(text).join(" ");
  if (node && typeof node === "object") {
    const { type, props } = node as Element;
    // A value written in the reader's zone is a part of its own, drawn from the app it is given.
    if (typeof type === "function" && typeof props.children === "function")
      return text(type(props));
    return text(props?.children);
  }
  return typeof node === "string" || typeof node === "number" ? String(node) : "";
};

afterEach(() => hooks.values.clear());

/** The form of an order with a discount, or of these fields; the reader is sent one line of 300 out of a total of 900. */
async function form(props: Props & { fields?: [string, string, Props?][] }) {
  const { fields } = props;
  const path: string = "../templates/src/kit/ModelForm.tsx";
  const { ModelForm } = (await import(path)) as { ModelForm: (props: Props) => Element };
  const field = (name: string, kind: string, more: Props = {}) => ({
    name,
    label: name,
    kind,
    required: false,
    get: (row: Props) => row[name],
    ...more,
  });
  const ui = {
    model: "Order",
    label: "Order",
    pluralLabel: "Orders",
    titleField: "note",
    columns: ["note"],
    fields: fields?.map((f) => field(...f)) ?? [
      field("note", "string"),
      field("discount", "int"),
      field("total", "int", { computed: true }),
    ],
    compute: vi.fn((row: Props) =>
      fields
        ? {}
        : {
            total:
              ((row.lines as { amount: number }[] | undefined) ?? []).reduce(
                (s, l) => s + l.amount,
                0,
              ) - Number(row.discount ?? 0),
          },
    ),
  };
  const draw = () => {
    hooks.cursor = 0;
    const drawn = ModelForm({
      ui,
      app: {},
      schema: { safeParse: (data: unknown) => ({ success: true, data }) },
      submitLabel: "Save",
      onSubmit: async () => {},
      ...props,
      initial: props.initial,
    });
    // For someone who only reads, the form is the record's view: a part of its own.
    return typeof drawn.type === "function"
      ? (drawn.type as (props: Props) => Element)(drawn.props)
      : drawn;
  };
  return {
    draw,
    /** How many times one drawing of the form works the formulas out. */
    computes: () => {
      ui.compute.mockClear();
      draw();
      return ui.compute.mock.calls.length;
    },
    total: () => text(all(draw()).find((e) => e.props.id === "formfield-total")).trim(),
    enter: (name: string, value: string) => {
      const input = all(draw()).find(
        (e) => e.type === "field-input" && (e.props.field as { name: string }).name === name,
      );
      if (!input) throw new Error(`no input for ${name}`);
      (input.props.onChange as (value: string) => void)(value);
    },
    save: async () => {
      const save = all(draw()).find((e) => e.type === "form");
      if (!save) throw new Error("no form");
      await (save.props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() {} });
    },
  };
}

const order = { id: 1, note: "a", discount: 0, total: 900, lines: [{ amount: 300 }] };

test("someone who only reads sees the server's total", async () => {
  const { draw } = await form({ initial: order, readOnly: true });
  expect(text(draw())).toContain("900");
});

test("the read-only form uses the generated file prefix for photos and documents", async () => {
  const { draw } = await form({
    readOnly: true,
    pictures: "aside",
    initial: {
      id: 1,
      name: "First entry",
      photo: { file: "faq-entry/example.webp" },
      guide: { file: "faq-entry/guide.pdf", name: "Guide", size: 12 },
    },
    ui: {
      model: "FAQEntry",
      filesPath: "/files/faq-entry",
      titleField: "name",
      fields: [
        { name: "name", label: "Name", kind: "string" },
        { name: "photo", label: "Photo", kind: "picture" },
        { name: "guide", label: "Guide", kind: "file" },
      ],
    },
  });
  const elements = all(draw());
  const gallery = elements.find((e) => Array.isArray(e.props.pictures));
  expect(gallery?.props.pictures).toMatchObject([{ src: "/files/faq-entry/1/photo?v=example" }]);
  const guide = elements.find((e) => e.props["data-field"] === "guide");
  const zone = all(guide).find((e) => typeof e.props.children === "function");
  const render = zone?.props.children;
  if (typeof render !== "function") throw new Error("The document field has no rendered value");
  const value = render({});
  expect(all(value).find((e) => e.type === "a")?.props.href).toBe(
    "/files/faq-entry/1/guide?v=guide",
  );
});

test("the form keeps the server's total until an entry it reads is changed", async () => {
  const { total, enter } = await form({ initial: order });
  expect(total()).toContain("900");
  enter("note", "b");
  expect(total()).toContain("900");
  enter("discount", "50");
  expect(total()).toContain("250");
  enter("discount", "0");
  expect(total()).toContain("900");
});

test("a saved change is worked out until the record comes back with the server's total", async () => {
  const props = { initial: order };
  const { total, enter, save } = await form(props);
  enter("discount", "50");
  await save();
  // The record given is still the old one: its total is not the answer to what was saved.
  expect(total()).toContain("250");
  props.initial = { ...order, discount: 50, total: 850 };
  expect(total()).toContain("850");
});

test("an empty total the server sent stays empty", async () => {
  const { total } = await form({ initial: { ...order, total: null } });
  expect(total()).not.toContain("300");
});

test("a new record is worked out from what is entered", async () => {
  const { total, enter } = await form({});
  enter("discount", "5");
  expect(total()).toContain("−5");
});

test("the formulas are worked out once when no computed value was sent to keep", async () => {
  const created = await form({});
  expect(created.computes()).toBe(1);
  created.enter("discount", "5");
  expect(created.computes()).toBe(1);
  hooks.values.clear();
  const preset = await form({ preset: { discount: 5 } });
  expect(preset.computes()).toBe(1);
  hooks.values.clear();
  const { total: _, ...without } = order;
  expect((await form({ initial: without })).computes()).toBe(1);
  hooks.values.clear();
  // The server's total is compared with what the record as given works out to.
  expect((await form({ initial: order })).computes()).toBe(2);
});

/** A task with a foreman, whom this person may not choose: the form leaves the field out. */
const task = async (props: Props) => {
  const onSubmit = vi.fn(async () => {});
  const drawn = await form({
    fields: [
      ["title", "string", { required: true }],
      ["foremanId", "user", { label: "Foreman", required: true }],
    ],
    options: { foremanId: null },
    schema: {
      safeParse: (data: { foremanId?: number }) =>
        data.foremanId
          ? { success: true, data }
          : { success: false, error: { issues: [{ code: "invalid_type", path: ["foremanId"] }] } },
    },
    onSubmit,
    ...props,
  });
  return { ...drawn, onSubmit };
};

test("a new record that needs a person someone else must choose says so, and is not sent", async () => {
  const { draw, enter, save, onSubmit } = await task({});
  expect(text(draw())).not.toContain("Foreman");
  enter("title", "Paint the hall");
  await save();
  expect(onSubmit).not.toHaveBeenCalled();
  expect(text(all(draw()).filter((e) => e.props.role === "alert"))).toContain(
    "Foreman must be filled in, and your role may not choose it.",
  );
});

test("a saved record keeps the person its form leaves out", async () => {
  const { draw, enter, save, onSubmit } = await task({
    initial: { id: 1, title: "Paint", foremanId: 7 },
  });
  enter("title", "Paint the hall");
  await save();
  expect(onSubmit).toHaveBeenCalledWith(
    { title: "Paint the hall", foremanId: 7 },
    expect.anything(),
  );
  expect(all(draw()).filter((e) => e.props.role === "alert")).toEqual([]);
});

test("a record whose every field this person sees is locked has nothing to save", async () => {
  const saves = async (locked: boolean) => {
    hooks.values.clear();
    const { draw } = await task({
      fields: [
        ["title", "string", { required: true, ...(locked ? { locked: true } : {}) }],
        ["foremanId", "user", { label: "Foreman", required: true }],
      ],
      initial: { id: 1, title: "Paint", foremanId: 7 },
    });
    return all(draw()).filter((e) => e.type === "button" && e.props.type === "submit").length;
  };
  expect(await saves(false)).toBe(1);
  expect(await saves(true)).toBe(0);
});
