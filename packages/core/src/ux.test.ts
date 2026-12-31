import { describe, expect, test } from "vitest";
import { applyOperation } from "./apply.js";
import type { PageIR } from "./ir.js";
import { validateSpec } from "./spec.js";
import { emptyUx, pageIcon, validateUx } from "./ux.js";

const crm = Object.values(
  import.meta.glob("../../../examples/crm/smithable.yml", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
)[0] as string;
const records = Object.values(
  import.meta.glob("../../../examples/records/smithable.yml", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
)[0] as string;
const ir = validateSpec({ path: "smithable.yml", text: crm }).ir;
if (!ir) throw new Error("invalid spec");
const codes = (text: string) =>
  validateUx({ path: "smithable.ux.yml", text }, ir).diagnostics.map((d) => d.code);

describe("smithable.ux.yml", () => {
  test("the app's area: one of a closed list, the app's only, and no look of its own", () => {
    const read = (text: string) => validateUx({ path: "smithable.ux.yml", text }, ir);
    const plain = read("smithableUx: 0.1\ntheme: { preset: nordic }\n").ux?.theme;
    const area = read("smithableUx: 0.1\ntheme: { preset: nordic, area: trades }\n").ux?.theme;
    expect(area?.area).toBe("trades");
    expect({ ...area, area: undefined }).toEqual({ ...plain, area: undefined });
    expect(plain?.area).toBeUndefined();
    expect(codes("smithableUx: 0.1\ntheme: { area: plumbing }\n")).toEqual(["invalid-value"]);
  });

  test("a form's section without a name or fields is reported at the section", () => {
    const at = (section: string) =>
      validateUx(
        {
          path: "smithable.ux.yml",
          text: `smithableUx: 0.1\npages:\n  customers:\n    form:\n      sections:\n        - ${section}\n`,
        },
        ir,
      ).diagnostics.map((d) => [d.line, d.column, d.message]);
    expect(at("fields: [name]")).toEqual([
      [6, 11, '"name" of a section of page "customers" must be a non-empty text.'],
    ]);
    expect(at("name: what")).toEqual([
      [6, 11, 'the fields of section "what" of page "customers" must be a list, like [a, b].'],
    ]);
    expect(at("what")).toEqual([
      [6, 11, 'a section of page "customers" must be a mapping of keys to values.'],
    ]);
  });

  test("setTheme sets the area and none removes it", () => {
    const set = applyOperation({ spec: crm, ux: "smithableUx: 0.1\n" }, "setTheme", {
      area: "food",
    });
    if (!set.ok) throw new Error(set.message);
    expect(set.files.ux).toContain("area: food");
    const cleared = applyOperation({ spec: crm, ux: set.files.ux }, "setTheme", { area: "none" });
    if (!cleared.ok) throw new Error(cleared.message);
    expect(cleared.files.ux).not.toContain("area");
  });

  test("the AI badge: unsaid (by each picture's kind), on, or off", () => {
    const read = (text: string) => validateUx({ path: "smithable.ux.yml", text }, ir);
    expect(read("smithableUx: 0.1\n").ux?.aiBadge).toBeUndefined();
    expect(read("smithableUx: 0.1\naiBadge: true\n").ux?.aiBadge).toBe(true);
    expect(read("smithableUx: 0.1\naiBadge: false\n").ux?.aiBadge).toBe(false);
    expect(codes("smithableUx: 0.1\naiBadge: maybe\n")).not.toEqual([]);
    const set = (ux: string, args: Record<string, unknown>, content?: string) =>
      applyOperation({ spec: crm, ux, ...(content ? { content } : {}) }, "setAiBadge", args);
    const on = set("smithableUx: 0.1\n", { value: "on" });
    expect(on.ok && on.files.ux).toContain("aiBadge: true");
    const off = set("smithableUx: 0.1\n", { value: "off" });
    expect(off.ok && off.files.ux).toContain("aiBadge: false");
    // Off without the acknowledgement asks the host to look at the placed pictures.
    expect(off.ok && off.effects).toContainEqual({ kind: "ai-badge-off" });
    const back = off.ok && set(off.files.ux ?? "", { value: "default" });
    expect(back && back.ok && back.files.ux).not.toContain("aiBadge");
    expect(set("smithableUx: 0.1\n", { value: "maybe" }).ok).toBe(false);
  });

  test("switching the badge off is refused while a realistic picture is placed, unless acknowledged", () => {
    const content = (kind: string) =>
      `smithableContent: 0.1\npages:\n  home:\n    hero:\n      title: Hi\n      image: { src: images/hero.webp, alt: A room, width: 1600, generated: true${kind} }\n`;
    const set = (c: string, args: Record<string, unknown>) =>
      applyOperation({ spec: records, ux: "smithableUx: 0.1\n", content: c }, "setAiBadge", args);
    for (const kind of ["", ", kind: ai-realistic"]) {
      const refused = set(content(kind), { value: "off" });
      expect(refused.ok).toBe(false);
      expect(!refused.ok && refused.message).toContain("acknowledged");
      const said = set(content(kind), { value: "off", acknowledged: true });
      expect(said.ok && said.files.ux).toContain("aiBadge: false");
      expect(said.ok && said.effects).not.toContainEqual({ kind: "ai-badge-off" });
    }
    // A drawn picture needs no acknowledgement.
    expect(set(content(", kind: ai-drawn"), { value: "off" }).ok).toBe(true);
  });

  test("the pictures' style: unsaid unless set; setting it reports the pictures to place", () => {
    const read = (text: string) => validateUx({ path: "smithable.ux.yml", text }, ir);
    expect(read("smithableUx: 0.1\n").ux?.pictures).toBeUndefined();
    expect(read("smithableUx: 0.1\npictures: { style: ink-wash }\n").ux?.pictures).toEqual({
      style: "ink-wash",
    });
    expect(codes("smithableUx: 0.1\npictures: { style: Ink Wash }\n")).toContain("invalid-value");
    expect(codes("smithableUx: 0.1\npictures: { colour: red }\n")).not.toEqual([]);
    const set = applyOperation({ spec: crm, ux: "smithableUx: 0.1\n" }, "setPictureStyle", {
      style: "pastel",
    });
    if (!set.ok) throw new Error(set.message);
    expect(set.files.ux).toMatch(/pictures:\n {2}style: pastel/);
    // Core fetches nothing: the host places the pictures, as the effect says.
    expect(set.effects).toEqual([{ kind: "place-pictures", style: "pastel" }]);
    // The same style again still places: the key may have been edited by hand.
    const again = applyOperation({ spec: crm, ux: set.files.ux }, "setPictureStyle", {
      style: "pastel",
    });
    expect(again.ok && again.effects).toEqual([{ kind: "place-pictures", style: "pastel" }]);
    const tint = applyOperation({ spec: crm, ux: set.files.ux }, "setPictureStyle", {
      style: "ink-wash",
      recolour: true,
    });
    expect(tint.ok && tint.effects).toEqual([
      { kind: "place-pictures", style: "ink-wash", recolour: true },
    ]);
    expect(
      applyOperation({ spec: crm, ux: "smithableUx: 0.1\n" }, "setPictureStyle", { style: "../x" })
        .ok,
    ).toBe(false);
  });

  test("Ask's voice: plain unless said, set and returned by its operation, an unknown one refused", () => {
    const read = (text: string) => validateUx({ path: "smithable.ux.yml", text }, ir);
    expect(read("smithableUx: 0.1\n").ux?.assistant.voice).toBe("plain");
    expect(read("smithableUx: 0.1\nassistant: { voice: formal }\n").ux?.assistant.voice).toBe(
      "formal",
    );
    expect(codes("smithableUx: 0.1\nassistant: { voice: chatty }\n")).toContain("invalid-value");
    const friendly = applyOperation({ spec: crm, ux: "smithableUx: 0.1\n" }, "setAssistantVoice", {
      voice: "friendly",
    });
    if (!friendly.ok) throw new Error(friendly.message);
    expect(friendly.files.ux).toMatch(/assistant:\n {2}voice: friendly/);
    expect(friendly.description).toBe("Ask answers in a friendly voice");
    const plain = applyOperation({ spec: crm, ux: friendly.files.ux }, "setAssistantVoice", {
      voice: "plain",
    });
    expect(plain.ok && plain.files.ux).not.toContain("assistant");
    expect(
      applyOperation({ spec: crm, ux: "smithableUx: 0.1\n" }, "setAssistantVoice", {
        voice: "chatty",
      }),
    ).toMatchObject({ ok: false });
  });

  test("Ask's dictation: off unless the owner says so, set and undone by its operation, nothing but a yes or no accepted (T4065)", () => {
    const read = (text: string) => validateUx({ path: "smithable.ux.yml", text }, ir);
    // Off by default, for new and existing apps: nothing said is off.
    expect(read("smithableUx: 0.1\n").ux?.assistant.dictation).toBe(false);
    expect(read("smithableUx: 0.1\nassistant: { voice: formal }\n").ux?.assistant.dictation).toBe(
      false,
    );
    expect(read("smithableUx: 0.1\nassistant: { dictation: true }\n").ux?.assistant.dictation).toBe(
      true,
    );
    expect(codes("smithableUx: 0.1\nassistant: { dictation: maybe }\n").length).toBeGreaterThan(0);
    const on = applyOperation({ spec: crm, ux: "smithableUx: 0.1\n" }, "setAssistantDictation", {
      value: "on",
    });
    if (!on.ok) throw new Error(on.message);
    expect(on.files.ux).toMatch(/assistant:\n {2}dictation: true/);
    expect(on.description).toBe("Ask takes dictation (a microphone in its panel)");
    // The voice beside it is left as it was, and off writes nothing at all.
    const both = applyOperation({ spec: crm, ux: on.files.ux }, "setAssistantVoice", {
      voice: "friendly",
    });
    if (!both.ok) throw new Error(both.message);
    expect(both.files.ux).toMatch(/dictation: true/);
    const off = applyOperation({ spec: crm, ux: on.files.ux }, "setAssistantDictation", {
      value: "off",
    });
    expect(off.ok && off.files.ux).not.toContain("assistant");
    expect(off.ok && off.description).toBe("Ask takes no dictation");
    expect(
      applyOperation({ spec: crm, ux: "smithableUx: 0.1\n" }, "setAssistantDictation", {
        value: "sometimes",
      }),
    ).toMatchObject({ ok: false });
  });

  test("theme, brand and page settings", () => {
    const { ux } = validateUx(
      {
        path: "smithable.ux.yml",
        text: `smithableUx: 0.1
theme:
  preset: corporate
  brand: { primary: "#1D4ED8", font: Inter }
  density: compact
pages:
  customers:
    table: { columns: [name, segment, email] }
    form: { fieldOrder: [name, email] }
tones:
  Order.status: { shipped: success, cancelled: danger }
`,
      },
      ir,
    );
    expect(ux).toEqual({
      theme: {
        preset: "corporate",
        primary: "#1d4ed8",
        font: "Inter",
        density: "compact",
        motion: "subtle",
      },
      pages: {
        customers: { columns: ["name", "segment", "email"], fieldOrder: ["name", "email"] },
      },
      assistant: { voice: "plain", dictation: false },
      tones: { "Order.status": { shipped: "success", cancelled: "danger" } },
    });
  });

  test("the third density, standard, reads like the other two", () => {
    const { ux, diagnostics } = validateUx(
      { path: "smithable.ux.yml", text: "smithableUx: 0.1\ntheme: { density: standard }\n" },
      ir,
    );
    expect(diagnostics).toEqual([]);
    expect(ux?.theme.density).toBe("standard");
    expect(
      validateUx(
        { path: "smithable.ux.yml", text: "smithableUx: 0.1\ntheme: { density: tight }\n" },
        ir,
      ).diagnostics.map((d) => d.message),
    ).toEqual(['"density" must be comfortable, standard or compact.']);
  });

  test("mistakes are reported, with suggestions", () => {
    expect(codes("theme: {}")).toEqual(["invalid-version"]);
    expect(
      codes(`smithableUx: 0.1
theme: { preset: modrn, brand: { primary: blue, font: Comic Sans }, density: tight, motion: wild }
pages:
  customer: {}
  orders:
    table: { columns: [number, shipingCost] }
    form: { fieldOrder: [shippingCost] }
tones:
  Order.stat: { shipped: success }
  Order.number: { a: success }
  Order.status: { shiped: success, cancelled: red }
`),
    ).toEqual([
      "unknown-preset",
      "invalid-color",
      "unknown-font",
      "invalid-value",
      "invalid-value",
      "unknown-page",
      "unknown-field",
      "invalid-field",
      "unknown-field",
      "invalid-field",
      "unknown-value",
      "unknown-tone",
    ]);
  });
});

describe("ux operations", () => {
  test("setTheme creates the file; setColumns and setFieldOrder add to it; empty lists remove", () => {
    const theme = applyOperation({ spec: crm }, "setTheme", {
      preset: "playful",
      primary: "#4f7c6b",
    });
    if (!theme.ok) throw new Error(theme.message);
    expect(theme.files.ux).toBe(
      'smithableUx: 0.1\ntheme:\n  preset: playful\n  brand:\n    primary: "#4f7c6b"\n',
    );
    const columns = applyOperation({ spec: crm, ux: theme.files.ux }, "setColumns", {
      page: "customers",
      columns: ["name", "email"],
    });
    if (!columns.ok) throw new Error(columns.message);
    expect(columns.files.ux).toContain("  customers:\n    table:\n      columns: [name, email]\n");
    const back = applyOperation({ spec: crm, ux: columns.files.ux }, "setColumns", {
      page: "customers",
    });
    if (!back.ok) throw new Error(back.message);
    expect(back.files.ux).toBe(theme.files.ux);
    expect(
      applyOperation({ spec: crm }, "setColumns", { page: "customers", columns: ["nme"] }),
    ).toMatchObject({
      ok: false,
      message: "setColumns would make smithable.ux.yml invalid.",
    });
    expect(
      applyOperation({ spec: crm }, "addField", { model: "Customer", field: "fax", type: "phone" }),
    ).not.toHaveProperty("files.ux");
  });
});

test("renaming or removing a field updates the search, table columns and form order that name it", () => {
  const ux =
    "smithableUx: 0.1\npages:\n  customers:\n    table: { columns: [name, email], phone: { fields: [email] } }\n    form: { fieldOrder: [email, name] }\n";
  const renamed = applyOperation({ spec: crm, ux }, "renameField", {
    model: "Customer",
    from: "email",
    to: "mail",
  });
  if (!renamed.ok) throw new Error(renamed.message);
  expect(renamed.files.spec).toContain("    search: [name, mail]\n");
  expect(renamed.files.ux).toContain("columns: [name, mail]");
  expect(renamed.files.ux).toContain("phone: { fields: [mail] }");
  expect(renamed.files.ux).toContain("fieldOrder: [mail, name]");
  const removed = applyOperation({ spec: crm, ux }, "removeField", {
    model: "Customer",
    field: "email",
  });
  if (!removed.ok) throw new Error(removed.message);
  expect(removed.files.spec).toContain("    search: [name]\n");
  expect(removed.files.ux).toContain("columns: [name]");
  expect(removed.files.ux).toContain("phone: { fields: [] }");
});

test("phone cards set ordered fields and an independent mark and can inherit both again", () => {
  const ux = `smithableUx: 0.1
pages:
  customers:
    table:
      columns: [name, email, segment]
      mark: initials
`;
  const files = { spec: crm, ux };
  const page = "customers";
  const set = applyOperation(files, "setPhoneCards", {
    page,
    fields: ["phone", "email"],
    mark: "none",
  });
  if (!set.ok) throw new Error(set.message);
  expect(set.files.spec).toBe(crm);
  const look = validateUx({ path: "smithable.ux.yml", text: set.files.ux ?? "" }, ir);
  expect(look.ux?.pages.customers).toMatchObject({
    columns: ["name", "email", "segment"],
    mark: "initials",
    phone: { fields: ["phone", "email"], mark: "none" },
  });
  const clear = applyOperation(set.files, "setPhoneCards", { page, fields: [] });
  if (!clear.ok) throw new Error(clear.message);
  expect(clear.files.ux).toContain("fields: []");
  expect(clear.files.ux).toContain("mark: none");
  const reset = applyOperation(clear.files, "setPhoneCards", {
    page,
    inheritFields: true,
    mark: "inherit",
  });
  expect(reset.ok && reset.files.ux).toBe(ux);
  expect(applyOperation(files, "setPhoneCards", { page, fields: ["missing"] }).ok).toBe(false);
  expect(applyOperation(files, "setPhoneCards", { page, mark: "picture" }).ok).toBe(false);
});

test("setTone colors a choice value; the tone follows renames and goes with its field or value", () => {
  const toned = applyOperation({ spec: crm }, "setTone", {
    model: "Order",
    field: "status",
    value: "shipped",
    tone: "success",
  });
  if (!toned.ok) throw new Error(toned.message);
  expect(toned.files.ux).toBe("smithableUx: 0.1\ntones:\n  Order.status:\n    shipped: success\n");
  const ux = toned.files.ux as string;
  expect(
    applyOperation({ spec: crm, ux }, "setTone", {
      model: "Order",
      field: "status",
      value: "shipped",
      tone: "neutral",
    }),
  ).toMatchObject({ ok: true, files: { ux: "smithableUx: 0.1\n" } });
  expect(
    applyOperation({ spec: crm, ux }, "setTone", {
      model: "Order",
      field: "number",
      value: "x",
      tone: "success",
    }),
  ).toMatchObject({ ok: false, message: "Order.number is not a choice field." });
  const renamed = applyOperation({ spec: crm, ux }, "renameField", {
    model: "Order",
    from: "status",
    to: "state",
  });
  expect(renamed).toMatchObject({
    ok: true,
    files: { ux: expect.stringContaining("Order.state:") },
  });
  // The start page's open orders count by status, which holds the field: that tile out first.
  const untiled = crm.replace(/^ {6}openOrders:.*\n/m, "");
  const removed = applyOperation({ spec: untiled, ux }, "removeField", {
    model: "Order",
    field: "status",
  });
  expect(removed).toMatchObject({ ok: true, files: { ux: "smithableUx: 0.1\n" } });
  const changed = applyOperation({ spec: untiled, ux }, "changeField", {
    model: "Order",
    field: "status",
    type: "draft | placed | sent",
  });
  expect(changed).toMatchObject({ ok: true, files: { ux: "smithableUx: 0.1\n" } });
});

test("a page's navigation icon is set with setIcon, or suggested by its model's name", () => {
  const empty = emptyUx();
  const page = (id: string) => ir.pages.find((p) => p.id === id) as PageIR;
  expect(pageIcon(empty, page("customers"))).toBe("users");
  expect(pageIcon(empty, page("orders"))).toBe("cart");
  expect(
    pageIcon(empty, {
      id: "widgets",
      route: "/",
      pattern: { kind: "crud", model: "Widget" },
      sections: [],
    }),
  ).toBe("list");
  expect(
    pageIcon(empty, {
      id: "home",
      route: "/",
      pattern: { kind: "landing", sections: [] },
      sections: [],
    }),
  ).toBe("home");
  const set = applyOperation({ spec: crm }, "setIcon", { page: "orders", icon: "truck" });
  if (!set.ok) throw new Error(set.message);
  const { ux } = validateUx({ path: "smithable.ux.yml", text: set.files.ux as string }, ir);
  expect(ux && pageIcon(ux, page("orders"))).toBe("truck");
  expect(codes("smithableUx: 0.1\npages:\n  orders: { icon: truk }\n")).toEqual(["unknown-icon"]);
  expect(
    applyOperation({ spec: crm, ux: set.files.ux }, "setIcon", { page: "orders", icon: "auto" }),
  ).toMatchObject({ ok: true, files: { ux: "smithableUx: 0.1\n" } });
});

test("setBelow puts a second field under a column; it follows renames and goes with either field", () => {
  const set = applyOperation({ spec: crm }, "setBelow", {
    page: "customers",
    column: "email",
    field: "phone",
  });
  if (!set.ok) throw new Error(set.message);
  const ux = set.files.ux as string;
  expect(validateUx({ path: "smithable.ux.yml", text: ux }, ir).ux?.pages.customers).toEqual({
    below: { email: "phone" },
  });
  const renamed = applyOperation({ spec: crm, ux }, "renameField", {
    model: "Customer",
    from: "phone",
    to: "mobile",
  });
  expect(renamed).toMatchObject({
    ok: true,
    files: { ux: expect.stringContaining("email: mobile") },
  });
  const removed = applyOperation({ spec: crm, ux }, "removeField", {
    model: "Customer",
    field: "email",
  });
  expect(removed).toMatchObject({ ok: true, files: { ux: "smithableUx: 0.1\n" } });
  expect(
    codes("smithableUx: 0.1\npages:\n  customers:\n    table: { below: { email: fone } }\n"),
  ).toEqual(["unknown-field"]);
});

test("addTheme adds themes/<name>.yml, --use applies it, and a bad file or a taken name is refused", () => {
  const text = `smithableTheme: 0.1\nfont: Nunito Sans\nlight:\n  primary: "#2f6b3a"\n  background: "#f6f8f4"\n  foreground: "#1f2a1f"\ndark:\n  primary: "#8fd19a"\n  background: "#141a14"\n  foreground: "#e6ece4"\n`;
  const added = applyOperation({ spec: crm }, "addTheme", { name: "forest", text, use: true });
  if (!added.ok) throw new Error(added.message);
  expect(added.added).toEqual([{ path: "themes/forest.yml", text }]);
  expect(added.files.ux).toBe("smithableUx: 0.1\ntheme:\n  preset: forest\n");
  expect(added.description).toBe("Add theme forest and use it");
  // Text that may not read is the person's choice: added, said as a warning elsewhere, never refused.
  const pale = text.replace('foreground: "#1f2a1f"', 'foreground: "#c0c8c0"');
  expect(applyOperation({ spec: crm }, "addTheme", { name: "pale", text: pale }).ok).toBe(true);
  const bad = applyOperation({ spec: crm }, "addTheme", {
    name: "forest",
    text: "smithableTheme: 0.1\nfont: Comic Sans\n",
  });
  expect(bad.ok).toBe(false);
  if (!bad.ok) expect(bad.message).toContain('"font" must be one of');
  expect(applyOperation({ spec: crm }, "addTheme", { name: "modern", text })).toMatchObject({
    ok: false,
    message: 'There is already a theme "modern", built in: choose another name.',
  });
  expect(
    applyOperation({ spec: crm }, "addTheme", { name: "woods", text: `name: forest\n${text}` }),
  ).toMatchObject({ ok: false, message: expect.stringContaining('The file says "name: forest"') });
});

test("a page's filters may show as a row of chips; setFiltersLook writes it (look-gap §4)", () => {
  const read = (text: string) => validateUx({ path: "smithable.ux.yml", text }, ir);
  const said = read("smithableUx: 0.1\npages:\n  orders:\n    filters: { look: chips }\n");
  expect(said.diagnostics).toEqual([]);
  expect(said.ux?.pages.orders?.filtersLook).toBe("chips");
  // default is today's look, written or not.
  expect(
    read("smithableUx: 0.1\npages:\n  orders:\n    filters: { look: default }\n").ux?.pages.orders
      ?.filtersLook,
  ).toBeUndefined();
  expect(
    read("smithableUx: 0.1\npages:\n  orders:\n    filters: { look: panel }\n").diagnostics[0]
      ?.message,
  ).toBe('"look" of the filters of page "orders" is default or chips.');
  const files = { spec: crm, ux: "smithableUx: 0.1\n" };
  const chips = applyOperation(files, "setFiltersLook", { page: "orders", look: "chips" });
  if (!chips.ok) throw new Error(chips.message);
  expect(chips.files.ux).toContain("    filters:\n      look: chips\n");
  const back = applyOperation(chips.files, "setFiltersLook", { page: "orders", look: "default" });
  if (!back.ok) throw new Error(back.message);
  expect(back.files.ux).toContain("look: default");
  const inherited = applyOperation(back.files, "setFiltersLook", {
    page: "orders",
    look: "inherit",
  });
  expect(inherited.ok && inherited.files.ux).not.toContain("look");
  const none = applyOperation(files, "setFiltersLook", { page: "team", look: "chips" });
  expect(none.ok ? "" : none.message).toContain("has no filters");
});

test("the ux file says where the menu sits and its surface; setMenuLayout and setChrome write them (look-gap §4)", () => {
  const read = (text: string) => validateUx({ path: "smithable.ux.yml", text }, ir);
  const said = read("smithableUx: 0.1\nnavigation: topbar-centered\nchrome: light\n");
  expect(said.diagnostics).toEqual([]);
  expect(said.ux?.navigation).toBe("topbar-centered");
  expect(said.ux?.chrome).toBe("light");
  // Unsaid: the sidebar and the theme's own menu colours.
  expect(read("smithableUx: 0.1\n").ux?.navigation).toBeUndefined();
  expect(read("smithableUx: 0.1\nnavigation: top\n").diagnostics[0]?.message).toBe(
    '"navigation" is sidebar, topbar or topbar-centered.',
  );
  expect(read("smithableUx: 0.1\nchrome: grey\n").diagnostics[0]?.message).toBe(
    '"chrome" is light or dark.',
  );
  const files = { spec: crm, ux: "smithableUx: 0.1\n" };
  const top = applyOperation(files, "setMenuLayout", { navigation: "topbar" });
  if (!top.ok) throw new Error(top.message);
  expect(top.files.ux).toContain("navigation: topbar\n");
  const light = applyOperation(top.files, "setChrome", { chrome: "light" });
  if (!light.ok) throw new Error(light.message);
  expect(light.files.ux).toContain("chrome: light\n");
  const back = applyOperation(light.files, "setMenuLayout", { navigation: "default" });
  if (!back.ok) throw new Error(back.message);
  expect(back.files.ux).not.toContain("navigation");
  expect(applyOperation(files, "setChrome", { chrome: "grey" }).ok).toBe(false);
});

test("a list's mark before each title and its rows' actions as a menu (look-gap §4)", () => {
  const read = (table: string) =>
    validateUx(
      {
        path: "smithable.ux.yml",
        text: `smithableUx: 0.1\npages:\n  customers:\n    table: ${table}\n`,
      },
      ir,
    );
  const said = read("{ mark: initials, actions: menu }");
  expect(said.diagnostics).toEqual([]);
  expect(said.ux?.pages.customers).toMatchObject({ mark: "initials", rowActions: "menu" });
  expect(read("{ actions: below }").ux?.pages.customers?.rowActions).toBeUndefined();
  expect(read("{ mark: picture }").diagnostics[0]?.message).toBe(
    'Customer has no picture field to show; "initials" works for any model.',
  );
  expect(read("{ mark: logo }").diagnostics[0]?.message).toBe(
    '"mark" of page "customers" is initials, picture or none.',
  );
  const files = { spec: crm, ux: "smithableUx: 0.1\n" };
  const marked = applyOperation(files, "setTableMark", { page: "customers", mark: "initials" });
  if (!marked.ok) throw new Error(marked.message);
  const menu = applyOperation(marked.files, "setRowActions", {
    page: "customers",
    actions: "menu",
  });
  if (!menu.ok) throw new Error(menu.message);
  expect(menu.files.ux).toContain("    table:\n      mark: initials\n      actions: menu\n");
  const back = applyOperation(menu.files, "setTableMark", { page: "customers", mark: "none" });
  if (!back.ok) throw new Error(back.message);
  expect(back.files.ux).toContain("mark: none");
  const inherited = applyOperation(back.files, "setTableMark", {
    page: "customers",
    mark: "inherit",
  });
  expect(inherited.ok && inherited.files.ux).not.toContain("mark");
});

test("a records card's line names a field shown as words or a number (T1945)", () => {
  const shop = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Employee: { fields: { name: string!, role: string, photo: picture, pay: money } }\npages:\n  home: { route: /, landing: { team: { records: Employee } } }\n  people: { crud: Employee }\n",
  }).ir;
  if (!shop) throw new Error("invalid spec");
  const read = (line: string) =>
    validateUx(
      {
        path: "smithable.ux.yml",
        text: `smithableUx: 0.1\npages:\n  home: { sections: { team: { line: ${line} } } }\n`,
      },
      shop,
    );
  expect(read("role").ux?.pages.home?.looks?.team?.line).toBe("role");
  const set = applyOperation(
    {
      spec: "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Employee: { fields: { name: string!, role: string } }\npages:\n  home: { route: /, landing: { team: { records: Employee } } }\n  people: { crud: Employee }\n",
      ux: "smithableUx: 0.1\n",
    },
    "setSectionLook",
    { page: "home", section: "team", key: "line", value: "role" },
  );
  expect(set.ok && set.files.ux).toContain("line: role");
  // Renamed with its field, gone with it.
  const files = set.ok ? set.files : undefined;
  const renamed = applyOperation(files as never, "renameField", {
    model: "Employee",
    from: "role",
    to: "job",
  });
  expect(renamed.ok && renamed.files.ux).toContain("line: job");
  const removed = applyOperation(files as never, "removeField", {
    model: "Employee",
    field: "role",
  });
  expect(removed.ok && removed.files.ux).not.toContain("line:");
  // An amount is a value like the others (T7020).
  expect(read("pay").ux?.pages.home?.looks?.team?.line).toBe("pay");
  for (const refused of ["photo", "nothing"]) {
    const r = read(refused);
    expect(r.diagnostics.map((d) => d.message).join()).toContain(
      `"line" needs a field of Employee`,
    );
    expect(r.ux?.pages.home?.looks?.team?.line).toBeUndefined();
  }
});

