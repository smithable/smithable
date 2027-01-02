import { afterEach, expect, test, vi } from "vitest";
import { TEMPLATES } from "./templates.gen.js";

type Props = Record<string, unknown>;
type Element = { type: unknown; props: Props };
type Component = (props: Props) => Element;
type Effect = { deps: unknown[]; cleanup?: () => void };
const hooks = vi.hoisted(() => ({
  values: new Map<number, unknown>(),
  effects: new Map<number, Effect>(),
  pending: [] as (() => void)[],
  cursor: 0,
  search: {} as Record<string, unknown>,
  invalidate: vi.fn(),
}));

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
    createContext: (value: unknown) => ({ value }),
    useContext: (context: { value: unknown }) => context.value,
    useState,
    useRef: (initial: unknown) => useState(() => ({ current: initial }))[0],
    useSyncExternalStore: (_: unknown, now: () => unknown) => now(),
    useEffectEvent: (run: unknown) => run,
    useLayoutEffect: () => {},
    useImperativeHandle: () => {},
    useId: () => "kit-test-list",
    useEffect(effect: () => (() => void) | undefined, deps: unknown[]) {
      const at = hooks.cursor++;
      const previous = hooks.effects.get(at);
      if (previous && deps.every((value, i) => Object.is(value, previous.deps[i]))) return;
      hooks.pending.push(() => {
        previous?.cleanup?.();
        hooks.effects.set(at, { deps, cleanup: effect() });
      });
    },
  };
});

const element = (type: unknown, props: Props) => ({ type, props });
vi.mock("react/jsx-runtime", () => ({ jsx: element, jsxs: element, Fragment: "fragment" }));
vi.mock("react/jsx-dev-runtime", () => ({ jsxDEV: element, Fragment: "fragment" }));
vi.mock("react-dom", () => ({ flushSync: (change: () => unknown) => change() }));
vi.mock("lucide-react", () => ({
  ArrowDown: "i",
  ArrowUp: "i",
  Calculator: "i",
  ChevronDown: "i",
  ChevronLeft: "i",
  ChevronRight: "i",
  ChevronUp: "i",
  CircleAlert: "i",
  CircleMinus: "i",
  Megaphone: "i",
  Download: "i",
  FilePlus: "i",
  FileText: "i",
  Heart: "i",
  ImageIcon: "i",
  ImagePlus: "i",
  Minus: "i",
  Plus: "i",
  X: "i",
}));
// An app has core's reader as this file (scripts/embed.mjs copies it); named as the kit imports it.
vi.mock("./csv-read", () => import("../../core/src/csv.js"));
vi.mock("@tanstack/react-router", () => ({
  useBlocker: () => ({ status: "idle" }),
  useRouter: () => ({ invalidate: hooks.invalidate }),
  useSearch: () => hooks.search,
  useNavigate: () => (to: { search: unknown }) => {
    const { search } = to;
    hooks.search = (
      typeof search === "function" ? search(hooks.search) : search
    ) as typeof hooks.search;
  },
}));
// Not drawn here: only the page around them is.
vi.mock("../templates/src/kit/FieldInput.tsx", () => ({ FieldInput: "input" }));
vi.mock("../templates/src/kit/AppShell.tsx", () => ({ PageHeader: "header" }));
vi.mock("../templates/src/kit/ModelTable.tsx", () => ({ ModelTable: "table" }));
vi.mock("#/components/ui/badge", () => ({ Badge: "span" }));
vi.mock("#/components/ui/table", () => ({
  Table: "table",
  TableBody: "tbody",
  TableCell: "td",
  TableHead: "th",
  TableHeader: "thead",
  TableRow: "tr",
}));
vi.mock("#/components/ui/button", () => ({ Button: "button" }));
vi.mock("#/components/ui/card", () => ({ Card: "section" }));
vi.mock("#/components/ui/input", () => ({
  Input: "input",
  Label: "label",
  NativeSelect: "select",
  fieldClassName: "",
}));
vi.mock("#/lib/utils", () => ({ cn: () => "" }));

const childrenMatching = (node: unknown, filter: (e: Element) => boolean): Element[] => {
  if (Array.isArray(node)) return node.flatMap((child) => childrenMatching(child, filter));
  if (!node || typeof node !== "object") return [];
  const e = node as Element;
  return [...(filter(e) ? [e] : []), ...childrenMatching(e.props?.children, filter)];
};
const byRole = (node: Element, role: string) =>
  childrenMatching(node, (e) => e.props.role === role);

/** `attach` sets the refs of what was drawn, which React does before the effects run. */
function render(Component: Component, props: Props, attach?: (node: Element) => void) {
  hooks.cursor = 0;
  const node = Component(props);
  attach?.(node);
  for (const effect of hooks.pending.splice(0)) effect();
  return node;
}

