// What someone who works a generated app by its keys, or hears it read, gets from the kit's
// smaller controls (T5176). Each component runs on a small stand-in for React, as in
// kit-feedback.test.ts.
import { afterEach, beforeEach, expect, test, vi } from "vitest";

type Props = Record<string, unknown>;
type Element = { type: unknown; props: Props };
type Component = (props: Props) => Element;
const hooks = vi.hoisted(() => ({
  values: new Map<number, unknown>(),
  effects: new Map<number, unknown[]>(),
  pending: [] as (() => void)[],
  cursor: 0,
  invalidate: vi.fn(),
}));

vi.mock("react", () => {
  function useState(initial?: unknown) {
    const at = hooks.cursor++;
    if (!hooks.values.has(at))
      hooks.values.set(at, typeof initial === "function" ? initial() : initial);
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
    useId: () => `id${hooks.cursor++}-`,
    lazy: () => "lazy",
    useEffect(effect: () => void, deps: unknown[]) {
      const at = hooks.cursor++;
      const before = hooks.effects.get(at);
      if (before && deps.every((value, i) => Object.is(value, before[i]))) return;
      hooks.effects.set(at, deps);
      hooks.pending.push(effect);
    },
  };
});
const element = (type: unknown, props: Props) => ({ type, props });
vi.mock("react/jsx-runtime", () => ({ jsx: element, jsxs: element, Fragment: "fragment" }));
vi.mock("react/jsx-dev-runtime", () => ({ jsxDEV: element, Fragment: "fragment" }));
vi.mock("react-dom", () => ({ flushSync: (change: () => unknown) => change() }));
vi.mock("lucide-react", () =>
  Object.fromEntries(
    "Calculator ChevronDown ChevronLeft ChevronRight ChevronUp CircleAlert CircleCheck FilePlus FileText ImageIcon ImagePlus X"
      .split(" ")
      .map((name) => [name, "svg"]),
  ),
);
vi.mock("@tanstack/react-router", () => ({
  useBlocker: () => ({ status: "idle" }),
  useRouter: () => ({ invalidate: hooks.invalidate }),
}));
vi.mock("#/components/ui/button", () => ({ Button: "button", buttonVariants: () => "" }));
vi.mock("#/components/ui/card", () => ({ Card: "section" }));
vi.mock("#/components/ui/input", () => ({
  Checkbox: "input",
  Input: "input",
  Label: "label",
  NativeSelect: "select",
  Textarea: "textarea",
  fieldClassName: "",
}));
vi.mock("#/lib/utils", () => ({ cn: () => "" }));
vi.mock("../templates/src/kit/AppLink", () => ({ AppLink: "a" }));
vi.mock("../templates/src/kit/AppShell", () => ({ PageHeader: "header" }));

/** Every element of what a component drew, those in it that are components of the kit not drawn. */
const all = (node: unknown): Element[] => {
  if (Array.isArray(node)) return node.flatMap(all);
  if (!node || typeof node !== "object") return [];
  const e = node as Element;
  return [e, ...all(e.props?.children)];
};
const text = (node: unknown): string => {
  if (Array.isArray(node)) return node.map(text).join("");
  if (node && typeof node === "object") return text((node as Element).props?.children);
  return typeof node === "string" || typeof node === "number" ? String(node) : "";
};
const buttons = (node: unknown) => all(node).filter((e) => e.type === "button");
const button = (node: unknown, name: string) => {
  const found = buttons(node).find((b) => text(b) === name);
  if (!found) throw new Error(`no button ${name}`);
  return found;
};
const press = (node: unknown, name: string) => (button(node, name).props.onClick as () => void)();

/** As React has it, the refs of what was drawn are set before the effects run. */
function render(component: Component, props: Props, attach?: (node: unknown) => void) {
  hooks.cursor = 0;
  const node = component(props);
  attach?.(node);
  for (const effect of hooks.pending.splice(0)) effect();
  return node;
}

const frames: (() => void)[] = [];
beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (frame: () => void) => frames.push(frame));
});
afterEach(() => {
  hooks.values.clear();
  hooks.effects.clear();
  frames.length = 0;
  vi.unstubAllGlobals();
});

const kit = async (file: string) =>
  (await import(`../templates/src/kit/${file}.tsx`)) as Record<string, Component>;

