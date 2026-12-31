// What a record's page shows is what the record holds, on the server and in the browser. Each
// component runs on a small stand-in for React, as in kit-feedback.test.ts.
import { expect, test, vi } from "vitest";
import { TEMPLATES } from "./templates.gen.js";

type Props = Record<string, unknown>;
type Element = { type: unknown; props: Props };
type Component = (props: Props) => Element;
const page = vi.hoisted(() => ({ loaded: false, redraws: 0 }));

vi.mock("react", () => ({
  useSyncExternalStore: (_: unknown, now: () => unknown, sent: () => unknown) => {
    // What calls it is drawn again once the page has loaded, when the two differ.
    if (now() !== sent()) page.redraws++;
    return page.loaded ? now() : sent();
  },
}));
const element = (type: unknown, props: Props) => ({ type, props });
vi.mock("react/jsx-runtime", () => ({ jsx: element, jsxs: element, Fragment: "fragment" }));
vi.mock("react/jsx-dev-runtime", () => ({ jsxDEV: element, Fragment: "fragment" }));
vi.mock("#/components/ui/badge", () => ({ Badge: "span" }));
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
vi.mock("#/lib/utils", () => ({ cn: () => "" }));
vi.mock("lucide-react", () => ({ ChevronDown: "svg", X: "svg" }));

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
const kit = async (file: string) =>
  (await import(`../templates/src/kit/${file}`)) as Record<string, Component>;

test("without a zone a page writes its times in UTC until it has loaded, then on the browser's clock", async () => {
  const { useTextZone } = (await kit("text-zone.ts")) as unknown as {
    useTextZone(zone?: string): string | undefined;
  };
  const { RecordSummary } = await kit("RecordSummary.tsx");
  const summary = (timeZone?: string) =>
    text(
      RecordSummary?.({
        ui: { fields: [{ name: "at", label: "At", kind: "datetime" }] },
        app: { timeZone },
        row: { id: 1, at: "2026-12-20T23:30:00Z" },
        dates: ["at"],
        place: "header",
      }),
    );
  // As the server sends it and the browser first draws it, wherever each of them is.
  page.loaded = false;
  expect(useTextZone()).toBe("UTC");
  expect(summary()).toContain("20 Dec 2026, 23:30");
  expect(summary("Asia/Tokyo")).toContain("21 Dec 2026, 08:30");
  page.loaded = true;
  expect(useTextZone()).toBeUndefined();
  expect(useTextZone("Asia/Tokyo")).toBe("Asia/Tokyo");
  expect(summary("Asia/Tokyo")).toContain("21 Dec 2026, 08:30");
});

test("what was typed before the page had loaded stays: only a shown time is drawn again, and only without a zone", async () => {
  const { useTextZone } = (await kit("text-zone.ts")) as unknown as {
    useTextZone(zone?: string): string | undefined;
  };
  const redraws = (draw: () => unknown) => {
    page.redraws = 0;
    const drawn = draw();
    return { drawn, count: page.redraws };
  };
  page.loaded = false;
  expect(redraws(() => useTextZone("Asia/Tokyo")).count).toBe(0);
  expect(redraws(() => useTextZone()).count).toBe(1);
  // A conversation holds the reply being written: its messages' times are parts of their own.
  const { Thread } = await kit("Thread.tsx");
  const { InTextZone } = await kit("text-zone.ts");
  const thread = redraws(() =>
    Thread?.({
      ui: { fields: [] },
      app: {},
      rows: [{ id: 1, createdAt: "2026-12-20T23:30:00Z", content: "Hello" }],
      text: "content",
      empty: "",
      reply: vi.fn(),
    }),
  );
  expect(thread.count).toBe(0);
  const times = all(thread.drawn).filter((e) => e.type === InTextZone);
  expect(times.map((e) => text(InTextZone?.(e.props)))).toEqual(["20 Dec 2026, 23:30"]);
  // A time shown as the writer, a badge or a file's name is written like the message's own.
  const at = (name: string) => ({
    name,
    label: name,
    kind: "datetime",
    get: (row: Props) => row[name],
  });
  const parts = redraws(() =>
    Thread?.({
      ui: { fields: ["by", "due", "file", "none"].map(at) },
      app: {},
      rows: [
        {
          id: 1,
          createdAt: "2026-12-20T23:30:00Z",
          by: "2026-12-20T23:31:00Z",
          due: "2026-12-20T23:32:00Z",
          file: "2026-12-20T23:33:00Z",
        },
      ],
      text: "content",
      writer: "by",
      badges: ["due", "none"],
      files: ["file", "none"],
      empty: "",
      reply: vi.fn(),
    }),
  );
  expect(parts.count).toBe(0);
  expect(
    all(parts.drawn)
      .filter((e) => e.type === InTextZone)
      .map((e) => text(InTextZone?.(e.props))),
  ).toEqual(["31", "30", "32", "33"].map((minute) => `20 Dec 2026, 23:${minute}`));
  // So for the form and the rows of a list, which hold every value that is being typed.
  for (const file of ["ModelForm.tsx", "RecordView.tsx", "InlineRows.tsx", "Thread.tsx"])
    expect(TEMPLATES[`src/kit/${file}`], file).not.toMatch(/\buseText(App|Zone)\(/);
});

test.each([
  ["a list", undefined],
  ["radio buttons", "radio"],
])("a value that is no choice any more is shown as it is stored, in %s", async (_, control) => {
  const { FieldInput } = await kit("FieldInput.tsx");
  const choices = [
    { value: "groceries", label: "Groceries" },
    { value: "rent", label: "Rent" },
  ];
  const offered = (value: string) => {
    const drawn = FieldInput?.({
      field: { name: "kind", label: "Kind", kind: "choice", required: true, control, choices },
      id: "kind",
      value,
      invalid: false,
      onChange: vi.fn(),
    }) as Element;
    if (control === "radio") return (drawn.props.choices as typeof choices).map((c) => c.label);
    return all(drawn)
      .filter((e) => e.type === "option")
      .map(text);
  };
  expect(offered("food")).toEqual(["food", "Groceries", "Rent"]);
  expect(offered("rent")).toEqual(["Groceries", "Rent"]);
  expect(offered("")).toEqual(["Groceries", "Rent"]);
});

test("a time the change to summer time skips is saved as another, and the field says which", async () => {
  const { FieldInput } = await kit("FieldInput.tsx");
  const says = (value: string, timeZone = "Europe/Mariehamn") => {
    const drawn = FieldInput?.({
      field: { name: "at", label: "At", kind: "datetime" },
      id: "at",
      value,
      invalid: false,
      timeZone,
      onChange: vi.fn(),
    }) as Element;
    const input = all(drawn).find((e) => e.type === "input");
    const note = all(drawn).find((e) => e.props.id === "at-skipped");
    expect(input?.props["aria-describedby"]).toBe(note && "at-skipped");
    return text(note);
  };
  expect(says("2027-03-28T03:30")).toBe(
    "The clocks go forward then, so there is no such time: 28 Mar 2027, 04:30 is saved.",
  );
  // Each side of it, a time that comes twice, another zone, and a year still being typed.
  for (const at of [
    "2027-03-28T02:59",
    "2027-03-28T04:00",
    "2027-10-31T03:30",
    "0202-03-28T03:30",
    "",
  ])
    expect(says(at), at).toBe("");
  expect(says("2027-03-28T03:30", "UTC")).toBe("");
});