afterEach(() => {
  for (const effect of hooks.effects.values()) effect.cleanup?.();
  hooks.values.clear();
  hooks.effects.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function searchCombobox(search: unknown, props: Props = {}) {
  const path: string = "../templates/src/kit/Combobox.tsx";
  const { Combobox } = (await import(path)) as { Combobox: Component };
  const onChange = vi.fn();
  const draw = () =>
    render(Combobox, {
      id: "choice",
      value: "selected",
      options: [{ value: "selected", label: "Selected" }],
      required: false,
      invalid: false,
      onChange,
      search,
      ...props,
    });
  const input = () => {
    const [combobox] = byRole(draw(), "combobox");
    if (!combobox) throw new Error("Combobox is missing");
    return combobox.props;
  };
  const event = (name: string, value?: unknown) => {
    (input()[name] as (value?: unknown) => void)(value);
  };
  return {
    draw,
    input,
    event,
    onChange,
    status: () => byRole(draw(), "status")[0]?.props.children,
    options: () => byRole(draw(), "option"),
  };
}

test("server search has distinct loading, failure, and empty states and leaves the selection alone", async () => {
  vi.useFakeTimers();
  const search = vi
    .fn()
    .mockResolvedValueOnce([{ value: "first", label: "First result" }])
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValueOnce([]);
  const box = await searchCombobox(search);

  box.event("onClick");
  expect(box.status()).toBe("Loading…");
  expect(search).toHaveBeenCalledExactlyOnceWith("");
  await vi.advanceTimersByTimeAsync(0);
  expect(box.options().map((e) => e.props.children)).toContainEqual(["First result", undefined]);

  box.event("onChange", { target: { value: "broken" } });
  expect(box.status()).toBe("Loading…");
  expect(box.options()).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(249);
  expect(search).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(box.status()).toBe("Could not search for options. Please try again.");
  box.event("onKeyDown", { key: "Enter", preventDefault() {} });
  box.event("onBlur");
  expect(box.input().value).toBe("Selected");
  expect(box.onChange).not.toHaveBeenCalled();

  box.event("onChange", { target: { value: "missing" } });
  expect(box.status()).toBe("Loading…");
  await vi.advanceTimersByTimeAsync(250);
  expect(box.status()).toBe("Nothing matches “missing”.");
});

test("clearing an optional choice by deleting its label works after the default search fails", async () => {
  const box = await searchCombobox(vi.fn().mockRejectedValue(new Error("Offline")));
  box.event("onClick");
  box.event("onChange", { target: { value: "" } });
  await Promise.resolve();
  expect(box.status()).toBe("Could not search for options. Please try again.");
  box.event("onBlur");
  expect(box.onChange).toHaveBeenCalledExactlyOnceWith("");
});

test.each([
  { name: "missing display label", props: { options: [] }, edit: false, cancel: false },
  { name: "required choice", props: { required: true }, edit: true, cancel: false },
  { name: "cancelled edit", props: {}, edit: true, cancel: true },
])("a failed search preserves the choice for a $name", async ({ props, edit, cancel }) => {
  const box = await searchCombobox(vi.fn().mockRejectedValue(new Error("Offline")), props);
  box.event("onClick");
  if (edit) box.event("onChange", { target: { value: "" } });
  expect(box.status()).toBe("Loading…");
  await Promise.resolve();
  expect(box.status()).toBe("Could not search for options. Please try again.");
  if (cancel) box.event("onKeyDown", { key: "Escape", preventDefault() {} });
  box.event("onBlur");
  expect(box.onChange).not.toHaveBeenCalled();
  expect(box.input().value).toBe(edit ? "Selected" : "");
});

test("the explicit Clear button still works after a search fails", async () => {
  const box = await searchCombobox(vi.fn().mockRejectedValue(new Error("Offline")));
  box.event("onClick");
  expect(box.status()).toBe("Loading…");
  await Promise.resolve();
  expect(box.status()).toBe("Could not search for options. Please try again.");
  const [clear] = childrenMatching(box.draw(), (e) => e.type === "button");
  if (!clear) throw new Error("Clear button is missing");
  (clear.props.onClick as () => void)();
  expect(box.onChange).toHaveBeenCalledExactlyOnceWith("");
});

test("reopening searches immediately and only shows the fresh response", async () => {
  vi.useFakeTimers();
  type Option = { value: string; label: string };
  const late = Promise.withResolvers<Option[]>();
  const fresh = Promise.withResolvers<Option[]>();
  const search = vi
    .fn()
    .mockResolvedValueOnce([{ value: "previous", label: "Previous result" }])
    .mockReturnValueOnce(late.promise)
    .mockReturnValueOnce(fresh.promise);
  const box = await searchCombobox(search);
  box.event("onClick");
  expect(box.status()).toBe("Loading…");
  await vi.advanceTimersByTimeAsync(0);
  expect(box.options()).toHaveLength(1);

  box.event("onChange", { target: { value: "old query" } });
  expect(box.status()).toBe("Loading…");
  await vi.advanceTimersByTimeAsync(250);
  expect(search).toHaveBeenNthCalledWith(2, "old query");
  box.event("onBlur");
  box.draw();
  box.event("onClick");
  expect(box.status()).toBe("Loading…");
  expect(search).toHaveBeenNthCalledWith(3, "");
  expect(box.options()).toHaveLength(0);
  expect(box.input()["aria-activedescendant"]).toBeUndefined();
  box.event("onKeyDown", { key: "Enter", preventDefault() {} });
  expect(box.onChange).not.toHaveBeenCalled();

  fresh.resolve([{ value: "fresh", label: "Fresh result" }]);
  await vi.advanceTimersByTimeAsync(0);
  late.resolve([{ value: "late", label: "Late result" }]);
  await vi.advanceTimersByTimeAsync(0);
  expect(box.options().map((option) => option.props.children)).toEqual([
    ["Fresh result", undefined],
  ]);
});

const companies = [
  { value: 1, label: "Aaltonen" },
  { value: 2, label: "Berg" },
  { value: 3, label: "Carlsson" },
  { value: 4, label: "Dahl" },
];

/** A reference with Carlsson chosen, unless told otherwise. */
async function companyBox(props: Props = {}, search?: unknown) {
  const box = await searchCombobox(search, { value: "3", options: companies, ...props });
  /** Presses a key; true when the form is left to act on it. */
  const press = (key: string) => {
    const preventDefault = vi.fn();
    box.event("onKeyDown", { key, preventDefault });
    return preventDefault.mock.calls.length === 0;
  };
  const marked = () => {
    const at = box.input()["aria-activedescendant"];
    const option = box.options().find((e) => e.props.id === at);
    return (option?.props.children as unknown[] | undefined)?.[0];
  };
  return { ...box, press, marked };
}

test("Enter in an untouched reference field keeps the choice and is left to the form (T5164)", async () => {
  const box = await companyBox();
  expect(box.options()).toHaveLength(0);
  expect(box.press("Enter")).toBe(true);
  box.event("onClick");
  expect(box.options()).toHaveLength(4);
  expect(box.marked()).toBeUndefined();
  expect(box.press("Enter")).toBe(true);
  expect(box.onChange).not.toHaveBeenCalled();
  expect(box.input().value).toBe("Carlsson");
});

test("an untouched reference field that searches the server marks nothing when the rows arrive (T5164)", async () => {
  const box = await companyBox({}, vi.fn().mockResolvedValue(companies));
  box.event("onClick");
  box.draw();
  await vi.waitFor(() => expect(box.options()).toHaveLength(4));
  expect(box.marked()).toBeUndefined();
  expect(box.press("Enter")).toBe(true);
  expect(box.onChange).not.toHaveBeenCalled();
});

test("an arrow starts from the chosen option, or from an end when none is chosen (T5164)", async () => {
  const box = await companyBox();
  box.press("ArrowDown");
  expect(box.marked()).toBe("Carlsson");
  box.press("ArrowDown");
  expect(box.marked()).toBe("Dahl");
  box.press("ArrowDown");
  expect(box.marked()).toBe("Aaltonen");
  box.press("ArrowUp");
  expect(box.marked()).toBe("Dahl");
  expect(box.press("Enter")).toBe(false);
  expect(box.onChange).toHaveBeenCalledExactlyOnceWith("4");

  hooks.values.clear();
  const empty = await companyBox({ value: "" });
  empty.press("ArrowUp");
  expect(empty.marked()).toBe("Dahl");
  empty.press("Escape");
  empty.press("ArrowDown");
  expect(empty.marked()).toBe("Aaltonen");
});

test("an arrow opening a server-backed picker marks the chosen row when fresh results arrive", async () => {
  const fresh = Promise.withResolvers<typeof companies>();
  const search = vi.fn().mockResolvedValueOnce(companies).mockReturnValueOnce(fresh.promise);
  const box = await companyBox({}, search);

  box.press("ArrowDown");
  await vi.waitFor(() => expect(box.marked()).toBe("Carlsson"));
  box.event("onBlur");

  box.press("ArrowDown");
  expect(box.input()["aria-expanded"]).toBe(true);
  expect(box.marked()).toBeUndefined();
  fresh.resolve(companies.toReversed());
  await vi.waitFor(() => expect(box.marked()).toBe("Carlsson"));
  expect(box.press("Enter")).toBe(false);
  expect(box.onChange).toHaveBeenCalledExactlyOnceWith("3");
});

test("typing marks the first match, and text without a match does not save the form (T5164)", async () => {
  const box = await companyBox();
  box.event("onChange", { target: { value: "a" } });
  expect(box.marked()).toBe("Aaltonen");
  // Typed back to the chosen name: as if untouched.
  box.event("onChange", { target: { value: "Carlsson" } });
  expect(box.marked()).toBeUndefined();
  box.event("onChange", { target: { value: "zzz" } });
  expect(box.press("Enter")).toBe(false);
  expect(box.onChange).not.toHaveBeenCalled();
  box.event("onChange", { target: { value: "be" } });
  expect(box.press("Enter")).toBe(false);
  expect(box.onChange).toHaveBeenCalledExactlyOnceWith("2");
});

test("the marked option scrolls into view (T5164)", async () => {
  const box = await companyBox();
  const scrolled: number[] = [];
  const children = companies.map((_, i) => ({
    scrollIntoView: (how: unknown) => {
      expect(how).toEqual({ block: "nearest" });
      scrolled.push(i);
    },
  }));
  box.event("onClick");
  const [listbox] = byRole(box.draw(), "listbox");
  if (!listbox) throw new Error("the list is missing");
  (listbox.props.ref as { current: unknown }).current = { children };
  box.draw();
  expect(scrolled).toEqual([]);
  box.press("ArrowDown");
  box.draw();
  box.press("ArrowDown");
  box.draw();
  expect(scrolled).toEqual([2, 3]);
});

test("a click opens the list again after a choice and after Escape (T5164)", async () => {
  const box = await companyBox();
  const isOpen = () => box.input()["aria-expanded"];
  box.press("ArrowDown");
  box.press("Enter");
  expect(isOpen()).toBe(false);
  box.event("onClick");
  expect(isOpen()).toBe(true);
  expect(box.marked()).toBeUndefined();
  box.press("Escape");
  expect(isOpen()).toBe(false);
  box.event("onClick");
  expect(isOpen()).toBe(true);
});

test("sign-in announces the existing server message once when submission fails", async () => {
  vi.stubGlobal("window", new EventTarget());
  const path: string = "../templates/src/kit/SignIn.tsx";
  const { SignIn } = (await import(path)) as { SignIn: Component };
  const onProvider = vi.fn().mockRejectedValue(new Error("Sign-in was refused."));
  const draw = () =>
    render(SignIn, {
      appName: "Example",
      providers: ["google"],
      missing: [],
      onProvider,
    });
  expect(byRole(draw(), "alert")).toHaveLength(0);
  const [button] = childrenMatching(draw(), (e) => e.type === "button");
  if (!button) throw new Error("Sign-in button is missing");
  await (button.props.onClick as () => Promise<void>)();
  expect(byRole(draw(), "alert").map((e) => e.props.children)).toEqual(["Sign-in was refused."]);
});

test("the gallery hover follows the motion preference and the down cue stays still", () => {
  const gallery = TEMPLATES["src/kit/LandingGallery.tsx"];
  expect(gallery).toContain("motion-safe:hover:scale-(--picture-grow)");
  expect(gallery).not.toContain(
    '"aspect-[3/2] w-full object-cover transition-transform hover:scale-',
  );
  expect(TEMPLATES["src/kit/LandingHero.tsx"]).not.toContain("animate-bounce");
});

test("the gallery's frame stands still while its picture grows", () => {
  const gallery = TEMPLATES["src/kit/LandingGallery.tsx"] ?? "";
  const [frame = ""] = gallery.match(/<span\s+data-part="picture-frame"[^>]*>/) ?? [];
  expect(frame).toContain("overflow-hidden");
  expect(frame).toContain("rounded-[var(--picture-radius,var(--radius-lg))]");
  expect(frame).toContain("border-(length:--picture-frame)");
  expect(frame).not.toContain("scale");
  const [picture = ""] = gallery.match(/<img\s[\s\S]*?\/>/) ?? [];
  expect(picture).toContain('data-photo="tone"');
  expect(picture).toContain("motion-safe:hover:scale-(--picture-grow)");
  expect(picture).not.toMatch(/border|rounded/);
});

test("route guidance offers a way forward and action fallback still suggests retrying", async () => {
  for (const [language, back, retry] of [
    ["en", /go back/i, /try again/i],
    ["sv", /gå tillbaka/i, /försök igen/i],
  ] as const) {
    const path: string = `../templates/src/kit/words/${language}.ts`;
    const { w } = await import(path);
    expect(w.errorTitle).not.toMatch(retry);
    expect(w.routeErrorNextStep).toMatch(back);
    expect(w.tryAgain).toMatch(retry);
  }
});

test("documents on their way hold the save, join the list as it is by then, and one refused is named (T4658)", async () => {
  const path: string = "../templates/src/kit/FileInput.tsx";
  const { FilesInput } = (await import(path)) as { FilesInput: Component };
  const stored = (name: string) => ({ file: `f-${name}`, name, type: "pdf", size: 1 });
  const answers: (() => void)[] = [];
  vi.stubGlobal("fetch", (_url: string, sent: { headers: Record<string, string> }) => {
    const name = decodeURIComponent(sent.headers["X-File-Name"] ?? "");
    const ok = name !== "bad.pdf";
    return new Promise((resolve) =>
      answers.push(() =>
        resolve({ ok, text: async () => "Not a document.", json: async () => stored(name) }),
      ),
    );
  });
  let value = JSON.stringify([stored("old.pdf")]);
  const working = vi.fn();
  const draw = () =>
    render(FilesInput, {
      id: "files",
      name: "files",
      model: "job",
      field: "files",
      max: 2,
      value,
      working,
      onChange: (next: string) => {
        value = next;
      },
    });
  const [picker] = childrenMatching(draw(), (e) => e.props.type === "file");
  if (!picker) throw new Error("the file picker is missing");
  // As in a browser: emptying the picker empties the list it gave.
  const files = ["bad.pdf", "new.pdf", "more.pdf", "over.pdf"].map((name) => ({ name }));
  const target = {
    files,
    set value(_: string) {
      files.length = 0;
    },
  };
  (picker.props.onChange as (e: unknown) => void)({ target });
  expect(files).toHaveLength(0);
  expect(working.mock.calls).toEqual([[true]]);
  // The old one is taken out while the first is on its way: it stays out.
  value = "";
  draw();
  answers[0]?.();
  await vi.waitFor(() => expect(answers).toHaveLength(2));
  answers[1]?.();
  await vi.waitFor(() => expect(answers).toHaveLength(3));
  answers[2]?.();
  await vi.waitFor(() => expect(working.mock.calls).toEqual([[true], [false]]));
  expect((JSON.parse(value) as { name: string }[]).map((f) => f.name)).toEqual([
    "new.pdf",
    "more.pdf",
  ]);
  expect(byRole(draw(), "alert")[0]?.props.children).toBe(
    "bad.pdf: Not a document. At most 2 files; the rest were left out.",
  );
});

/** Chooses a file as a browser does: no change event for the one the input already holds. */
function filePicker(draw: () => Element) {
  let held = "";
  return (file: { name: string }) => {
    if (held === file.name) return;
    held = file.name;
    const files = [file];
    const target = {
      files,
      set value(_: string) {
        held = "";
        files.length = 0;
      },
    };
    const [input] = childrenMatching(draw(), (e) => e.props.type === "file");
    if (!input) throw new Error("the file picker is missing");
    (input.props.onChange as (e: unknown) => void)({ target });
  };
}

test("an import file mended and saved under its name is read when it is chosen again (T5167)", async () => {
  const path: string = "../templates/src/kit/ImportDialog.tsx";
  const { ImportDialog } = (await import(path)) as { ImportDialog: Component };
  const run = vi.fn(async ({ rows }: { rows: string[][] }) => {
    const refused = rows[1]?.[0] === "";
    return {
      columns: [],
      ignored: [],
      refusals: refused ? [{ line: 2, column: "Name", message: "Name is missing." }] : [],
      mapping: ["name", "city"],
      count: refused ? 0 : 1,
    };
  });
  const draw = () =>
    render(ImportDialog, { ui: { pluralLabel: "People", fields: [] }, run, undo: vi.fn() });
  const refusals = () => childrenMatching(draw(), (e) => e.type === "li");
  const choose = filePicker(draw);
  const csv = (text: string) => ({ name: "people.csv", text: async () => text });

  choose(csv("Name,City\n,Lund\n"));
  await vi.waitFor(() => expect(refusals()).toHaveLength(1));
  choose(csv("Name,City\nAda,Lund\n"));
  await vi.waitFor(() => expect(refusals()).toHaveLength(0));
  expect(run).toHaveBeenCalledTimes(2);
  expect(run).toHaveBeenLastCalledWith({
    file: "people.csv",
    rows: [
      ["Name", "City"],
      ["Ada", "Lund"],
    ],
    dryRun: true,
  });
});

test("an import cut off on the way: the panel says how far it came, and takes it back (T5592)", async () => {
  const path: string = "../templates/src/kit/ImportDialog.tsx";
  const { ImportDialog } = (await import(path)) as { ImportDialog: Component };
  const preview = { columns: [], ignored: [], refusals: [], mapping: ["name"], count: 5 };
  const stopped = { row: 3, of: 5, count: 3, going: false, undo: 7 };
  let cut = false;
  const run = vi.fn(async ({ dryRun }: { dryRun: boolean }) => {
    if (dryRun) return { ...preview, digest: "d", ...(cut ? { stopped } : {}) };
    cut = true;
    throw new TypeError("Failed to fetch");
  });
  const undo = vi.fn(async () => ({ undone: 3, changed: 0, kept: [], blocked: [] }));
  const draw = () => render(ImportDialog, { ui: { pluralLabel: "People", fields: [] }, run, undo });
  const button = (text: string) =>
    childrenMatching(draw(), (e) => e.props.children === text && !!e.props.onClick)[0];
  const press = (text: string) => (button(text)?.props.onClick as (() => void) | undefined)?.();
  const said = () => childrenMatching(draw(), (e) => e.props["data-kit"] === "import-stopped");

  const people = { name: "people.csv", text: async () => "Name\nAda\n" };
  filePicker(draw)(people);
  await vi.waitFor(() => expect(button("Import 5 records")).toBeDefined());
  expect(said()).toHaveLength(0);
  expect(button("Undo the import")).toBeUndefined();

  press("Import 5 records");
  await vi.waitFor(() => expect(said()).toHaveLength(1));
  expect(said()[0]?.props.children).toContain(
    "stopped after 3 of its 5 rows, with 3 records added",
  );
  press("Undo the import");
  await vi.waitFor(() => expect(said()).toHaveLength(0));
  expect(undo).toHaveBeenCalledWith(7);
  expect(button("Undo the import")).toBeUndefined();
  expect(button("Import 5 records")).toBeDefined();
});

test("a picture that failed or was removed can be chosen again (T5167)", async () => {
  const path: string = "../templates/src/kit/PictureInput.tsx";
  const { PictureInput } = (await import(path)) as { PictureInput: Component };
  const stored = { file: "f-1", width: 10, height: 10 };
  const fetched = vi
    .fn()
    .mockResolvedValueOnce({ ok: false, text: async () => "Try again." })
    .mockResolvedValue({ ok: true, json: async () => stored });
  vi.stubGlobal("fetch", fetched);
  vi.stubGlobal("createImageBitmap", async () => ({ width: 10, height: 10, close() {} }));
  vi.stubGlobal("document", {
    createElement: () => ({
      getContext: () => null,
      toBlob: (done: (blob: Blob) => void) => done(new Blob([], { type: "image/webp" })),
    }),
  });
  let value = "";
  const draw = () =>
    render(PictureInput, {
      id: "picture",
      name: "picture",
      model: "job",
      field: "picture",
      value,
      onChange: (next: string) => {
        value = next;
      },
    });
  const choose = filePicker(draw);
  // The page shows the picture it made from a data: address, which the app's policy lets in.
  vi.stubGlobal(
    "FileReader",
    class {
      result = "";
      onload = () => {};
      readAsDataURL(blob: Blob) {
        this.result = `data:${blob.type};base64,AA==`;
        this.onload();
      }
    },
  );
  const shown = () => childrenMatching(draw(), (e) => e.type === "img").map((img) => img.props.src);
  const picture = { name: "cat.jpg" };

  choose(picture);
  await vi.waitFor(() => expect(byRole(draw(), "alert")).toHaveLength(1));
  // The refusal names the file, and no picture is drawn for it.
  expect(said(draw())).toEqual(["cat.jpg: Try again."]);
  expect(shown()).toEqual([]);
  choose(picture);
  // The value kept is the stored file's; the address it is shown from is not in it.
  await vi.waitFor(() => expect(value).toBe(JSON.stringify({ ...stored, alt: "" })));
  await vi.waitFor(() => expect(shown()).toEqual(["data:image/webp;base64,AA=="]));
  expect(byRole(draw(), "alert")).toHaveLength(0);

  // Remove, then the same one again.
  value = "";
  choose(picture);
  await vi.waitFor(() => expect(value).toBe(JSON.stringify({ ...stored, alt: "" })));
  expect(fetched).toHaveBeenCalledTimes(3);
});

const recordUi = { label: "Customer", pluralLabel: "Customers", titleField: "name" };
const twoRows = [
  { id: 1, name: "Ada" },
  { id: 2, name: "Bo" },
];
const usersProps = (onRemove: () => unknown) => ({
  roles: [{ value: "staff", label: "Staff" }],
  users: [{ id: "u1", name: "Ada", email: "ada@example.com", role: "staff" }],
  invitations: [],
  onRemove,
});

test.each([
  {
    file: "Trash",
    component: "TrashTable",
    action: "Empty trash",
    props: (erase: () => unknown) => ({
      ui: { ...recordUi, columns: [], fields: [] },
      app: {},
      rows: twoRows,
      restore: vi.fn(),
      erase,
      onDone: async () => {},
      onOpen: vi.fn(),
    }),
  },
  {
    file: "SelectionBar",
    component: "SelectionBar",
    action: "Delete",
    props: (erase: () => unknown) => ({
      count: 2,
      noun: ["customer", "customers"],
      actions: [],
      deletable: 2,
      onDelete: erase,
      titleOf: String,
      app: {},
      onDone: async () => {},
    }),
  },
  {
    file: "ModelForm",
    component: "ModelForm",
    action: "Delete customer",
    props: (erase: () => unknown) => ({
      ui: {
        ...recordUi,
        fields: [{ name: "name", label: "Name", kind: "string", required: true }],
      },
      app: {},
      schema: {},
      initial: twoRows[0],
      submitLabel: "Save",
      onSubmit: vi.fn(),
      onDelete: erase,
    }),
  },
  {
    file: "Users",
    component: "Users",
    action: "Remove user",
    opens: "Remove",
    props: usersProps,
  },
])(
  "$component asks before it deletes, on Cancel (T5166)",
  async ({ file, component, action, opens, props }) => {
    const page = (await import(`../templates/src/kit/${file}.tsx`)) as Record<string, Component>;
    const kit: string = "../templates/src/kit/ConfirmDialog.tsx";
    const { ConfirmDialog } = (await import(kit)) as { ConfirmDialog: Component };
    const erase = vi.fn(async () => ({ deleted: 2, skipped: 0 }));
    const draw = () => render(page[component] as Component, props(erase));
    const buttons = (node: unknown) => childrenMatching(node, (e) => e.type === "button");
    const press = (button?: Element) => {
      if (!button) throw new Error("the button is missing");
      return (button.props.onClick as () => unknown)();
    };
    // The dialog as a browser has it, its first button the one that gets the focus.
    const asked = () => {
      const [confirm, ...more] = childrenMatching(draw(), (e) => e.type === ConfirmDialog);
      if (!confirm || more.length) throw new Error("not one confirm dialog");
      return ConfirmDialog(confirm.props);
    };
    const native = { showModal: vi.fn(), close: vi.fn() };
    (asked().props.ref as { current: unknown }).current = native;
    if (opens) {
      press(buttons(draw()).find((b) => b.props.children === opens));
      expect(native.showModal).toHaveBeenCalledOnce();
    }

    expect(buttons(asked()).map((b) => b.props.children)).toEqual(["Cancel", action]);
    press(buttons(asked())[0]);
    expect(native.close).toHaveBeenCalledOnce();
    expect(erase).not.toHaveBeenCalled();

    await press(buttons(asked())[1]);
    expect(erase).toHaveBeenCalledOnce();
    expect(native.close).toHaveBeenCalledTimes(2);
  },
);

const titlesLeft = (count: number) => [
  {
    model: "Series",
    label: "Series",
    loose: [{ model: "Title", label: "Title", plural: "Titles", count }],
  },
];
const formProps = {
  ui: { ...recordUi, fields: [{ name: "name", label: "Name", kind: "string", required: true }] },
  app: {},
  schema: {},
  initial: twoRows[0],
  submitLabel: "Save",
  onSubmit: vi.fn(),
};
test("a field's hint goes while the field is wrong, its help stays", async () => {
  const { ModelForm } = (await kitFile("ModelForm")) as { ModelForm: Component };
  const field = {
    name: "name",
    label: "Name",
    kind: "string",
    help: "As on the sign.",
    hint: "Ann, say.",
  };
  const issues = [{ path: ["name"], message: "Too long" }];
  const draw = () =>
    render(ModelForm, {
      ...formProps,
      ui: { ...recordUi, fields: [field] },
      schema: { safeParse: () => ({ success: false, error: { issues } }) },
    });
  const help = () =>
    childrenMatching(draw(), (e) => e.props["data-part"] === "help")[0]?.props.children;
  expect(help()).toBe("As on the sign. Ann, say.");
  // No element to put the focus on.
  vi.stubGlobal("document", { getElementById: () => null, querySelector: () => null });
  const [form] = childrenMatching(draw(), (e) => e.type === "form") as [Element];
  await (form.props.onSubmit as (e: unknown) => unknown)({ preventDefault: vi.fn() });
  expect(help()).toBe("As on the sign.");
});

test("what the server refused stays said at its field until the value is another", async () => {
  const { ModelForm } = (await kitFile("ModelForm")) as { ModelForm: Component };
  const field = { name: "name", label: "Name", kind: "string", hint: "Ann, say." };
  const other = { name: "phone", label: "Phone", kind: "string" };
  const onSubmit = vi.fn().mockRejectedValue(new Error("outside-hours:name"));
  let issues: object[] | undefined;
  const draw = () =>
    render(ModelForm, {
      ...formProps,
      ui: { ...recordUi, fields: [field, other] },
      schema: {
        safeParse: (data: unknown) =>
          issues ? { success: false, error: { issues } } : { success: true, data },
      },
      onSubmit,
    });
  const said = () =>
    ["help", "error"].map((part) => {
      const [shown] = childrenMatching(draw(), (e) =>
        String(e.props.id).endsWith(`field-name-${part}`),
      );
      // An error has its icon first.
      return [shown?.props.children].flat().at(-1);
    });
  const form = () => childrenMatching(draw(), (e) => e.type === "form")[0] as Element;
  const leave = () => {
    const box = { getAttribute: () => "name", contains: () => false };
    (form().props.onBlur as (e: unknown) => void)({ target: { closest: () => box } });
  };
  const type = (value: string) => {
    const [input] = childrenMatching(draw(), (e) => e.props.field === field && !!e.props.onChange);
    if (!input) throw new Error("no input");
    (input.props.onChange as (v: string) => void)(value);
  };
  vi.stubGlobal("document", { getElementById: () => null, querySelector: () => null });
  const send = () =>
    (form().props.onSubmit as (e: unknown) => unknown)({ preventDefault: vi.fn() });
  await send();
  const refused = [undefined, "We are closed then: choose a time when we are open."];
  expect(onSubmit).toHaveBeenCalledOnce();
  expect(said()).toEqual(refused);
  leave();
  expect(said()).toEqual(refused);
  // Sent again with something else wrong: not asked of the server, and still said.
  issues = [{ path: ["phone"], message: "Too long" }];
  await send();
  expect(onSubmit).toHaveBeenCalledOnce();
  expect(said()).toEqual(refused);
  const [summary] = childrenMatching(draw(), (e) => e.props["data-part"] === "error-summary");
  const listed = childrenMatching(summary, (e) => e.type === "a");
  expect(listed.map((e) => e.props.children)).toHaveLength(2);
  issues = undefined;
  type("Another");
  leave();
  expect(said()).toEqual(["Ann, say.", undefined]);
  // The refused value again: nothing has made it right.
  type(twoRows[0]?.name as string);
  leave();
  expect(said()).toEqual(refused);
});

test.each([
  {
    file: "ModelForm",
    component: "ModelForm",
    opens: "Delete",
    action: "Delete customer",
    props: (onDelete: unknown, clears: unknown) => ({ ...formProps, onDelete, clears }),
  },
  {
    file: "ModelForm",
    component: "ModelForm",
    opens: "Move to trash",
    action: "Move to trash",
    props: (onDelete: unknown, clears: unknown) => ({
      ...formProps,
      onDelete,
      clears,
      trash: true,
    }),
  },
  {
    file: "SelectionBar",
    component: "SelectionBar",
    opens: "Delete (2)",
    action: "Delete",
    props: (onDelete: unknown, clears: unknown) => ({
      count: 2,
      noun: ["customer", "customers"],
      actions: [],
      deletable: 2,
      onDelete,
      clears,
      titleOf: String,
      app: {},
      onDone: async () => {},
    }),
  },
  {
    file: "Trash",
    component: "TrashTable",
    opens: "Empty trash",
    action: "Empty trash",
    props: (erase: unknown, clears: unknown) => ({
      ui: { ...recordUi, columns: [], fields: [] },
      app: {},
      rows: twoRows,
      restore: vi.fn(),
      erase,
      clears,
      onDone: async () => {},
      onOpen: vi.fn(),
    }),
  },
])(
  "$component says what would show no such record before $action (T5523)",
  async ({ file, component, opens, action, props }) => {
    const page = (await import(`../templates/src/kit/${file}.tsx`)) as Record<string, Component>;
    const { ConfirmDialog } = (await kitFile("ConfirmDialog")) as { ConfirmDialog: Component };
    const { WillShowNone } = (await kitFile("Together")) as { WillShowNone: Component };
    const erase = vi.fn(async () => ({ deleted: 2, skipped: 0 }));
    const clears = vi.fn(async (_ids?: number[]) => titlesLeft(3));
    const draw = () => render(page[component] as Component, props(erase, clears));
    const dialog = () => {
      const [confirm] = childrenMatching(draw(), (e) => e.type === ConfirmDialog);
      if (!confirm) throw new Error("no confirm dialog");
      return ConfirmDialog(confirm.props);
    };
    const said = () =>
      childrenMatching(dialog(), (e) => e.type === WillShowNone).flatMap((e) =>
        (WillShowNone(e.props) as unknown as Element[]).map((p) => p.props.children),
      );
    const native = { showModal: vi.fn(), close: vi.fn() };
    (dialog().props.ref as { current: unknown }).current = native;

    // Read again each time it is asked for, and nothing goes before the button in the dialog.
    await press(draw(), opens);
    await vi.waitFor(() => expect(native.showModal).toHaveBeenCalledOnce());
    expect(said()).toEqual(["3 titles will show no series."]);
    if (component === "TrashTable") expect(clears).toHaveBeenCalledWith([1, 2]);
    expect(erase).not.toHaveBeenCalled();
    clears.mockResolvedValueOnce(titlesLeft(1));
    await press(draw(), opens);
    await vi.waitFor(() => expect(said()).toEqual(["1 title will show no series."]));
    await press(dialog(), action);
    expect(erase).toHaveBeenCalledOnce();

    // A count that cannot be read opens nothing, and says so.
    clears.mockRejectedValueOnce(new Error("No answer."));
    await press(draw(), opens);
    await vi.waitFor(() => expect(byRole(draw(), "alert")).toHaveLength(1));
    expect(native.showModal).toHaveBeenCalledTimes(2);
    expect(erase).toHaveBeenCalledOnce();
  },
);

test("a record nothing points to goes to the trash at one press, as before (T5523)", async () => {
  const { ModelForm } = (await kitFile("ModelForm")) as { ModelForm: Component };
  const onDelete = vi.fn(async () => {});
  const clears = vi.fn(async () => []);
  const draw = () => render(ModelForm, { ...formProps, onDelete, clears, trash: true });
  await Promise.all([press(draw(), "Move to trash"), press(draw(), "Move to trash")]);
  expect(clears).toHaveBeenCalledOnce();
  expect(onDelete).toHaveBeenCalledOnce();
});

test("a delete that waits says why and is tied to its reason (T5166)", async () => {
  const kit: string = "../templates/src/kit/ConfirmDialog.tsx";
  const { ConfirmDialog } = (await import(kit)) as { ConfirmDialog: Component };
  const last = (props: Props) => {
    const node = render(ConfirmDialog, {
      dialog: { current: null },
      title: "Remove Ada?",
      action: "Remove",
      onConfirm: vi.fn(),
      ...props,
    });
    const button = childrenMatching(node, (e) => e.type === "button").at(-1);
    const why = button?.props["aria-describedby"];
    const [reason] = childrenMatching(node, (e) => why !== undefined && e.props.id === why);
    return { disabled: button?.props.disabled, reason: reason?.props.children };
  };
  expect(last({})).toEqual({ disabled: false, reason: undefined });
  expect(last({ disabled: true })).toEqual({ disabled: true, reason: undefined });
  expect(last({ waits: "Choose who takes these over." })).toEqual({
    disabled: true,
    reason: "Choose who takes these over.",
  });
});

const kitFile = async (file: string) =>
  (await import(`../templates/src/kit/${file}.tsx`)) as Record<string, Component>;
const press = (node: unknown, label: string) => {
  const [button] = childrenMatching(node, (e) => e.type === "button" && e.props.children === label);
  if (!button) throw new Error(`no button ${label}`);
  return (button.props.onClick as () => unknown)();
};
const said = (node: Element, role = "alert") => byRole(node, role).map((e) => e.props.children);

test.each(["success", "failure"])(
  "reopening Remove for the same person ignores an earlier check's %s (T4569)",
  async (earlierOutcome) => {
    const { Users } = await kitFile("Users");
    const { ConfirmDialog } = await kitFile("ConfirmDialog");
    if (!Users || !ConfirmDialog) throw new Error("the Remove dialog components are missing");
    const currentUses = [{ field: "assignee", noun: ["case", "cases"], count: 1, required: true }];
    const earlier = Promise.withResolvers<typeof currentUses>();
    const current = Promise.withResolvers<typeof currentUses>();
    const usesOf = vi
      .fn()
      .mockReturnValueOnce(earlier.promise)
      .mockReturnValueOnce(current.promise);
    const props = { ...usersProps(vi.fn()), usesOf };
    const draw = () => render(Users, props);
    const dialog = () => {
      const [confirm] = childrenMatching(draw(), (e) => e.type === ConfirmDialog);
      if (!confirm) throw new Error("the Remove dialog is missing");
      return ConfirmDialog(confirm.props);
    };
    const state = () => {
      const node = dialog();
      const [action] = childrenMatching(
        node,
        (e) => e.type === "button" && e.props.children === "Remove user",
      );
      if (!action) throw new Error("the Remove user button is missing");
      const reasonId = action.props["aria-describedby"];
      const [reason] = childrenMatching(
        node,
        (e) => reasonId !== undefined && e.props.id === reasonId,
      );
      return {
        records: childrenMatching(node, (e) => e.type === "li").map((e) => e.props.children),
        reason: reason?.props.children,
        disabled: action.props.disabled,
      };
    };
    const native = { showModal: vi.fn(), close: vi.fn() };
    (dialog().props.ref as { current: unknown }).current = native;

    press(draw(), "Remove");
    press(dialog(), "Cancel");
    expect(native.close).toHaveBeenCalledOnce();
    press(draw(), "Remove");
    expect(native.showModal).toHaveBeenCalledTimes(2);
    expect(usesOf.mock.calls).toEqual([["u1"], ["u1"]]);
    expect(state()).toEqual({ records: [], reason: "Checking what is theirs…", disabled: true });

    current.resolve(currentUses);
    await current.promise;
    const checked = {
      records: ["1 case has Ada as assignee."],
      reason: "Choose who takes these over, then remove.",
      disabled: true,
    };
    expect(state()).toEqual(checked);

    if (earlierOutcome === "success") earlier.resolve([]);
    else earlier.reject(new Error("Offline"));
    await earlier.promise.catch(() => {});
    expect(state()).toEqual(checked);
  },
);

test("someone whose role is gone is an administrator's to change and remove", async () => {
  const { Users } = await kitFile("Users");
  if (!Users) throw new Error("the users page's component is missing");
  const left = { id: "u2", name: "", email: "carl@example.com", role: "coach" };
  const invited = { id: "i", email: "eva@example.com", expiresAt: "2999-01-01", link: "" };
  const draw = (grantable: string[]) => {
    hooks.values.clear();
    return render(Users, {
      ...usersProps(vi.fn()),
      grantable,
      users: [left],
      invitations: [{ ...invited, role: "coach" }],
    });
  };
  const buttons = (node: Element) =>
    childrenMatching(node, (e) => e.type === "button").map((e) => e.props.children);
  const roleOfCarl = (node: Element) =>
    childrenMatching(node, (e) => e.props["aria-label"] === "Role of carl@example.com");

  const admin = draw(["admin", "staff"]);
  // On the phone's card and in the table: the role as it was, not to be chosen, and those there are.
  expect(roleOfCarl(admin)).toHaveLength(2);
  const options = childrenMatching(roleOfCarl(admin)[0], (e) => e.type === "option");
  expect(options.map((o) => [o.props.children, o.props.disabled ?? false])).toEqual([
    ["coach (removed role)", true],
    ["Staff", false],
  ]);
  expect(buttons(admin).filter((b) => b === "Remove")).toHaveLength(2);
  // An invitation to it can be withdrawn, not sent again.
  expect(buttons(admin).filter((b) => b === "Withdraw")).toHaveLength(2);
  expect(buttons(admin)).not.toContain("Resend");
  expect(buttons(admin)).not.toContain("Copy link");

  const manager = draw(["staff"]);
  expect(roleOfCarl(manager)).toHaveLength(0);
  expect(buttons(manager)).not.toContain("Remove");
  expect(buttons(manager)).not.toContain("Withdraw");
  const shown = childrenMatching(manager, (e) => e.props.children === "coach (removed role)");
  // Their row and the invitation, each on the card and in the table.
  expect(shown).toHaveLength(4);
});

test.each([
  [false, "They can no longer sign in. They can be invited again."],
  [true, "They are signed out and lose their role. Sign-up is open here, so they can come back."],
])(
  "before a removal the question says what follows, with open sign-up %s",
  async (openSignUp, note) => {
    const { Users } = await kitFile("Users");
    const { ConfirmDialog } = await kitFile("ConfirmDialog");
    if (!Users || !ConfirmDialog) throw new Error("the users page's components are missing");
    const props = {
      ...usersProps(vi.fn()),
      openSignUp,
      users: [{ id: "u2", name: "", email: "carl@example.com", role: "staff" }],
    };
    const dialog = () => {
      const [confirm] = childrenMatching(render(Users, props), (e) => e.type === ConfirmDialog);
      if (!confirm) throw new Error("the Remove dialog is missing");
      return confirm;
    };
    (dialog().props.dialog as { current: unknown }).current = {
      showModal: vi.fn(),
      close: vi.fn(),
    };
    press(render(Users, props), "Remove");
    expect(dialog().props.title).toBe("Remove carl@example.com?");
    const said = childrenMatching(dialog(), (e) => e.type === "p").map((e) => e.props.children);
    expect(said).toContain(note);
  },
);

test("free times that could not be read are said so, not as none, and can be looked for again (T5168)", async () => {
  const { bindSlots } = (await kitFile("Slots")) as unknown as {
    bindSlots: (load: unknown, keys: unknown) => Component;
  };
  const load = vi
    .fn()
    .mockRejectedValueOnce(new Error("Failed to fetch"))
    .mockResolvedValue({ date: "2026-12-28", times: [] });
  const Input = bindSlots(load, { resource: "who", length: "what" });
  const draw = () =>
    render(
      (props) => {
        const slots = Input(props);
        return (slots.type as Component)(slots.props);
      },
      { id: "start", value: "", values: { what: "30" }, timeZone: "UTC", onChange: vi.fn() },
    );
  const texts = () => childrenMatching(draw(), (e) => e.type === "p").map((e) => e.props.children);

  expect(texts()).toEqual(["Looking for free times…"]);
  await vi.waitFor(() => expect(texts()).toEqual(["The free times could not be read."]));
  expect(said(draw())).toEqual(["The free times could not be read."]);
  press(draw(), "Look again");
  await vi.waitFor(() => expect(texts()).toEqual(["No free times this day."]));
  expect(said(draw())).toEqual([]);
});

test("the picker asks with the length the app fills in, and names the booking being moved (T5490)", async () => {
  const { bindSlots } = (await kitFile("Slots")) as unknown as {
    bindSlots: (load: unknown, keys: unknown) => Component;
  };
  const load = vi.fn().mockResolvedValue({ date: "2026-12-28", times: [] });
  const Input = bindSlots(load, { resource: "who", length: "what", minutes: 120 });
  render(
    (props) => {
      const slots = Input(props);
      return (slots.type as Component)(slots.props);
    },
    { id: "start", value: "", record: 7, values: { who: "1" }, timeZone: "UTC", onChange: vi.fn() },
  );
  expect(load.mock.calls[0]?.[0].data).toMatchObject({ resource: 1, length: 120, record: 7 });
});

test("a time away asks when bookings lie in it, and not when its time is as it was (T5490)", async () => {
  const { asksBooked } = (await kitFile("Slots")) as unknown as {
    asksBooked: (
      count: unknown,
      keys: unknown,
    ) => (values: Props, before?: Props) => Promise<string | undefined>;
  };
  const count = vi.fn().mockResolvedValueOnce(2).mockResolvedValueOnce(1).mockResolvedValue(0);
  const asks = asksBooked(count, { resource: "barberId", from: "from", until: "until" });
  const away = {
    barberId: 3,
    from: new Date("2026-12-28T08:00:00Z"),
    until: new Date("2026-12-28T16:00:00Z"),
  };
  expect(await asks(away)).toMatch(/^2 bookings lie in this time/);
  expect(count).toHaveBeenLastCalledWith({
    data: { resource: 3, from: away.from, until: away.until },
  });
  expect(await asks({ ...away, note: "ill" }, { ...away, note: "" })).toBeUndefined();
  expect(count).toHaveBeenCalledTimes(1);
  expect(await asks({ ...away, barberId: 4 }, away)).toMatch(/^1 booking lies/);
  expect(await asks(away)).toBeUndefined();
});

test.each([
  ["Europe/Stockholm", "09:00", "2026-12-28T09:00"],
  ["America/New_York", "03:00", "2026-12-28T03:00"],
  // Still the day before where the person is.
  ["Pacific/Pago_Pago", "Sun 21:00", "2026-12-27T21:00"],
])(
  "a time pressed by a person in %s is the time that was offered (T5461)",
  async (zone, says, text) => {
    const path = (file: string): string => `../templates/src/kit/${file}.ts`;
    const { personFrom } = await import(path("time-text"));
    const { fromInput, toInput } = await import(path("format"));
    const { bindSlots } = (await kitFile("Slots")) as unknown as {
      bindSlots: (load: unknown, keys: unknown) => Component;
    };
    const app = "Europe/Mariehamn";
    const at = "2026-12-28T08:00:00.000Z"; // 10:00 in the app
    const field = { name: "startsAt", kind: "datetime", label: "Start", required: true };
    const load = vi.fn().mockResolvedValue({ date: "2026-12-28", times: [{ at, resource: 1 }] });
    const Input = bindSlots(load, { resource: "who", length: "what" });
    let value = "";
    const draw = () =>
      render(
        (props) => {
          const slots = Input(props);
          return (slots.type as Component)(slots.props);
        },
        {
          id: "start",
          value,
          values: { what: "30", who: "1" },
          timeZone: app,
          onChange: (next: string) => {
            value = next;
          },
        },
      );
    const times = () => childrenMatching(draw(), (e) => e.props["data-part"] === "time");
    personFrom(() => ({ zone }));
    try {
      await vi.waitFor(() => expect(times()).toHaveLength(1));
      expect(times()[0]?.props).toMatchObject({ children: says, "aria-pressed": false });
      press(draw(), says);
      expect(value).toBe(text);
      // What the form stores is the moment the server offered, and the picker shows it chosen.
      expect((fromInput(field, value, app) as Date).toISOString()).toBe(at);
      expect(times().map((e) => e.props["aria-pressed"])).toEqual([true]);
      // Opened again to be changed, the booking's own time is chosen, on its own day.
      hooks.values.clear();
      hooks.effects.clear();
      value = toInput(field, new Date(at), app) as string;
      load.mockResolvedValue({ date: "2026-12-28", times: [] });
      await vi.waitFor(() => expect(times()).toHaveLength(1));
      expect(times()[0]?.props).toMatchObject({ children: says, "aria-pressed": true });
      expect(load.mock.lastCall?.[0]).toMatchObject({ data: { date: "2026-12-28", first: false } });
    } finally {
      personFrom(() => ({}));
    }
  },
);

test("an Undo that is refused says why and stays offered (T5168)", async () => {
  const { TrashNotice } = await kitFile("Trash");
  const kept = new Map([
    ["movedToTrash", JSON.stringify({ model: "Customer", id: 7, title: "Ada" })],
  ]);
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    removeItem: (key: string) => kept.delete(key),
  });
  const onUndo = vi.fn().mockRejectedValueOnce(new Error("taken:email")).mockResolvedValue({});
  const ui = { label: "Customer", fields: [{ name: "email", label: "Email" }] };
  const draw = () => render(TrashNotice as Component, { model: "Customer", ui, onUndo });
  draw();
  await press(draw(), "Undo");
  expect(said(draw())).toEqual(["Another customer already has this email."]);
  await press(draw(), "Undo");
  expect(draw()).toBeNull();
  expect(onUndo).toHaveBeenCalledTimes(2);
});