test("a records card's line is a date, or a start and an end (T3591)", () => {
  const spec =
    "smithable: 0.1\napp: { name: Status }\nmodels:\n  Work: { fields: { title: string!, day: date, startsAt: datetime, endsAt: datetime } }\npages:\n  home: { route: /, landing: { planned: { records: Work } } }\n  works: { crud: Work }\n";
  const ir = validateSpec({ path: "smithable.yml", text: spec }).ir;
  if (!ir) throw new Error("invalid spec");
  const read = (line: string) =>
    validateUx(
      {
        path: "smithable.ux.yml",
        text: `smithableUx: 0.1\npages:\n  home: { sections: { planned: { line: ${line} } } }\n`,
      },
      ir,
    );
  const lineOf = (line: string) => read(line).ux?.pages.home?.looks?.planned?.line;
  expect(lineOf("startsAt")).toBe("startsAt");
  expect(lineOf("[startsAt, endsAt]")).toEqual(["startsAt", "endsAt"]);
  // Not the same field twice, a list of one, or a field there is not.
  for (const refused of ["[startsAt, startsAt]", "[startsAt]", "[startsAt, nothing]"]) {
    expect(read(refused).diagnostics.some((d) => d.severity === "error")).toBe(true);
    expect(lineOf(refused)).toBeUndefined();
  }
  const set = applyOperation({ spec, ux: "smithableUx: 0.1\n" }, "setSectionLook", {
    page: "home",
    section: "planned",
    key: "line",
    value: "startsAt endsAt",
  });
  if (!set.ok) throw new Error(set.message);
  const after = (operation: string, args: Record<string, string>) => {
    const r = applyOperation(set.files, operation, { model: "Work", ...args });
    if (!r.ok) throw new Error(r.message);
    const next = validateSpec({ path: "smithable.yml", text: r.files.spec }).ir;
    if (!next) throw new Error("invalid spec");
    return validateUx({ path: "smithable.ux.yml", text: r.files.ux ?? "" }, next).ux?.pages.home
      ?.looks?.planned?.line;
  };
  // Renamed with its field; when one goes, the other is shown alone.
  expect(after("renameField", { from: "endsAt", to: "until" })).toEqual(["startsAt", "until"]);
  expect(after("removeField", { field: "endsAt" })).toBe("startsAt");
});