test("Merge into… goes on from its button, not from a choice in the list", async () => {
  const { MergeButton, MergeDialog } = await kit("MergeDialog");
  const { Dialog } = await kit("Dialog");
  const draw = () =>
    render(MergeButton as Component, {
      label: "Merge",
      mode: "chosen",
      ui: { label: "Customer", fields: [] },
      into: {
        record: { id: 1, title: "Ada" },
        loadOptions: async () => [
          { value: 1, label: "Ada" },
          { value: 2, label: "Bo" },
          { value: 3, label: "Cy" },
        ],
      },
    });
  const picker = { open: true, showModal: vi.fn(), close: vi.fn() };
  const list = () => all(draw()).find((e) => e.type === "select") as Element;
  const choose = (value: string) =>
    (list().props.onChange as (event: unknown) => void)({ target: { value } });
  const merging = () => all(draw()).find((e) => e.type === MergeDialog)?.props.sides;
  const open = async () => {
    const dialog = all(draw()).find((e) => e.type === Dialog) as Element;
    (dialog.props.ref as { current: unknown }).current = picker;
    picker.showModal.mockClear();
    press(draw(), "Merge into…");
    await vi.waitFor(() => expect(picker.showModal).toHaveBeenCalledOnce());
  };

  await open();
  expect(button(draw(), "Next").props.disabled).toBe(true);
  // What an arrow key does in the closed list, twice.
  choose("2");
  choose("3");
  expect(list().props.value).toBe("3");
  expect(merging()).toBeUndefined();
  expect(picker.close).not.toHaveBeenCalled();

  // Opened again, nothing is chosen.
  await open();
  expect(list().props.value).toBe("");
  choose("2");
  expect(button(draw(), "Next").props.disabled).toBe(false);
  press(draw(), "Next");
  expect(picker.close).toHaveBeenCalledOnce();
  expect(merging()).toEqual([
    { id: 2, title: "Bo" },
    { id: 1, title: "Ada" },
  ]);
});

const seats = { name: "seats", label: "Seats", kind: "int", required: false, control: "stepper" };

test("a stepper's buttons are named with their field", async () => {
  const { FieldInput } = await kit("FieldInput");
  const node = render(FieldInput as Component, {
    field: seats,
    id: "f-seats",
    value: "2",
    invalid: false,
    onChange: vi.fn(),
  });
  // The label is the form's own, by the id each form gives it.
  const label: Element = { type: "label", props: { id: "f-seats-label", children: "Seats" } };
  const named = (b: Element) =>
    String(b.props["aria-labelledby"])
      .split(" ")
      .map((id) => {
        const from = [label, ...all(node)].filter((e) => e.props.id === id);
        expect(from).toHaveLength(1);
        return from[0]?.props["aria-label"] ?? text(from[0]);
      })
      .join(" ");
  expect(buttons(node).map(named)).toEqual(["Less Seats", "More Seats"]);
});

test.each(["ModelForm", "InlineRows", "Calculator"])(
  "%s gives each field's label the id a stepper's buttons are named by",
  async (file) => {
    const { TEMPLATES } = await import("./templates.gen.js");
    const source = TEMPLATES[`src/kit/${file}.tsx`] as string;
    const [, id] = /<FieldInput[^>]*?\sid=\{(.+?)\}\n/s.exec(source) ?? [];
    // InlineRows writes the id out, the others keep it in `id`.
    const label = id?.startsWith("`") ? `${id.slice(0, -1)}-label\`` : "`${" + id + "}-label`";
    expect(source).toContain(`id={${label}}`);
  },
);

test.each([
  {
    file: "Reserve",
    component: "Reserve",
    state: { left: 3, max: 8, own: [{ id: 5, name: "Ada" }], canBook: true, signedIn: true },
  },
  { file: "Slots", component: "CancelOwn", state: { can: true, late: false } },
])(
  "$component: the focus follows its button to the question, on the answer that keeps the booking, and back",
  async ({ file, component, state }) => {
    const page = (await kit(file))[component] as Component;
    const props = { id: 1, load: async () => state, book: vi.fn(), cancel: vi.fn() };
    let focused: string | undefined;
    const draw = () => render(page, props);
    let inApp = true;
    vi.stubGlobal("document", { hasFocus: () => inApp });
    // As the browser has it: each button drawn is there for its ref, and then the frame comes.
    const settle = () => {
      const node = render(page, props, (drawn) => {
        for (const b of buttons(drawn)) {
          const ref = b.props.ref as { current: unknown } | ((at: unknown) => void) | undefined;
          const at = { focus: () => (focused = text(b)) };
          if (typeof ref === "function") ref(at);
          else if (ref) ref.current = at;
        }
      });
      for (const frame of frames.splice(0)) frame();
      return node;
    };
    draw();
    await vi.waitFor(() => expect(buttons(draw())).toHaveLength(1));
    // Opening the page moves nothing.
    settle();
    expect(focused).toBeUndefined();

    press(draw(), "Cancel booking");
    expect(buttons(settle()).map(text)).toEqual(["Yes, cancel it", "Keep it"]);
    expect(focused).toBe("Keep it");

    press(draw(), "Keep it");
    expect(buttons(settle()).map(text)).toEqual(["Cancel booking"]);
    expect(focused).toBe("Cancel booking");
    // Gone to the page around a framed app before the frame came: the keyboard stays there.
    inApp = false;
    focused = undefined;
    press(draw(), "Cancel booking");
    settle();
    expect(focused).toBeUndefined();
    expect(props.cancel).not.toHaveBeenCalled();
  },
);

