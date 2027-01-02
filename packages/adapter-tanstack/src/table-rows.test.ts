// What a list's row says and shows to someone who hears it, works it with a finger, or reads it as a
// card (T5585): the buttons name their record, the checkbox is easy to hit, and a card whose row
// does not open has every column.
import { expect, test, vi } from "vitest";

// csv-read.ts is core's csv.ts, copied into each app (scripts/embed.mjs).
vi.mock("./csv-read", () => import("../../core/src/csv.js"));

type Props = Record<string, unknown>;
type Element = { type: unknown; props: Props };
type Context = { value: unknown };

vi.mock("react", () => ({
  Children: { toArray: (children: unknown) => [children].flat().filter(Boolean) },
  createContext: (value: unknown): Context => ({ value }),
  useContext: (context: Context) => context.value,
  useState: (initial?: unknown) => [initial, () => {}],
  useRef: (current: unknown) => ({ current }),
  useEffect: () => {},
  useEffectEvent: (effect: unknown) => effect,
  useLayoutEffect: () => {},
  useId: () => "id",
  useSyncExternalStore: (_: unknown, now: () => unknown) => now(),
}));
const element = (type: unknown, props: Props) => ({ type, props });
vi.mock("react-dom", () => ({ flushSync: (change: () => unknown) => change() }));
vi.mock("react/jsx-runtime", () => ({ jsx: element, jsxs: element, Fragment: "fragment" }));
vi.mock("react/jsx-dev-runtime", () => ({ jsxDEV: element, Fragment: "fragment" }));
vi.mock("lucide-react", () =>
  Object.fromEntries(
    "ArrowDown ArrowUp ChevronDown ChevronLeft ChevronRight Download Ellipsis Heart ImageIcon X"
      .split(" ")
      .map((name) => [name, "svg"]),
  ),
);
vi.mock("@tanstack/react-router", () => ({
  Link: "a",
  useRouter: () => ({ invalidate() {} }),
}));
vi.mock("#/components/ui/badge", () => ({ Badge: "span" }));
vi.mock("#/components/ui/button", () => ({ Button: "button", buttonVariants: () => "" }));
vi.mock("#/components/ui/card", () => ({ Card: "section" }));
vi.mock("#/components/ui/input", () => ({
  Input: "input",
  Label: "label",
  NativeSelect: "select",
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
vi.mock("../templates/src/kit/ModelForm", () => ({ ModelForm: "form" }));

/** What a component draws as plain elements, the kit's own drawn out and a context's value given. */
const draw = (node: unknown): Element[] => {
  if (Array.isArray(node)) return node.flatMap(draw);
  if (typeof node === "string" || typeof node === "number")
    return [{ type: "text", props: { text: String(node) } }];
  if (!node || typeof node !== "object") return [];
  const { type, props } = node as Element;
  if (typeof type === "function") return draw(type(props));
  if (type && typeof type === "object") {
    const context = type as Context;
    const before = context.value;
    context.value = props.value;
    const inside = draw(props.children);
    context.value = before;
    return inside;
  }
  return [{ type, props: { ...props, children: draw(props.children) } }];
};
const all = (nodes: Element[]): Element[] =>
  nodes.flatMap((e) => [e, ...all((e.props.children as Element[] | undefined) ?? [])]);
const text = (e: Element): string =>
  all([e])
    .map((x) => x.props.text ?? "")
    .join("");
const part = (nodes: Element[], name: string) =>
  all(nodes).filter((e) => e.props["data-part"] === name);
const classes = (e: Element | undefined) => String(e?.props.className).split(" ");

const kit = async (file: string) =>
  (await import(`../templates/src/kit/${file}.tsx`)) as Record<string, (props: Props) => unknown>;

const field = (name: string, kind: string, label = name) => ({
  name,
  label,
  kind,
  required: false,
  get: (row: Props) => row[name],
});
const ui = {
  model: "Task",
  label: "Task",
  pluralLabel: "Tasks",
  titleField: "name",
  columns: ["name", "place", "size", "contact", "count", "weight"],
  fields: [
    field("name", "string", "Name"),
    field("place", "string", "Place"),
    field("size", "string", "Size"),
    field("contact", "string", "Contact"),
    field("phone", "string", "Phone"),
    field("count", "int", "Count"),
    field("weight", "int", "Weight"),
    field("order", "int", "Order"),
  ],
};
const rows = [
  { id: 1, name: "Ada", place: "Hall", size: "Wide", contact: "Cy", phone: "123", count: 4 },
  { id: 2, name: "Bo", place: "Yard", size: "Slim", contact: "Di", phone: "456", count: 5 },
];
const table = async (more: Props = {}) => {
  const { ModelTable } = await kit("ModelTable");
  const drawn = draw(element(ModelTable, { ui, app: {}, rows, ...more }));
  const row = part(drawn, "row");
  return {
    drawn,
    cards: row.filter((e) => e.type === "li"),
    lines: row.filter((e) => e.type === "tr"),
  };
};

test("the cell with the record's name heads its row, and no other does", async () => {
  const { lines } = await table();
  expect(
    lines.map((line) => all([line]).filter((e) => e.type === "th" && e.props.scope === "row")),
  ).toMatchObject([[{ props: { "data-field": "name" } }], [{ props: { "data-field": "name" } }]]);
  // A list without the name's column: the first one, which opens the record too.
  const other = await table({ columns: ["place", "size"] });
  const heads = all(other.lines).filter((e) => e.props.scope === "row");
  expect(heads.map(text)).toEqual(["Hall", "Yard"]);
});

test("a row's buttons are described by their record, on the card and in the table", async () => {
  const { ActionButton } = await kit("ActionButton");
  const { Overflow } = await kit("Overflow");
  const action = (label: string, help?: string) =>
    element(ActionButton, { key: label, label, help, onRun: async () => {} });
  const { cards, lines } = await table({
    rowActions: () =>
      element(Overflow, {
        inRow: true,
        children: [action("Approve", "Mails them."), action("Decline"), action("Later")],
      }),
  });
  const described = (row: Element) =>
    all([row])
      .filter((e) => e.type === "button" || e.type === "summary")
      .map((e) => [e.props["aria-label"] ?? text(e), e.props["aria-description"]]);
  const ofRecord = (name: string) => [
    // The description takes the title's place for a screen reader, so it has the help too.
    ["Approve", `${name}. Mails them.`],
    ["More", name],
    ["Decline", name],
    ["Later", name],
  ];
  expect(cards.map(described)).toEqual([ofRecord("Ada"), ofRecord("Bo")]);
  expect(lines.map(described)).toEqual([ofRecord("Ada"), ofRecord("Bo")]);
});

test("outside a list a button has no record to name", async () => {
  const { ActionButton } = await kit("ActionButton");
  const { Overflow } = await kit("Overflow");
  const button = element(ActionButton, { label: "Approve", help: "Mails them.", onRun: vi.fn() });
  const drawn = all(draw([button, element(Overflow, { all: true, children: [button] })]));
  const found = drawn.filter((e) => e.type === "button" || e.type === "summary");
  expect(found).toHaveLength(3);
  for (const e of found) expect(e.props["aria-description"]).toBeUndefined();
});

test("Users: each button says whom it is about", async () => {
  const { Users } = await kit("Users");
  const invitation = { role: "member", expiresAt: "2999-01-01", link: "https://app.example/i" };
  const drawn = draw(
    element(Users, {
      viewerId: "me",
      roles: [{ value: "member", label: "Member" }],
      users: [
        { id: "a", name: "Kim Ek", email: "kim@one.example", role: "member" },
        { id: "b", name: "Kim Ek", email: "kim@two.example", role: "member" },
      ],
      invitations: [
        { id: "c", email: "ada@one.example", ...invitation },
        { id: "d", email: "bo@one.example", ...invitation },
      ],
    }),
  );
  const people = ["Kim Ek, kim@one.example", "Kim Ek, kim@two.example"];
  const invited = ["ada@one.example", "bo@one.example"];
  const about = (name: string) =>
    all(drawn)
      .filter((e) => e.type === "button" && text(e) === name)
      .map((e) => e.props["aria-description"]);
  // Once on the phone's cards, once in the table.
  expect(about("Remove")).toEqual([...people, ...people]);
  for (const name of ["Copy link", "Resend", "Withdraw"])
    expect(about(name)).toEqual([...invited, ...invited]);
});

test("in the table the checkbox's label fills its cell, over the row's own link", async () => {
  const { lines } = await table({
    onOpen: () => {},
    selection: { ids: new Set(), onChange: () => {} },
  });
  for (const line of lines) {
    const cell = all([line]).find((e) => e.type === "td");
    const label = all([line]).find((e) => e.type === "label");
    expect(cell?.props.children).toEqual([label]);
    expect(classes(cell)).toContain("relative");
    expect(classes(label)).toEqual(expect.arrayContaining(["absolute", "inset-0", "z-10"]));
    expect(all([label as Element]).some((e) => e.props["data-part"] === "select")).toBe(true);
    // The link is stretched over the row and has no place of its own in the pile.
    const [open] = part([line], "record-open");
    expect(classes(open)).toContain("after:inset-0");
    expect(classes(open).filter((name) => name.includes("z-"))).toEqual([]);
  }
});

test("a card whose row does not open has every column, each it did not have with its label", async () => {
  const { cards } = await table({ below: { contact: "phone" } });
  const fields = part([cards[0] as Element], "card-fields");
  expect(fields).toHaveLength(1);
  const said = all(fields).filter((e) => e.type === "dt" || e.type === "dd");
  expect(said.map(text)).toEqual(["Size", "Wide", "Contact", "Cy", "Phone", "123", "Weight", "—"]);
  // What the card had already, once.
  for (const value of ["Ada", "Hall", "4"])
    expect(text(cards[0] as Element).split(value)).toHaveLength(2);
});

test("a card whose row opens stays short, and so does one that lacks nothing", async () => {
  for (const more of [
    { onOpen: () => {} },
    { href: (row: Props) => `/tasks/${row.id}` },
    { columns: ["name", "place", "count"] },
  ])
    expect(part((await table(more)).drawn, "card-fields")).toEqual([]);
});

test("the number that only sets the list's order stays off the card", async () => {
  const { cards } = await table({
    columns: ["name", "place", "size", "order"],
    orderedBy: "order",
  });
  expect(
    all(part(cards, "card-fields"))
      .filter((e) => e.type === "dt")
      .map(text),
  ).toEqual(["Size", "Size"]);
});

test("phone cards can reorder contact details and leave the badge and mark on the wide table", async () => {
  const email = "contact@long-company.example.test";
  const phone = "+358 123 456 789 012";
  const { cards, lines } = await table({
    ui: {
      ...ui,
      fields: [
        ...ui.fields.filter((f) => f.name !== "phone"),
        field("phone", "phone"),
        field("email", "email"),
        field("segment", "choice"),
      ],
    },
    rows: [{ id: 1, name: "Ada", segment: "Retail", phone, email }],
    columns: ["name", "segment", "email"],
    below: { email: "phone" },
    mark: "initials",
    phone: { fields: ["phone", "email"], mark: "none" },
  });
  const [detail] = part(cards, "phone-fields");
  expect(
    detail &&
      all([detail])
        .filter((e) => e.type === "dd")
        .map(text),
  ).toEqual([phone, email]);
  expect(part(cards, "mark")).toHaveLength(0);
  expect(cards.map(text)).toEqual([`Adaphone${phone}email${email}`]);
  expect(part(lines, "mark")).toHaveLength(1);
  expect(lines.map(text)).toEqual([`AdaRetail${email}${phone}`]);
});

test("automatic cards place stacked contact details beside neither the badge nor the initials", async () => {
  const email = "contact@long-company.example.test";
  const phone = "+358 123 456 789 012";
  const { cards } = await table({
    ui: {
      ...ui,
      fields: [
        field("name", "string"),
        field("phone", "phone"),
        field("email", "email"),
        field("segment", "choice"),
      ],
    },
    rows: [{ id: 1, name: "Ada", segment: "Retail", phone, email }],
    columns: ["name", "segment", "email"],
    below: { email: "phone" },
    mark: "initials",
    onOpen: () => {},
  });
  const [contact] = part(cards, "card-contact");
  expect(contact && text(contact)).toBe(`${email}${phone}`);
  expect(part(cards, "mark")).toHaveLength(1);
  expect(cards.map(text)).toEqual([`AdaRetail${email}${phone}`]);
});

test("card text and phone fields are independent in a cards view", async () => {
  const props = {
    ui: {
      ...ui,
      descriptionField: "summary",
      fields: [...ui.fields, field("summary", "text"), field("notes", "text")],
    },
    view: "cards",
    rows: [{ id: 1, name: "Ada", summary: "Summary", notes: "Notes", phone: "123" }],
    phone: { fields: ["phone"] },
    text: "notes",
  };
  const { cards } = await table(props);
  const [description] = part(cards, "description");
  expect(description && text(description)).toBe("Notes");
  expect(classes(description)).toContain("hidden");
  expect(classes(description)).toContain("md:line-clamp-2");
  expect(part(cards, "phone-fields").map(text)).toEqual(["Phone123"]);

  const withoutText = await table({ ...props, text: false });
  expect(part(withoutText.cards, "description")).toEqual([]);
  expect(part(withoutText.cards, "phone-fields").map(text)).toEqual(["Phone123"]);
});

test("each Restore in the trash is named with its record as the row shows it, and reads Restore", async () => {
  const { TrashTable } = await kit("Trash");
  const drawn = draw(
    element(TrashTable, {
      // The title is a choice: the row shows its label, not what is stored.
      ui: {
        ...ui,
        columns: ["name"],
        fields: [{ ...field("name", "choice"), choices: [{ value: "ada", label: "Ada L." }] }],
      },
      app: {},
      rows: [{ id: 1, name: "ada" }],
      onOpen() {},
    }),
  );
  const restores = all(drawn).filter((e) => e.type === "button" && text(e) === "Restore");
  // On the phone's card and in the table.
  expect(restores.map((e) => e.props["aria-label"])).toEqual(["Restore Ada L.", "Restore Ada L."]);
});

test("under Users the name heads its row, or the mail address where there is no name", async () => {
  const { Users } = await kit("Users");
  const user = (id: string, name: string) => ({ id, name, email: `${id}@a.se`, role: "staff" });
  const drawn = draw(
    element(Users, {
      roles: [{ value: "staff", label: "Staff" }],
      users: [user("ada", "Ada"), user("bo", "")],
      invitations: [
        { id: "i", email: "cy@a.se", role: "staff", expiresAt: "2030-01-01", link: "" },
      ],
    }),
  );
  const heads = all(drawn).filter((e) => e.props.scope === "row");
  expect(heads.map((e) => [e.type, text(e)])).toEqual([
    ["th", "Ada"],
    ["th", "bo@a.se"],
    ["th", "cy@a.se"],
  ]);
  // It looks as the cell it was: a cell's own classes, to the left, and never a heading's bold.
  const { TEMPLATES } = await import("./templates.gen.js");
  const cell = /<td className=\{cn\("([^"]+)"/.exec(
    TEMPLATES["src/components/ui/table.tsx"] as string,
  )?.[1];
  for (const [at, weight] of ["font-medium", "font-normal", "font-normal"].entries())
    expect(classes(heads[at]).sort()).toEqual([...`${cell} text-left ${weight}`.split(" ")].sort());
});

test("a card says every state and the record it is about, by the fields' kinds (T7339)", async () => {
  const repairs = {
    ...ui,
    columns: ["name", "photo", "urgency", "status"],
    fields: [
      field("name", "string", "Name"),
      field("photo", "string", "Photo"),
      field("urgency", "choice", "Urgency"),
      field("status", "choice", "Status"),
      field("kind", "choice", "Kind"),
      field("house", "relation", "House"),
    ],
  };
  const repair = {
    id: 1,
    name: "Gutter",
    photo: "p",
    house: "Bay 3",
    urgency: "Low",
    status: "Done",
    kind: "Roof",
  };
  const card = async (more: Props = {}) => {
    const { cards } = await table({ ui: repairs, rows: [repair], ...more });
    return text(cards[0] as Element);
  };
  // A card that opens and one that does not, each saying each thing once.
  for (const more of [{ onOpen: () => {} }, {}])
    for (const word of ["Low", "Done", "Roof", "Bay 3"])
      expect((await card(more)).split(word)).toHaveLength(2);
  // A page that names its own columns shows those and no other.
  const own = await card({ columns: ["name", "urgency"] });
  expect(own).not.toContain("Done");
  expect(own).not.toContain("Bay 3");
  // A value under a choice stays on the card's line, also where a card opens and draws no more.
  const opens = { onOpen: () => {} };
  const under = await card({
    ...opens,
    columns: ["name", "status", "kind"],
    below: { kind: "house" },
  });
  for (const word of ["Done", "Roof", "Bay 3"]) expect(under.split(word)).toHaveLength(2);
  // A status under the line is said once.
  const once = await card({
    ...opens,
    columns: ["name", "photo", "status"],
    below: { photo: "status" },
  });
  expect(once.split("Done")).toHaveLength(2);
  // A reference already under another value is not said twice.
  const stacked = await card({ columns: ["name", "photo"], below: { photo: "house" } });
  expect(stacked.split("Bay 3")).toHaveLength(2);
});