test("a records card's line is two or three short values side by side (T7020)", () => {
  const spec =
    "smithable: 0.1\napp: { name: Homes }\nmodels:\n  Town: { fields: { name: string! } }\n  Home: { fields: { title: string!, price: money, place: string, rooms: int, state: new | sold, seen: date, told: text, photo: picture, town: Town } }\npages:\n  home: { route: /, landing: { homes: { records: Home } } }\n  list: { crud: Home }\n  towns: { crud: Town }\n";
  const ir = validateSpec({ path: "smithable.yml", text: spec }).ir;
  if (!ir) throw new Error("invalid spec");
  const read = (line: string) =>
    validateUx(
      {
        path: "smithable.ux.yml",
        text: `smithableUx: 0.1\npages:\n  home: { sections: { homes: { line: ${line} } } }\n`,
      },
      ir,
    );
  const lineOf = (line: string) => read(line).ux?.pages.home?.looks?.homes?.line;
  expect(lineOf("[price, place]")).toEqual(["price", "place"]);
  expect(lineOf("[place, rooms, price]")).toEqual(["place", "rooms", "price"]);
  expect(lineOf("[state, seen]")).toEqual(["state", "seen"]);
  // Not four, one twice, a long text, a picture, or a related record.
  for (const refused of [
    "[price, place, rooms, state]",
    "[price, place, price]",
    "[price, told]",
    "[price, photo]",
    "[price, town]",
  ]) {
    expect(
      read(refused)
        .diagnostics.map((d) => d.message)
        .join(),
      refused,
    ).toContain('"line" as a list is two or three short fields of Home');
    expect(lineOf(refused), refused).toBeUndefined();
  }
  const set = applyOperation({ spec, ux: "smithableUx: 0.1\n" }, "setSectionLook", {
    page: "home",
    section: "homes",
    key: "line",
    value: "price place rooms",
  });
  if (!set.ok) throw new Error(set.message);
  expect(set.files.ux).toContain("line: [price, place, rooms]");
  // Each goes with its field, and the others stay.
  const removed = applyOperation(set.files, "removeField", { model: "Home", field: "place" });
  expect(removed.ok && removed.files.ux).toContain("line: [price, rooms]");
});