test("with several bookings the question names the one asked about, that one is cancelled, and the page is read anew", async () => {
  const { Reserve } = await kit("Reserve");
  const [ada, bo] = [
    { id: 5, name: "Ada" },
    { id: 9, name: "Bo" },
  ];
  const load = vi.fn().mockResolvedValue({ left: 3, max: 8, own: [ada, bo], signedIn: true });
  const cancel = vi.fn().mockResolvedValue(undefined);
  page();
  const draw = () => render(Reserve as Component, { id: 1, load, cancel });
  draw();
  await vi.waitFor(() => expect(buttons(draw())).toHaveLength(2));
  const second = buttons(draw())[1] as Element;
  (second.props.onClick as () => void)();
  expect(text(draw())).toContain("Cancel the booking “Bo”?");
  // Asked about, not yet done.
  expect(cancel).not.toHaveBeenCalled();
  load.mockResolvedValue({ left: 4, max: 8, own: [ada], signedIn: true });
  press(draw(), "Yes, cancel it");
  await vi.waitFor(() => expect(hooks.invalidate).toHaveBeenCalledOnce());
  expect(cancel.mock.calls).toEqual([[{ data: { id: 9 } }]]);
  expect(buttons(draw()).map(text)).toEqual(["Cancel booking"]);
});

/** A page whose focus is nowhere, and what takes it: each thing drawn with a ref or an id, by what
 * it says. As React has it, a ref is emptied when its element is no longer drawn. */
function page() {
  const body = {};
  type Ref = { current: unknown } | ((at: unknown) => void);
  const byId = new Map<string, unknown>();
  let held: Ref[] = [];
  const set = (ref: Ref, at: unknown) => {
    if (typeof ref === "function") ref(at);
    else ref.current = at;
  };
  const doc = {
    activeElement: body as object,
    body,
    cookie: "",
    hasFocus: () => true,
    getElementById: (id: string) => byId.get(id) ?? null,
  };
  vi.stubGlobal("document", doc);
  const seen: { focused?: string } = {};
  const attach = (node: unknown) => {
    for (const ref of held) set(ref, null);
    held = [];
    byId.clear();
    for (const e of all(node)) {
      const ref = e.props?.ref as Ref | undefined;
      const id = e.props?.id as string | undefined;
      const at = { tabIndex: 0, focus: () => (seen.focused = text(e) || String(e.type)) };
      if (id) byId.set(id, at);
      if (ref) {
        set(ref, at);
        held.push(ref);
      }
    }
  };
  return { doc, seen, attach };
}

/** The frames the browser runs before React has drawn what was just set. */
const early = () => {
  for (const frame of frames.splice(0)) frame();
};

test("a booking's question and its answer take the focus once drawn", async () => {
  const { Reserve } = await kit("Reserve");
  const none = { left: 3, max: 8, own: [] as object[], canBook: true, signedIn: true };
  const own = { ...none, own: [{ id: 5, name: "Ada" }] };
  const load = vi.fn().mockResolvedValue(none);
  const { seen, attach } = page();
  const draw = () =>
    render(Reserve as Component, { id: 1, load, book: vi.fn(), cancel: vi.fn() }, attach);
  draw();
  await vi.waitFor(() => expect(buttons(draw())).toHaveLength(1));
  load.mockResolvedValue(own);
  press(draw(), "Book a place");
  await vi.waitFor(() => expect(hooks.invalidate).toHaveBeenCalled());
  early();
  draw();
  expect(seen.focused).toBe("You're booked");
  press(draw(), "Cancel booking");
  early();
  draw();
  expect(seen.focused).toBe("Keep it");
});

test("a refused booking puts the focus on why", async () => {
  const { Reserve } = await kit("Reserve");
  const state = { left: 3, max: 8, own: [], canBook: true, signedIn: true };
  const load = vi.fn().mockResolvedValue(state);
  const book = vi.fn().mockRejectedValue(new Error("closed"));
  const { seen, attach } = page();
  const draw = () => render(Reserve as Component, { id: 1, load, book, cancel: vi.fn() }, attach);
  draw();
  await vi.waitFor(() => expect(buttons(draw())).toHaveLength(1));
  press(draw(), "Book a place");
  await vi.waitFor(() => expect(hooks.invalidate).toHaveBeenCalled());
  early();
  draw();
  expect(seen.focused).toBe("Booking for this has closed.");
});

const ada = { id: 5, name: "Ada" };
const bo = { id: 9, name: "Bo" };
const places = { left: 3, max: 8, own: [ada], canBook: true, signedIn: true };

/** Cancels the first booking; `after` is what the page reads once that is done or refused. */
async function cancelled({
  before = places,
  after,
  cancel = vi.fn().mockResolvedValue(undefined),
  form,
}: {
  before?: object;
  after: object | Error;
  cancel?: () => Promise<unknown>;
  form?: string;
}) {
  const { Reserve } = await kit("Reserve");
  const load = vi.fn().mockResolvedValue(before);
  const { doc, seen, attach } = page();
  const book = form ? undefined : vi.fn();
  const draw = () => render(Reserve as Component, { id: 1, load, book, form, cancel }, attach);
  draw();
  await vi.waitFor(() => expect(buttons(draw())).not.toHaveLength(0));
  (buttons(draw())[0] as Element & { props: { onClick: () => void } }).props.onClick();
  draw();
  seen.focused = undefined;
  if (after instanceof Error) load.mockRejectedValue(after);
  else load.mockResolvedValue(after);
  hooks.invalidate.mockClear();
  press(draw(), "Yes, cancel it");
  await vi.waitFor(() => expect(hooks.invalidate).toHaveBeenCalled());
  return { doc, seen, draw };
}

/** The move, run once what it goes to is drawn and not by an earlier frame. */
const moved = (seen: { focused?: string }, draw: () => unknown) => {
  early();
  expect(seen.focused).toBeUndefined();
  draw();
  return seen.focused;
};