test("after an Undo the focus moves to what stays said, once it is drawn", async () => {
  const { TrashNotice } = await kitFile("Trash");
  const kept = new Map([
    ["movedToTrash", JSON.stringify({ model: "Customer", id: 7, title: "Ada" })],
  ]);
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    removeItem: (key: string) => kept.delete(key),
  });
  const frames: (() => void)[] = [];
  vi.stubGlobal("requestAnimationFrame", (frame: () => void) => frames.push(frame));
  const body = {};
  vi.stubGlobal("document", { activeElement: body, body, hasFocus: () => true });
  const focused: string[] = [];
  const target = (name: string) => ({ tabIndex: 0, focus: () => focused.push(name) });
  const attach = (node: Element) => {
    const ref = node?.props.ref as { current: unknown } | undefined;
    if (!ref) return;
    ref.current =
      node.type === "p"
        ? target("notice")
        : { closest: () => ({ querySelector: () => target("h1") }) };
  };
  const onUndo = vi.fn().mockResolvedValue({ stayed: 2 });
  const draw = () => render(TrashNotice as Component, { model: "Customer", onUndo }, attach);
  draw();
  await press(draw(), "Undo");
  // A frame may come before React has drawn.
  for (const frame of frames.splice(0)) frame();
  draw();
  expect(focused).toEqual(["notice"]);
});

test("an order page opened at its details leaves the focus; going there later moves it", async () => {
  const { OrderPage } = await kitFile("OrderPage");
  vi.stubGlobal("window", { location: { pathname: "/" } });
  vi.stubGlobal("sessionStorage", { getItem: () => '{"1":2}', setItem() {}, removeItem() {} });
  vi.stubGlobal("document", { hasFocus: () => true });
  const focus = vi.fn();
  const props = {
    title: "Menu",
    menu: { choices: [{ id: 1, name: "Soup", price: 500, available: true }], open: true },
    sections: [],
    app: { currency: "EUR" },
    ui: { fields: [] },
    least: 1,
    most: 9,
  };
  const attach = (node: Element) => {
    (node.props.ref as { current: unknown }).current = {
      querySelector: () => ({ tabIndex: 0, focus }),
    };
  };
  const draw = () => render(OrderPage as Component, props, attach);
  // Reloaded at the details: the basket is read after the first draw.
  hooks.search = { step: "details" };
  draw();
  draw();
  expect(focus).not.toHaveBeenCalled();
  hooks.search = {};
  draw();
  expect(focus).toHaveBeenCalledTimes(1);
  hooks.search = { step: "details" };
  draw();
  expect(focus).toHaveBeenCalledTimes(2);
});