test("a refused cancelling puts the focus on why", async () => {
  const cancel = vi.fn().mockRejectedValue(new Error("Not now"));
  const { seen, draw } = await cancelled({ after: places, cancel });
  expect(moved(seen, draw)).toBe("Not now");
});

test("a cancelled booking with others left puts the focus on being booked", async () => {
  const before = { ...places, own: [ada, bo] };
  const { seen, draw } = await cancelled({ before, after: { ...places, own: [bo] } });
  expect(moved(seen, draw)).toBe("You're booked");
});

test.each([
  { to: "the Book button", after: {}, form: undefined, focused: "Book a place" },
  { to: "the link to the booking's form", after: {}, form: "/book", focused: "Book a place" },
  {
    to: "the places left",
    after: { canBook: false },
    form: undefined,
    focused: "4 of 8 places left",
  },
])("the last booking cancelled puts the focus on $to", async ({ after, form, focused }) => {
  const none = { ...places, left: 4, own: [], ...after };
  const { seen, draw } = await cancelled({ after: none, form });
  expect(moved(seen, draw)).toBe(focused);
});

test("someone who has moved on while the cancelling ran keeps their place", async () => {
  const { doc, seen, draw } = await cancelled({ after: { ...places, own: [] } });
  doc.activeElement = { matches: () => false, closest: () => null };
  expect(moved(seen, draw)).toBeUndefined();
});

test.each([
  { what: "done", cancel: vi.fn().mockResolvedValue(undefined) },
  { what: "refused", cancel: vi.fn().mockRejectedValue(new Error("Not now")) },
])("a cancelling $what on a page that cannot be read anew moves nothing", async ({ cancel }) => {
  const { seen, draw } = await cancelled({ after: new Error("gone"), cancel });
  expect(moved(seen, draw)).toBeUndefined();
  expect(draw()).toBeNull();
});

/** The one file waiting on the review page, drawn by itself. */
async function waiting(onDecide: () => Promise<unknown>) {
  const { Review } = await kit("Review");
  const item = { id: 1, label: "Item", title: "Lamp", fieldLabel: "Photo", kind: "file" };
  const node = render(Review as Component, {
    app: {},
    waiting: [{ ...item, sender: "Ada", sentAt: "2026-03-01T10:00:00.000Z" }],
    decided: [],
    fileUrl: () => "/file",
    onDecide,
  });
  const one = all(node).find((e) => typeof e.type === "function") as Element;
  hooks.values.clear();
  const { seen, attach } = page();
  return { seen, draw: () => render(one.type as Component, one.props, attach) };
}

test("the first Reject puts the focus in the reason's field, and Cancel puts it back", async () => {
  const { seen, draw } = await waiting(vi.fn());
  draw();
  expect(seen.focused).toBeUndefined();
  press(draw(), "Reject");
  draw();
  expect(seen.focused).toBe("textarea");
  press(draw(), "Cancel");
  draw();
  expect(seen.focused).toBe("Reject");
});

/** The sign-in card on a page of its own, and the submit of the form it shows. */
async function signIn(onSendCode: () => Promise<unknown>) {
  vi.stubGlobal("window", new EventTarget());
  const { SignIn } = await kit("SignIn");
  const { doc, seen, attach } = page();
  const invitation = { email: "ada@example.com", role: "member" };
  const props = { appName: "Example", providers: ["email"], missing: [], codes: true, invitation };
  const draw = () => render(SignIn as Component, { ...props, onSendCode, onCode: vi.fn() }, attach);
  const send = () => {
    const form = all(draw()).find((e) => e.props["data-part"] === "email") as Element;
    return (form.props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault() {} });
  };
  const step = () => all(draw()).find((e) => e.type === "form")?.props["data-part"];
  return { doc, seen, draw, send, step };
}

test("signing in, the code's field takes the focus once drawn, and the address on the way back", async () => {
  const { seen, draw, send, step } = await signIn(vi.fn().mockResolvedValue(undefined));
  draw();
  expect(seen.focused).toBeUndefined();
  await send();
  early();
  expect(seen.focused).toBeUndefined();
  expect(step()).toBe("code");
  expect(seen.focused).toBe("input");
  seen.focused = undefined;
  press(draw(), "Use another address");
  expect(step()).toBe("email");
  expect(seen.focused).toBe("input");
});

test("someone who has moved on while the code was sent, or whose code was not sent, keeps their place", async () => {
  const moved = await signIn(vi.fn().mockResolvedValue(undefined));
  moved.doc.activeElement = { matches: () => false, closest: () => null };
  await moved.send();
  expect(moved.step()).toBe("code");
  expect(moved.seen.focused).toBeUndefined();
  hooks.values.clear();
  hooks.effects.clear();
  const refused = await signIn(vi.fn().mockRejectedValue(new Error("Not now")));
  await refused.send();
  expect(refused.step()).toBe("email");
  expect(refused.seen.focused).toBeUndefined();
});