test("an export that fails says so, and one that works after it clears it (T5168)", async () => {
  const { ModelTable } = (await vi.importActual("../templates/src/kit/ModelTable.tsx")) as {
    ModelTable: Component;
  };
  const exportRows = vi.fn().mockRejectedValueOnce(new Error("Offline")).mockResolvedValue([]);
  const table = render(ModelTable, {
    ui: {
      ...recordUi,
      columns: ["name"],
      fields: [
        { name: "name", label: "Name", kind: "string", get: (row: { name: string }) => row.name },
      ],
    },
    app: {},
    rows: twoRows,
    exportRows,
    exportName: "customers",
    onOpen: vi.fn(),
  });
  const [button] = childrenMatching(
    table,
    (e) => typeof e.type === "function" && e.type.name === "ExportCsv",
  );
  if (!button) throw new Error("the export is missing");
  hooks.values.clear();
  const click = vi.fn();
  vi.stubGlobal("document", { createElement: () => ({ click }) });
  vi.stubGlobal("URL", { createObjectURL: () => "blob:1", revokeObjectURL() {} });
  const draw = () => render(button.type as Component, button.props);
  const save = async () => {
    const button = () => childrenMatching(draw(), (e) => e.type === "button")[0]?.props;
    (button()?.onClick as undefined | (() => void))?.();
    await vi.waitFor(() => expect(button()?.disabled).toBe(false));
  };
  await save();
  expect(said(draw())).toEqual(["Offline"]);
  expect(click).not.toHaveBeenCalled();
  await save();
  expect(said(draw())).toEqual([]);
  expect(click).toHaveBeenCalledOnce();
});

test("Activity offers to continue the selected timer step", async () => {
  const { ActivityLog } = await kitFile("ActivityLog");
  const resumeStep = { id: 8, name: "delivery", started: "2026-03-01T10:00:00.000Z" };
  const onResumeStep = vi.fn();
  const lines = [
    {
      id: 1,
      at: new Date(0),
      who: "the timer Digest",
      action: "timer stopped at a step",
      resumeStep,
    },
    { id: 2, at: new Date(0), who: "the timer Digest", action: "timer completed" },
  ];
  await press(
    render(ActivityLog as Component, { app: {}, lines, onResumeStep }),
    "Carry on from here",
  );
  expect(onResumeStep).toHaveBeenCalledExactlyOnceWith(resumeStep);
});

test("Send again and Forget say on their line why nothing was done (T5168)", async () => {
  const { ActivityLog } = await kitFile("ActivityLog");
  const line = { at: new Date(0), who: "Ada", action: "deleted" };
  const onForget = vi.fn().mockRejectedValueOnce(new Error("Offline")).mockResolvedValue(undefined);
  const draw = () =>
    render(ActivityLog as Component, {
      app: {},
      lines: [
        { ...line, id: 1, resend: { mail: 4 } },
        { ...line, id: 2, forget: { model: "Customer", id: 9 } },
      ],
      onResend: vi.fn().mockRejectedValue(new Error("")),
      onForget,
    });
  // Each refusal by the line it stands on.
  const refused = () =>
    childrenMatching(draw(), (e) => e.type === "li").map((li) => said(li).join());

  await press(draw(), "Send again");
  expect(refused()).toEqual(["Something went wrong. Please try again.", ""]);
  await press(draw(), "Forget in the log");
  expect(refused()).toEqual(["", "Offline"]);
  await press(draw(), "Forget in the log");
  expect(refused()).toEqual(["", ""]);
});