test("a refused decision says why and puts the focus there", async () => {
  const onDecide = vi.fn().mockRejectedValueOnce(new Error("Not now")).mockResolvedValue(undefined);
  const { seen, draw } = await waiting(onDecide);
  const alerts = () => all(draw()).filter((e) => e.props.role === "alert");
  press(draw(), "Approve");
  await vi.waitFor(() => expect(button(draw(), "Approve").props.disabled).toBe(false));
  expect(alerts().map(text)).toEqual(["Not now"]);
  expect(seen.focused).toBe("Not now");
  press(draw(), "Approve");
  await vi.waitFor(() => expect(button(draw(), "Approve").props.disabled).toBe(false));
  expect(alerts()).toEqual([]);
});

test("the form tells a screen reader which fields are required, as things stand", async () => {
  const { ModelForm } = await kit("ModelForm");
  const { FieldInput } = await kit("FieldInput");
  const field = (name: string, kind: string, more: Props = {}) => ({
    name,
    label: name,
    kind,
    required: true,
    ...more,
  });
  const draw = () =>
    render(ModelForm as Component, {
      ui: {
        label: "Booking",
        pluralLabel: "Bookings",
        titleField: "name",
        fields: [
          field("name", "string"),
          field("note", "string", { required: false }),
          field("paid", "bool"),
          field("price", "money", { required: false, requiredWhen: { paid: true } }),
          field("photo", "picture", { input: "picture-input" }),
          field("size", "int", { control: "slider", min: 1, max: 9 }),
        ],
      },
      app: {},
      schema: {},
      submitLabel: "Save",
      onSubmit: vi.fn(),
    });
  const input = (name: string) =>
    all(draw()).find(
      (e) => e.type === FieldInput && (e.props.field as { name: string }).name === name,
    ) as Element;
  const told = () =>
    Object.fromEntries(
      all(draw())
        .filter((e) => e.type === "label")
        .map((label) => {
          const name = String(label.props.id).replace(/^.*field-|-label$/g, "");
          return [name, [text(label), input(name).props.required]];
        }),
    );
  // The label, and what the input says of itself. The star stays in the name, as it was.
  expect(told()).toEqual({
    name: ["name *", true],
    note: ["note", false],
    paid: ["paid", false],
    price: ["price", false],
    // A control of several parts and a slider have no such state: the label has the word.
    photo: ["photo * Required", false],
    size: ["size * Required", false],
  });
  (input("paid").props.onChange as (value: boolean) => void)(true);
  expect(told().price).toEqual(["price *", true]);
});

test.each([
  ["a line of text", { kind: "string" }, "input"],
  ["a long text", { kind: "text" }, "textarea"],
  ["an amount", { kind: "money" }, "input"],
  ["a day", { kind: "date" }, "input"],
  ["a stepper", { kind: "int", control: "stepper" }, "input"],
  ["a choice", { kind: "choice", choices: [] }, "select"],
  ["a reference in a list", { kind: "relation", control: "select" }, "select"],
  ["radio buttons", { kind: "choice", control: "radio", choices: [] }, "div"],
  ["a searched reference", { kind: "relation" }, "input"],
])("%s says itself that it is required", async (_, field, type) => {
  const { FieldInput } = await kit("FieldInput");
  const control = (required: boolean) => {
    const drawn = render(FieldInput as Component, {
      field: { name: "it", label: "It", required: false, ...field },
      id: "it",
      value: "",
      invalid: false,
      required,
      options: {},
      onChange: vi.fn(),
    });
    // The parts the kit draws in one of its own components: the radio buttons, the search.
    const whole = [drawn, ...all(drawn)].flatMap((e) => {
      if (typeof e.type !== "function") return [e];
      hooks.values.clear();
      return all(render(e.type as Component, e.props));
    });
    return whole.find((e) => e.props.id === "it") as Element;
  };
  expect(control(true).type).toBe(type);
  expect(control(true).props["aria-required"]).toBe(true);
  expect(control(false).props["aria-required"]).toBeUndefined();
});

test("a reference to a record the person may not read says it is set, never empty", async () => {
  const { FieldInput } = await kit("FieldInput");
  const drawn = (value: string, options: object, control?: string) =>
    render(FieldInput as Component, {
      field: { name: "site", label: "Site", kind: "relation", required: true, control },
      id: "site",
      value,
      invalid: false,
      options,
      onChange: vi.fn(),
    });
  const north = { value: 1, label: "North" };
  const hidden = { value: "7", label: "Set, not shown to you" };
  expect(drawn("7", { site: [north] }).props.options).toEqual([hidden, north]);
  expect(drawn("1", { site: [north] }).props.options).toEqual([north]);
  expect(drawn("", { site: [north] }).props.options).toEqual([north]);
  // Not told what can be chosen, it claims nothing.
  expect(drawn("7", {}).props.options).toEqual([]);
  const select = drawn("7", { site: [north] }, "select");
  expect(
    all(select)
      .filter((e) => e.type === "option")
      .map((e) => e.props.children),
  ).toEqual(["Set, not shown to you", "North"]);
});

/** What a part is called: the text of the parts it is labelled by, the form's own label among them. */
const nameOf = (part: Element, drawn: unknown, label: Element) =>
  String(part.props["aria-labelledby"])
    .split(" ")
    .map((id) => {
      const from = [label, ...all(drawn)].filter((e) => e.props.id === id);
      expect(from).toHaveLength(1);
      return text(from[0]).trim();
    })
    .join(" ");