test("a key that could not be revoked says so on its row (T5168)", async () => {
  const { Keys } = await kitFile("Keys");
  vi.stubGlobal("confirm", () => true);
  const onRevoke = vi.fn().mockRejectedValueOnce(new Error("Offline")).mockResolvedValue(undefined);
  const key = { role: "admin", prefix: "sk", expiresAt: null, lastUsedAt: null, revokedAt: null };
  const draw = () =>
    render(Keys as Component, {
      keys: [
        { ...key, id: 1, name: "Shop" },
        { ...key, id: 2, name: "Till" },
      ],
      roles: [{ value: "admin", label: "Admin" }],
      use: { app: "Shop" },
      onMake: vi.fn(),
      onRevoke,
    });
  const refused = () =>
    childrenMatching(draw(), (e) => e.props["data-part"] === "key-row").map((row) =>
      said(row).join(),
    );
  await press(draw(), "Revoke");
  expect(refused()).toEqual(["Offline", ""]);
  await press(draw(), "Revoke");
  expect(refused()).toEqual(["", ""]);
});

test("an action on the chosen that asks for values keeps its form open when it is refused (T5168)", async () => {
  const { SelectionBar } = await kitFile("SelectionBar");
  const { ActionButton } = await kitFile("ActionButton");
  const { Dialog } = await kitFile("Dialog");
  const { ModelForm } = await kitFile("ModelForm");
  const run = vi.fn().mockRejectedValueOnce(new Error("in-use:2"));
  const onDone = vi.fn(async () => {});
  const bar = (ask: unknown) =>
    render(SelectionBar as Component, {
      count: 2,
      noun: ["customer", "customers"],
      actions: [{ label: "Move", applies: 2, ask, run }],
      deletable: 0,
      titleOf: () => "Bo",
      app: {},
      onDone,
    });
  const action = (ask: unknown) => {
    const [button] = childrenMatching(bar(ask), (e) => e.type === ActionButton);
    if (!button) throw new Error("the action is missing");
    return button.props;
  };

  // With values asked for: the form is told, and its dialog stays open.
  const asked = action({ ui: recordUi, schema: {} });
  hooks.values.clear();
  const draw = () => render(ActionButton as Component, asked);
  const [dialog] = childrenMatching(draw(), (e) => e.type === Dialog);
  const window = { open: false, close: vi.fn(), showModal: () => (window.open = true) };
  (dialog?.props.ref as { current: unknown }).current = window;
  const [opener] = childrenMatching(draw(), (e) => e.type === "button");
  if (!opener) throw new Error("the action has no opener");
  await (opener.props.onClick as () => unknown)();
  const [form] = childrenMatching(draw(), (e) => e.type === ModelForm);
  const submit = form?.props.onSubmit as (values: unknown) => Promise<void>;
  await expect(submit({ to: "Lund" })).rejects.toThrow("Bo");
  expect(window.close).not.toHaveBeenCalled();
  expect(onDone).not.toHaveBeenCalled();
  run.mockResolvedValueOnce({ changed: 2, skipped: 0 });
  await submit({ to: "Lund" });
  expect(window.close).toHaveBeenCalledOnce();
  expect(onDone).toHaveBeenCalledOnce();

  // Without: the bar says it, as before.
  hooks.values.clear();
  run.mockRejectedValueOnce(new Error("Offline"));
  await (action(undefined).onRun as () => Promise<void>)();
  expect(said(bar(undefined))).toEqual(["Offline"]);
});

test("an action that asks for a person this person may not choose says so and opens no form", async () => {
  const { ActionButton } = await kitFile("ActionButton");
  const { Dialog } = await kitFile("Dialog");
  const foreman = { name: "foremanId", label: "Foreman", kind: "user", required: false };
  const pressed = async (fields: unknown[], people: unknown) => {
    hooks.values.clear();
    const draw = () =>
      render(ActionButton as Component, {
        label: "Hand over",
        onRun: vi.fn(),
        ask: { ui: { ...recordUi, fields }, loadOptions: async () => ({ foremanId: people }) },
      });
    const [dialog] = childrenMatching(draw(), (e) => e.type === Dialog);
    const showModal = vi.fn();
    (dialog?.props.ref as { current: unknown }).current = { showModal };
    const [button] = childrenMatching(draw(), (e) => e.type === "button");
    if (!button) throw new Error("no button");
    await (button.props.onClick as () => unknown)();
    // The choices are loaded first.
    await vi.waitFor(() => expect(showModal.mock.calls.length + said(draw()).length).toBe(1));
    return { opened: showModal.mock.calls.length, said: said(draw()) };
  };
  const refused = {
    opened: 0,
    said: ["Foreman must be filled in, and your role may not choose it. Ask someone who may."],
  };
  const note = { name: "note", label: "Note", kind: "string", required: false };
  expect(await pressed([foreman], null)).toEqual(refused);
  expect(await pressed([note, { ...foreman, required: true }], null)).toEqual(refused);
  // Given the people, or with something else to fill in, it opens.
  expect(await pressed([foreman], [{ value: 7, label: "Bo" }])).toEqual({ opened: 1, said: [] });
  expect(await pressed([note, foreman], null)).toEqual({ opened: 1, said: [] });
});

test("a visitor whose connection drops at Pay reads the app's words (T5170)", async () => {
  const { PayLink } = await kitFile("PayLink");
  vi.stubGlobal("window", { location: { assign: vi.fn() } });
  const pay = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch"));
  pay.mockRejectedValueOnce(new Error("This link has ended."));
  const shown = { state: "open", amount: 1200, currency: "EUR", description: "Invoice 7" };
  const draw = () => render(PayLink as Component, { shown, pay });
  const click = async () => {
    const [button] = childrenMatching(draw(), (e) => e.type === "button");
    if (!button) throw new Error("no Pay button");
    await (button.props.onClick as () => Promise<void>)();
    return said(draw());
  };
  expect(await click()).toEqual(["Something went wrong. Please try again."]);
  // What the app itself answers is still said as it came.
  expect(await click()).toEqual(["This link has ended."]);
});

const ONCE = { "x-once": "one" };

/** The order page over a tab's storage, with two things to choose. */
async function orderPage(props: Props = {}, kept = new Map<string, string>()) {
  const { OrderPage } = await kitFile("OrderPage");
  const { ModelForm } = await kitFile("ModelForm");
  vi.stubGlobal("window", {
    location: { pathname: "/", assign: vi.fn() },
    setInterval: vi.fn(),
    clearInterval: vi.fn(),
    clearTimeout: vi.fn(),
  });
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
    removeItem: (key: string) => kept.delete(key),
  });
  hooks.search = {};
  const draw = () => {
    // The kept basket is read once the page is running, so it is drawn again after its effects.
    const node = () =>
      render(OrderPage as Component, {
        menu: {
          open: true,
          opens: null,
          earliest: null,
          choices: [
            { id: 1, name: "Soup", price: 900, available: true },
            { id: 2, name: "Bread", price: 300, available: true },
          ],
        },
        app: { name: "Kiosk", currency: "EUR", timeZone: "Europe/Helsinki" },
        ui: { label: "Order", fields: [{ name: "wanted", label: "Wanted", kind: "datetime" }] },
        sections: [],
        least: 1,
        most: 99,
        wanted: "wanted",
        place: vi.fn(),
        ...props,
      });
    node();
    return node();
  };
  const press = (label: string) => {
    const [button] = childrenMatching(
      draw(),
      (e) => e.props["aria-label"] === label || e.props.children === label,
    );
    if (!button) throw new Error(`no ${label}`);
    if (!button.props.disabled) (button.props.onClick as () => void)();
  };
  const form = () => childrenMatching(draw(), (e) => e.type === ModelForm)[0];
  const submit = async (values = {}) =>
    (form()?.props.onSubmit as ((v: unknown, once: object) => Promise<void>) | undefined)?.(
      values,
      ONCE,
    );
  return { draw, press, form, submit, kept };
}

test("a refused order reaches the form, which says it at its field (T5170)", async () => {
  const refused = new Error("taken:number");
  const page = await orderPage({ place: vi.fn().mockRejectedValue(refused) });
  page.press("Add Soup");
  page.press("Order");
  await expect(page.submit()).rejects.toBe(refused);
  // What was chosen is still there to send again.
  expect(page.form()).toBeDefined();
  expect(page.kept.get("order:/")).toBe('{"1":1}');
});

test("after a lost answer the same order can be sent again; only a refusal reads the menu anew", async () => {
  hooks.invalidate.mockClear();
  const place = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch"));
  const page = await orderPage({ place });
  page.press("Add Soup");
  page.press("Order");
  await expect(page.submit()).rejects.toThrow(TypeError);
  expect(hooks.invalidate).not.toHaveBeenCalled();
  place.mockRejectedValueOnce(new Error("sold-out:Soup"));
  await expect(page.submit()).rejects.toThrow("sold-out");
  expect(place.mock.calls[1]).toEqual(place.mock.calls[0]);
  expect(hooks.invalidate).toHaveBeenCalledOnce();
});