const stored = (name: string) => ({ file: `f-${name}`, name, type: "pdf", size: 1, alt: "" });
test.each([
  ["FileInput", "FileInput", "", ["Choose a file Contract"]],
  ["FileInput", "FileInput", stored("a"), ["Replace Contract", "Remove Contract"]],
  ["FileInput", "FilesInput", "", ["Add files Contract"]],
  ["FileInput", "FilesInput", [stored("a")], ["Add files Contract"]],
  ["PictureInput", "PictureInput", "", ["Choose a picture Contract"]],
  ["PictureInput", "PictureInput", stored("a"), ["Replace Contract", "Remove Contract"]],
  ["PictureInput", "PicturesInput", "", ["Choose pictures Contract"]],
  ["PictureInput", "PicturesInput", [stored("a")], ["Add pictures Contract"]],
  ["SoundInput", "bindSound", "", ["Choose a sound Contract"]],
  ["SoundInput", "bindSound", stored("a"), ["Replace Contract", "Remove Contract"]],
])("%s: %s's button is the field, named with its label (%j)", async (file, part, value, names) => {
  const props = {
    id: "f-it",
    name: "it",
    model: "job",
    field: "it",
    max: 2,
    value: value && JSON.stringify(value),
    "aria-describedby": "f-it-help f-it-error",
    onChange: vi.fn(),
  };
  const made = (await kit(file))[part] as unknown;
  const input = (
    part === "bindSound" ? (made as (...of: string[]) => Component)("job", "it") : made
  ) as Component;
  let drawn: Element = render(input, props);
  // A sound's input is a document's, inside its own.
  for (let inner: Element | undefined = drawn; inner; ) {
    inner = [drawn, ...all(drawn)].find(
      (e) => typeof e.type === "function" && /^(Sound|File)Input$/.test(e.type.name),
    );
    if (inner) drawn = render(inner.type as Component, inner.props);
  }
  const label: Element = { type: "label", props: { id: "f-it-label", children: "Contract" } };
  const own = all(drawn).filter((e) => e.props.id === "f-it");
  expect(own.map((e) => e.type)).toEqual(["button"]);
  expect(own[0]?.props["aria-describedby"]).toBe("f-it-help f-it-error");
  const named = buttons(drawn).filter((b) => b.props["aria-labelledby"]);
  expect(named.map((b) => nameOf(b, drawn, label))).toEqual(names);
  // The picker behind it is reached by neither the keyboard nor a screen reader.
  const picker = all(drawn).find((e) => e.props.type === "file" && e.props.name === "it");
  expect(picker?.props).toMatchObject({ "aria-hidden": true, tabIndex: -1 });
  expect(picker?.props.id).toBeUndefined();
});

test.each([
  ["FileInput", "FilesInput"],
  ["PictureInput", "PicturesInput"],
])("%s: %s with no room for more is a group named by its label", async (file, part) => {
  const drawn = render((await kit(file))[part] as Component, {
    id: "f-it",
    name: "it",
    model: "job",
    field: "it",
    max: 1,
    value: JSON.stringify([stored("a")]),
    "aria-describedby": "f-it-error",
    onChange: vi.fn(),
  });
  expect(all(drawn).filter((e) => e.props.id === "f-it")).toEqual([drawn]);
  expect(drawn.props).toMatchObject({
    role: "group",
    "aria-labelledby": "f-it-label",
    "aria-describedby": "f-it-error",
  });
});

test("a refused save puts the focus on the first of a field's radio buttons, and so does its line in the summary", async () => {
  const { ModelForm } = await kit("ModelForm");
  const choices = ["small", "large"].map((value) => ({ value, label: value }));
  const field = { name: "size", label: "Size", kind: "choice", control: "radio", choices };
  const draw = () =>
    render(ModelForm as Component, {
      ui: { label: "Order", pluralLabel: "Orders", titleField: "size", fields: [field] },
      app: {},
      schema: {
        safeParse: () => ({
          success: false,
          error: { issues: [{ code: "invalid_type", path: ["size"], message: "" }] },
        }),
      },
      submitLabel: "Save",
      onSubmit: vi.fn(),
    });
  // The page as the browser has it: the field's input and its radio buttons drawn (they keep no
  // state). A plain box does not take the focus.
  const drawnIn = (node: unknown): Element[] =>
    all(node).flatMap((e) =>
      typeof e.type === "function" && /^(FieldInput|Radios)$/.test(e.type.name)
        ? drawnIn((e.type as Component)(e.props))
        : [e],
    );
  const controls = ["a", "button", "input", "select", "textarea"];
  const focused: Element[] = [];
  const dom = (e: Element | undefined): unknown =>
    e && {
      matches: () => controls.includes(String(e.type)),
      querySelector: () =>
        dom(all(e.props.children).find((c) => controls.includes(String(c.type)))),
      focus: () => {
        if (controls.includes(String(e.type))) focused.push(e);
      },
    };
  vi.stubGlobal("document", {
    hasFocus: () => true,
    getElementById: (id: string) => dom(drawnIn(draw()).find((e) => e.props.id === id)),
  });
  const first = { type: "radio", value: "small" };

  const form = all(draw()).find((e) => e.type === "form") as Element;
  await (form.props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() {} });
  expect(focused.pop()?.props).toMatchObject(first);

  const line = all(draw()).find((e) => e.type === "a" && text(e) === "Size") as Element;
  (line.props.onClick as (event: unknown) => void)({ preventDefault() {} });
  expect(focused.pop()?.props).toMatchObject(first);
});