test("the basket outlives the page, and the details are a step of the address", async () => {
  const page = await orderPage();
  page.press("Add Soup");
  page.press("Add Soup");
  page.press("Order");
  expect(hooks.search).toEqual({ step: "details" });
  expect(page.form()).toBeDefined();
  // Back: the address without the step, and what was chosen.
  hooks.search = {};
  expect(page.form()).toBeUndefined();
  expect(JSON.stringify(page.draw())).toContain("2 items");
  // Loaded again, in the same tab.
  hooks.values.clear();
  hooks.effects.clear();
  const again = await orderPage({}, page.kept);
  expect(JSON.stringify(again.draw())).toContain("2 items");
  // An order's step with nothing chosen shows what there is to choose.
  hooks.values.clear();
  hooks.effects.clear();
  const empty = await orderPage();
  hooks.search = { step: "details" };
  expect(empty.form()).toBeUndefined();
});

test("the step to the details and back keeps the other parts' place in the address", async () => {
  const page = await orderPage();
  hooks.search = { month: "2026-10" };
  page.press("Add Soup");
  page.press("Order");
  expect(hooks.search).toEqual({ month: "2026-10", step: "details" });
  (page.form()?.props.onCancel as (() => void) | undefined)?.();
  expect(hooks.search).toStrictEqual({ month: "2026-10", step: undefined });
});

test("a placed order is told as it was stored, and its basket is empty", async () => {
  const place = vi.fn().mockResolvedValue({
    number: 7,
    lines: [{ name: "Soup of the day", quantity: 2, price: 1100 }],
  });
  const page = await orderPage({ place });
  page.press("Add Soup");
  page.press("Add Soup");
  page.press("Order");
  await page.submit();
  expect(place).toHaveBeenCalledWith({}, [{ id: 1, quantity: 2 }], ONCE);
  const shown = JSON.stringify(page.draw());
  expect(shown).toContain("Soup of the day");
  // Twice the price of the moment, not twice what the menu said.
  expect(shown).toMatch(/22[.,]00/);
  expect(shown).not.toMatch(/18[.,]00/);
  expect(page.kept.size).toBe(0);
});

test("one thing is ordered from the least to the most its lines take", async () => {
  const page = await orderPage({ least: 2, most: 3 });
  const chosen = () => page.kept.get("order:/");
  page.press("Add Soup");
  expect(chosen()).toBe('{"1":2}');
  page.press("Add Soup");
  page.press("Add Soup");
  expect(chosen()).toBe('{"1":3}');
  page.press("Remove one Soup");
  page.press("Remove one Soup");
  expect(chosen()).toBeUndefined();
});

test("a wanted time is said at its field: the earliest beforehand, and why one is refused", async () => {
  const at = "2026-10-12T08:25:00.000Z";
  const page = await orderPage({
    menu: {
      open: true,
      opens: null,
      earliest: at,
      choices: [{ id: 1, name: "Soup", price: 900, available: true }],
    },
  });
  page.press("Add Soup");
  page.press("Order");
  const { fields = [] } = (page.form()?.props.ui ?? {}) as { fields?: Props[] };
  expect(fields[0]).toMatchObject({ earliest: at });
  expect(fields[0]?.help).toBeUndefined();
  expect(fields[0]?.hint).toMatch(/^The earliest time is Mon.*Oct.*, 11:25\.$/);
  const path: string = "../templates/src/kit/refusal.ts";
  const { refusalText, wrongFields } = (await import(path)) as {
    refusalText: (e: unknown, fallback: string, on?: object) => string;
    wrongFields: (f: unknown, e: unknown, label: string, zone?: string) => Record<string, string>;
  };
  const said = (code: string) =>
    wrongFields(fields, new Error(code), "Order", "Europe/Helsinki").wanted;
  // One sentence: what is wrong, and the next time that can be had.
  expect(said(`too-early:wanted:${at}`)).toMatch(
    /^That is too soon: the next possible time is Mon.*Oct.*, 11:25\.$/,
  );
  expect(said(`outside-hours:wanted:${at}`)).toMatch(
    /^We are closed then: the next possible time is Mon.*Oct.*, 11:25\.$/,
  );
  expect(said(`too-late:wanted:${at}`)).toMatch(
    /^That is too late: the last possible time is .+\.$/,
  );
  expect(said("outside-hours:wanted")).toBe("We are closed then: choose a time when we are open.");
  expect(refusalText(new Error("order-item"), "")).toMatch(/no longer offered/);
  expect(refusalText(new Error("order-closed"), "")).toBe("Closed");
});

const bakery = (menu: Props = {}) => {
  const day = [[420, 1020]];
  return {
    menu: {
      open: true,
      opens: null,
      earliest: null,
      choices: [{ id: 1, name: "Bun", price: 900, available: true }],
      ...menu,
    },
    hours: { tue: day, wed: day, thu: day, fri: day, sat: day },
    shop: { name: "Kringlan", address: "Storgatan 5\n123 45 Norrtälje" },
    place: vi.fn().mockResolvedValue({
      number: 1009,
      lines: [{ name: "Bun", quantity: 1, price: 900 }],
    }),
  };
};
/** The bakery's page at its details, and what its field for the time says under it. */
async function bakeryDetails(menu?: Props) {
  const page = await orderPage(bakery(menu));
  page.press("Add Bun");
  page.press("Order");
  const ui = page.form()?.props.ui as { fields: Props[] } | undefined;
  return { ...page, help: ui?.fields[0]?.help };
}

test("the form says the opening hours before a time is chosen, and the receipt the time and the place", async () => {
  const page = await bakeryDetails();
  expect(page.help).toBe("Open Tuesday to Saturday 07:00 to 17:00.");
  await page.submit({ wanted: new Date("2027-01-05T08:00:00Z") });
  const receipt = childrenMatching(page.draw(), (e) => e.type === "dt" || e.type === "dd");
  expect(receipt.map((e) => e.props.children)).toEqual([
    "Wanted",
    expect.stringMatching(/^Tue.*Jan.*, 10:00$/),
    "Kringlan",
    "Storgatan 5\n123 45 Norrtälje",
  ]);
});

test("opened and closed by hand, the form does not say the weekly hours", async () => {
  expect((await bakeryDetails({ byHand: true })).help).toBeUndefined();
});

test("a choice from a search keeps its name when the next search does not include it", async () => {
  vi.useFakeTimers();
  const search = vi
    .fn()
    .mockResolvedValueOnce([{ value: 5000, label: "Last client" }])
    .mockResolvedValue([]);
  const props = { value: "", options: [] };
  const box = await searchCombobox(search, props);
  box.event("onClick");
  expect(box.status()).toBe("Loading…");
  await vi.advanceTimersByTimeAsync(0);
  expect(box.options()).toHaveLength(1);
  box.event("onKeyDown", { key: "ArrowDown", preventDefault() {} });
  box.event("onKeyDown", { key: "Enter", preventDefault() {} });
  expect(box.onChange).toHaveBeenCalledExactlyOnceWith("5000");
  props.value = "5000";
  expect(box.input().value).toBe("Last client");
  box.event("onClick");
  box.event("onChange", { target: { value: "different" } });
  expect(box.status()).toBe("Loading…");
  await vi.advanceTimersByTimeAsync(250);
  expect(search).toHaveBeenLastCalledWith("different");
  expect(box.options()).toEqual([]);
  box.event("onBlur");
  expect(box.input().value).toBe("Last client");
});

test("an externally filled reference looks up its name once and ignores a late answer", async () => {
  const late = Promise.withResolvers<string>();
  const resolve = vi.fn().mockReturnValueOnce(late.promise).mockResolvedValue("Second");
  const props = { value: "1", options: [], resolve };
  const box = await searchCombobox(vi.fn(), props);
  box.draw();
  props.value = "2";
  box.draw();
  await Promise.resolve();
  late.resolve("First");
  await Promise.resolve();
  expect(box.input().value).toBe("Second");
  expect(resolve.mock.calls).toEqual([["1"], ["2"]]);
});

test("a reference keeps the requested name if a lookup now returns a small list", async () => {
  const { FieldInput } = await vi.importActual<{ FieldInput: Component }>(
    "../templates/src/kit/FieldInput.tsx",
  );
  const find = vi.fn().mockResolvedValue({
    rows: [
      { value: 1, label: "First" },
      { value: 2, label: "Second" },
    ],
  });
  const input = FieldInput({
    field: { name: "clientId", kind: "relation" },
    value: "2",
    options: { clientId: { search: true, rows: [], find } },
  });
  const resolve = input.props.resolve as (id: string) => Promise<string>;
  expect(await resolve("2")).toBe("Second");
  expect(find).toHaveBeenCalledWith({ id: 2 });
  expect(await resolve("3")).not.toBe("First");
});

test("closing holds the details form and the tab keeps its basket", async () => {
  const menu = {
    open: true,
    opens: null,
    until: null,
    note: "Winter menu",
    choices: [{ id: 1, name: "Soup", price: 900, available: true }],
  };
  vi.stubGlobal("document", { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  const page = await orderPage({ menu });
  page.press("Add Soup");
  page.press("Order");
  expect(page.form()?.props.hold).toBe(false);
  menu.open = false;
  menu.note = "Sold out";
  expect(page.form()?.props.hold).toBe(true);
  const status = byRole(page.draw(), "status")[0];
  expect(status && childrenMatching(status, (e) => e.props.children === "Sold out")).toHaveLength(
    1,
  );
  const kept = "Your order is kept. You can send it when we open again.";
  expect(childrenMatching(status, (e) => e.props.children === kept)).toHaveLength(1);
  expect(page.kept.get("order:/")).toBe('{"1":1}');
  menu.open = true;
  expect(childrenMatching(page.draw(), (e) => e.props.children === kept)).toHaveLength(0);
  expect(page.form()?.props.hold).toBe(false);
});