test("the free times are a group named by the field's label, which takes the focus before there are any", async () => {
  const { bindSlots } = (await kit("Slots")) as unknown as {
    bindSlots: (load: unknown, keys: unknown) => Component;
  };
  const Input = bindSlots(async () => ({ date: "2026-12-28", times: [] }), {
    resource: "who",
    length: "what",
  });
  const group = (values: Props) => {
    const slots = Input({ id: "f-start", value: "", values, timeZone: "UTC", onChange: vi.fn() });
    hooks.values.clear();
    hooks.effects.clear();
    return render(slots.type as Component, { ...slots.props, "aria-describedby": "f-start-error" });
  };
  const named = {
    id: "f-start",
    role: "group",
    "aria-labelledby": "f-start-label",
    "aria-describedby": "f-start-error",
  };
  const times = group({ what: "30" });
  expect(times.props).toMatchObject(named);
  expect(buttons(times).length).toBeGreaterThan(0);
  // What to book is not chosen yet: a line stands in the times' place, with nothing in it to focus.
  const none = group({});
  expect(none.props).toMatchObject({ ...named, tabIndex: -1 });
  expect(buttons(none)).toEqual([]);
});

test("a slider with no value says so, not its lowest number", async () => {
  const { FieldInput } = await kit("FieldInput");
  const slider = (value: string) =>
    all(
      render(FieldInput as Component, {
        field: { name: "size", label: "Size", kind: "int", control: "slider", min: 0, max: 9 },
        id: "f-size",
        value,
        invalid: false,
        onChange: vi.fn(),
      }),
    ).find((e) => e.props.type === "range")?.props;
  expect(slider("")).toMatchObject({ value: 0, "aria-valuetext": "Nothing chosen yet." });
  expect(slider("0")).toMatchObject({ value: 0, "aria-valuetext": undefined });
});

test("the payments page says which filter is chosen", async () => {
  const { PaymentsPage } = await kit("PaymentsPage");
  const pressed = (status?: string) =>
    buttons(render(PaymentsPage as Component, { rows: [], status, choose: vi.fn() }))
      .filter((b) => b.props["aria-pressed"])
      .map(text);
  expect(pressed()).toEqual(["All"]);
  expect(pressed("paid")).toEqual(["Paid"]);
  const every = buttons(render(PaymentsPage as Component, { rows: [], choose: vi.fn() }));
  expect(every.every((b) => typeof b.props["aria-pressed"] === "boolean")).toBe(true);
});

test("a payment's line names its record, once, and links it where it opens", async () => {
  const { PaymentsPage } = await kit("PaymentsPage");
  const shown = (row: object) => {
    const rows = [
      { id: 1, amount: 100, currency: "EUR", status: "paid", at: "2026-11-05", ...row },
    ];
    const page = render(PaymentsPage as Component, { rows, choose: vi.fn() });
    const [link] = all(page).filter((e) => e.type === "a");
    return [link?.props.href, text(link ?? all(page).filter((e) => e.type === "li")[0])];
  };
  const href = "/gifts/1";
  expect(shown({ title: "Ann", href, description: "Gift" })).toEqual([href, "Ann · Gift"]);
  expect(shown({ title: "Ann", href, description: "Gift of Ann" })).toEqual([href, "Gift of Ann"]);
  expect(shown({ title: "Ann", href, description: "" })).toEqual([href, "Ann"]);
  expect(shown({ title: "Ann", description: "Gift" })).toEqual([
    undefined,
    expect.stringContaining("Ann · Gift"),
  ]);
  expect(shown({ description: "Gift" })).toEqual([undefined, expect.stringContaining("Gift")]);
});

test("two questions about deleting together on a page are each named by their own title", async () => {
  const { TogetherDialog } = await kit("Together");
  const facts = { title: "Acme", together: true, with: [], loose: [], missing: [] };
  const one = () => {
    const dialog = (TogetherDialog as Component)({ facts, what: "“Acme”", rootLabel: "Customer" });
    hooks.pending.length = 0;
    const [heading, ...more] = all(dialog.props.heading).filter((e) => e.props.id !== undefined);
    expect(more).toEqual([]);
    expect(dialog.props["aria-labelledby"]).toBe(heading?.props.id);
    return heading?.props.id;
  };
  hooks.cursor = 0;
  expect(one()).not.toBe(one());
});

test("a form tells a field what was refused, not only what it holds by then", async () => {
  const { ModelForm } = await kit("ModelForm");
  const { FieldInput } = await kit("FieldInput");
  const refusal = new Error("not-free:");
  let answer: (saved: boolean) => void = () => {};
  const onSubmit = vi.fn(
    () =>
      new Promise<void>((resolve, reject) => {
        answer = (saved) => (saved ? resolve() : reject(refusal));
      }),
  );
  const draw = () =>
    render(ModelForm as Component, {
      ui: {
        label: "Booking",
        pluralLabel: "Bookings",
        titleField: "startsAt",
        fields: [{ name: "startsAt", label: "Time", kind: "string", required: false }],
      },
      app: {},
      schema: { safeParse: (data: unknown) => ({ success: true, data }) },
      submitLabel: "Save",
      onSubmit,
    });
  const time = () => all(draw()).find((e) => e.type === FieldInput)?.props as Props;
  const write = (value: string) => (time().onChange as (value: string) => void)(value);
  /** Saves, writes something else meanwhile, and gives the answer. */
  const save = async (meanwhile: string | undefined, saved: boolean) => {
    const form = all(draw()).find((e) => e.type === "form") as Element;
    const done = (form.props.onSubmit as (event: unknown) => Promise<void>)({
      preventDefault() {},
    });
    if (meanwhile) write(meanwhile);
    answer(saved);
    await done;
  };
  write("09:00");
  await save("10:00", false);
  expect(time()).toMatchObject({ value: "10:00", refused: refusal, sent: "09:00" });
  // Until a save goes through.
  await save(undefined, true);
  expect(time()).toMatchObject({ refused: undefined, sent: undefined });
});

test("a refused Markdown field in Preview turns to its writing side and gets the focus", async () => {
  const { MarkdownEditor } = await kit("Markdown");
  const file = "focus";
  const { focusField } = await import(`../templates/src/kit/${file}.ts`);
  const draw = () =>
    render(MarkdownEditor as Component, { id: "f-body", name: "body", value: "", onChange() {} });
  const focused: unknown[] = [];
  // The page as the browser has it: what is drawn now, by its id or by what a selector asks.
  const found = (fits: (e: Element) => boolean) => {
    const e = all(draw()).find(fits);
    return (
      e && {
        matches: () => ["button", "textarea"].includes(e.type as string),
        click: () => (e.props.onClick as () => void)(),
        focus: () => focused.push(e.type),
      }
    );
  };
  vi.stubGlobal("document", {
    activeElement: null,
    hasFocus: () => true,
    getElementById: (id: string) => found((e) => e.props.id === id) ?? null,
    querySelector: (asked: string) =>
      found((e) => asked === `[data-writes="${e.props["data-writes"]}"]`) ?? null,
  });
  const settle = () => {
    for (const frame of frames.splice(0)) frame();
  };

  press(draw(), "Preview");
  expect(all(draw()).some((e) => e.type === "textarea")).toBe(false);
  focusField("f-body");
  settle();
  expect(all(draw()).some((e) => e.type === "textarea")).toBe(true);
  expect(focused).toEqual(["textarea"]);

  // On its writing side already, it only gets the focus; a field that is not there moves nothing.
  focusField("f-body");
  focusField("f-other");
  settle();
  expect(focused).toEqual(["textarea", "textarea"]);
});

test.each([true, false])(
  "a control on the page gets the focus only in an app the person is in: %s",
  async (inApp) => {
    const file = "focus";
    const { focusField } = await import(`../templates/src/kit/${file}.ts`);
    const focus = vi.fn();
    vi.stubGlobal("document", {
      hasFocus: () => inApp,
      getElementById: () => ({ matches: () => true, focus }),
    });
    focusField("f-name");
    expect(focus).toHaveBeenCalledTimes(inApp ? 1 : 0);
  },
);

/** A Markdown field in Preview that focusField has turned to writing, its frame not yet run. */
async function turned() {
  const file = "focus";
  const { focusField } = await import(`../templates/src/kit/${file}.ts`);
  const focus = vi.fn();
  let writing = false;
  const document = {
    body: {},
    activeElement: {} as unknown,
    hasFocus: () => true,
    getElementById: () => (writing ? { focus } : null),
    querySelector: () => ({ click: () => (writing = true) }),
  };
  vi.stubGlobal("document", document);
  focusField("f-body");
  expect(writing).toBe(true);
  expect(frames).toHaveLength(1);
  return { document, focus, frame: () => frames.splice(0)[0]?.() };
}

test("the focus moved on before a Markdown field's frame stays where it is", async () => {
  const page = await turned();
  page.document.activeElement = {};
  page.frame();
  expect(page.focus).not.toHaveBeenCalled();
});

test.each(["where it was", "on the body"])(
  "a Markdown field gets the focus in its frame when the focus is %s",
  async (where) => {
    const page = await turned();
    if (where === "on the body") page.document.activeElement = page.document.body;
    page.frame();
    expect(page.focus).toHaveBeenCalledOnce();
  },
);

test("a Markdown field's frame moves no focus in an app the person is not in", async () => {
  const page = await turned();
  page.document.hasFocus = () => false;
  page.frame();
  expect(page.focus).not.toHaveBeenCalled();
});

test.each(["ModelForm", "InlineRows"])(
  "%s puts the focus on a refused field by focusField",
  async (file) => {
    const { TEMPLATES } = await import("./templates.gen.js");
    const source = TEMPLATES[`src/kit/${file}.tsx`] as string;
    expect(source).toMatch(/import \{[^}]*\bfocusField\b[^}]*\} from "\.\/focus";/);
    expect(source).not.toMatch(/getElementById\([^)]*\)\?\.focus/);
  },
);
