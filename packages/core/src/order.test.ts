import { expect, test } from "vitest";
import { applyOperation, findOperation, parseOperationArgs } from "./apply.js";
import { validateAuth } from "./auth.js";
import { hoursText, readHours } from "./hours.js";
import type { PatternOf } from "./ir.js";
import { validateSpec } from "./spec.js";

// The kiosk of docs/design/orders.md §2, the parts the order page reads.
const KIOSK = `smithable: 0.1
app: { name: Kiosken, currency: EUR, timezone: Europe/Mariehamn }
models:
  Dish:
    fields:
      name: string!
      price: money!
      section: starters | mains | drinks
      available: bool = true
  Order:
    fields:
      number: { type: int!, sequence: true }
      name: string!
      phone: phone!
      wanted: datetime
      note: text
      status: new | accepted | ready
      lines: OrderLine[]
  OrderLine:
    fields:
      order: Order!
      dish: Dish!
      quantity: int! = 1
      unitPrice: money!
      amount: { type: money, formula: quantity * unitPrice }
pages:
  menu:
    route: /
    order:
      from: Dish
      into: Order
      ask: [name, phone, wanted, note]
      hours: { mon-thu: "11:00-20:00", fri-sat: "11:00-22:00" }
      lead: 20
  orders: { crud: Order }
`;
const read = (text: string) => validateSpec({ path: "smithable.yml", text });
const errors = (text: string) =>
  read(text)
    .diagnostics.filter((d) => d.severity === "error")
    .map((d) => d.message);

test("the kiosk's order page reads, with the fields it relies on found", () => {
  expect(errors(KIOSK)).toEqual([]);
  const page = read(KIOSK).ir?.pages.find((p) => p.id === "menu")?.pattern as PatternOf<"order">;
  expect(page).toMatchObject({
    kind: "order",
    from: "Dish",
    into: "Order",
    ask: ["name", "phone", "wanted", "note"],
    lead: 20,
    price: "price",
    available: "available",
    lines: "lines",
    line: "OrderLine",
    item: "dish",
    unitPrice: "unitPrice",
    quantity: "quantity",
    number: "number",
  });
  expect(hoursText(page.hours ?? {})).toBe("Mon–Thu 11:00–20:00, Fri–Sat 11:00–22:00");
});

test("what the order page lacks is said in words", () => {
  const without = (from: string, to = "") => KIOSK.replace(from, to);
  expect(errors(without("      number: { type: int!, sequence: true }\n")).join()).toContain(
    "Order needs a number counting up for the order page",
  );
  expect(errors(without("      unitPrice: money!\n", "")).join()).toContain(
    "OrderLine needs one money field for the price when ordered",
  );
  // A part found twice is named by its key, or left out with none; nothing goes by a field's name.
  expect(
    errors(without("      price: money!\n", "      price: money!\n      cost: money\n")).join(),
  ).toContain("Dish has several money fields (price, cost): name the price of the order page");
  const named = without(
    "      price: money!\n",
    "      cost: money\n      price: money!\n",
  ).replace("      into: Order\n", "      into: Order\n      price: cost\n");
  expect(errors(named)).toEqual([]);
  expect(read(named).ir?.pages[0]?.pattern).toMatchObject({ price: "cost" });
  const twoBools = without(
    "      available: bool = true\n",
    "      available: bool = true\n      vegan: bool\n",
  );
  expect(errors(twoBools).join()).toContain(
    'Dish has several yes/no fields (available, vegan): name the available of the order page of page "menu", or "available: none"',
  );
  const noneBool = twoBools.replace(
    "      into: Order\n",
    "      into: Order\n      available: none\n",
  );
  expect(errors(noneBool)).toEqual([]);
  expect(read(noneBool).ir?.pages[0]?.pattern).not.toHaveProperty("available");
  // A choice (a status staff set) is not a value the customer gives.
  expect(
    errors(without("      ask: [name, phone, wanted, note]", "      ask: [name, status]")).join(),
  ).toContain('The customer cannot be asked for "status"');
  expect(
    errors(without("      ask: [name, phone, wanted, note]", "      ask: [name]")).join(),
  ).toContain("An order needs phone, but the order page does not ask for it.");
  expect(errors(without('mon-thu: "11:00-20:00"', 'mon-thu: "20:00-11:00"')).join()).toContain(
    '"20:00-11:00" closes before it opens.',
  );
});

test("hours: days and ranges, lists of spans, and what is not one", () => {
  const { hours, problems } = readHours([
    ["mon-fri", "09:00-17:00"],
    ["sat", ["10:00-12:00", "13:00-15:00"]],
    ["funday", "09:00-10:00"],
    ["sun", ["10:00-12:00", "11:00-13:00"]],
  ]);
  expect(hours.wed).toEqual([[540, 1020]]);
  expect(hours.sat).toEqual([
    [600, 720],
    [780, 900],
  ]);
  expect(problems.map((p) => p.message)).toEqual([
    '"funday" is not a day: write mon, tue, wed, thu, fri, sat or sun, or a range like mon-fri.',
    'The spans of "sun" overlap.',
  ]);
});

const pattern = (text: string) =>
  read(text).ir?.pages.find((p) => p.id === "menu")?.pattern as PatternOf<"order">;

test("the wanted time is the one asked for, named when there are two, and free without hours or lead", () => {
  expect(pattern(KIOSK)).toMatchObject({ wanted: "wanted", group: "section" });
  const two = KIOSK.replace("      wanted: datetime\n", "$&      ends: datetime\n").replace(
    "phone, wanted, note]",
    "phone, wanted, ends, note]",
  );
  const warned = (text: string) =>
    read(text)
      .diagnostics.filter((d) => d.severity === "warning")
      .map((d) => d.code);
  expect(warned(KIOSK)).toEqual([]);
  expect(warned(two)).toEqual(["order-wanted-unclear"]);
  expect(pattern(two).wanted).toBeUndefined();
  const named = two.replace("      lead: 20\n", "$&      wanted: ends\n");
  expect([...errors(named), ...warned(named)]).toEqual([]);
  expect(pattern(named).wanted).toBe("ends");
  expect(read(named.replace("wanted: ends\n", "wanted: note\n")).diagnostics).toContainEqual(
    expect.objectContaining({ severity: "error", hint: "It can be wanted, ends." }),
  );
  const free = KIOSK.replace(/ {6}(hours|lead): .*\n/g, "");
  expect(pattern(free).wanted).toBeUndefined();
  expect(warned(KIOSK.replace("phone, wanted, note]", "phone, note]"))).toEqual([
    "order-lead-unused",
  ]);
});

test("the records stand under a choice field, named or none, and setOrder sets both keys", () => {
  const two = KIOSK.replace("      available: bool = true\n", "$&      size: small | large\n");
  expect(pattern(two).group).toBe("section");
  const set = (args: object) => {
    const made = applyOperation({ spec: two }, "setOrder", { page: "menu", ...args });
    if (!made.ok) throw new Error(made.message);
    return made.files.spec;
  };
  expect(pattern(set({ group: "size" })).group).toBe("size");
  expect(pattern(set({ group: "none", wanted: "none" }))).not.toHaveProperty("group");
  expect(pattern(set({ group: "none", wanted: "none" }))).not.toHaveProperty("wanted");
  expect(errors(two.replace("      lead: 20\n", "$&      group: name\n")).join()).toContain(
    '"group" of',
  );
});

test("an order page has no order of its own to set, and the refusal says where it is set", () => {
  const set = applyOperation({ spec: KIOSK, ux: "smithableUx: 0.1\n" }, "setSort", {
    page: "menu",
    field: "name",
  });
  expect(set.ok).toBe(false);
  expect(JSON.stringify(set)).not.toContain("undefined");
  expect(JSON.stringify(set)).toContain("Sort the list page of Dish instead.");
});

test("setOrder keeps both spans of a day given twice", () => {
  for (const hours of [
    "thu 11:00-20:00, fri 11:00-14:00, fri 17:00-22:00",
    "thu 11:00-20:00, fri 11:00-14:00 17:00-22:00",
  ]) {
    const set = applyOperation({ spec: KIOSK }, "setOrder", { page: "menu", hours });
    if (!set.ok) throw new Error(set.message);
    const page = read(set.files.spec).ir?.pages.find((p) => p.id === "menu")
      ?.pattern as PatternOf<"order">;
    expect(hoursText(page.hours ?? {})).toBe("Thu 11:00–20:00, Fri 11:00–14:00, 17:00–22:00");
  }
});

test("addOrderPage adds the page, and a renamed field asked for follows into ask", () => {
  const add = findOperation("addOrderPage");
  if (!add) throw new Error("no addOrderPage");
  const base = KIOSK.replace(/ {2}menu:\n(?: {4}.*\n)+/, "");
  const made = applyOperation(
    { spec: base },
    "addOrderPage",
    parseOperationArgs(add, ["menu", "Dish", "Order", "--ask", "name,phone", "--route", "/"]),
  );
  if (!made.ok) throw new Error(made.message);
  expect(made.files.spec).toContain("order:");
  expect(errors(made.files.spec)).toEqual([]);
  const rename = findOperation("renameField");
  if (!rename) throw new Error("no renameField");
  const renamed = applyOperation(
    { spec: made.files.spec },
    "renameField",
    parseOperationArgs(rename, ["Order", "phone", "mobile"]),
  );
  if (!renamed.ok) throw new Error(renamed.message);
  expect(renamed.files.spec).toMatch(/ask:\s*(\[\s*name,\s*mobile\s*\]|\n\s*- name\n\s*- mobile)/);
});

test("visitors must read what they choose, never the orders or their lines", () => {
  const ir = read(KIOSK).ir;
  if (!ir) throw new Error("no ir");
  const warnings = (publicRead: string) =>
    validateAuth(
      {
        path: "smithable.auth.yml",
        text: `smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\nroles: { staff: { pages: all } }\ndefaultRole: staff\npublic: { pages: [menu], read: [${publicRead}], create: [Order] }\n`,
      },
      ir,
    ).diagnostics.map((d) => d.message);
  expect(warnings("Dish").join()).not.toMatch(/may not read/);
  expect(warnings("").join()).toContain("may not read Dish");
  expect(warnings("").join()).not.toMatch(/may not read.*Order/);
});

test("a line that has to be paid for by itself is warned about: the order is what is paid", () => {
  const kiosk = KIOSK.replace("      lines: OrderLine[]\n", "$&      total: money\n");
  expect(errors(`${kiosk}payments:\n  pay: { on: Order, amount: total, when: created }\n`)).toEqual(
    [],
  );
  const paid = (on: string, amount: string) =>
    read(
      `${kiosk}payments:\n  pay: { on: ${on}, amount: ${amount}, when: created }\n`,
    ).diagnostics.filter((d) => d.code === "payment-blocks-order");
  expect(paid("OrderLine", "unitPrice")).toMatchObject([
    { severity: "warning", hint: expect.stringContaining("on Order,") },
  ]);
  expect(paid("OrderLine", "unitPrice")[0]?.message).toContain('the order page "menu"');
  expect(paid("Order", "total")).toEqual([]);
});

test("setOrder attaches an opening model with no implicit decision and detaches without deleting", () => {
  const change = (spec: string, opening: string) => {
    const result = applyOperation({ spec }, "setOrder", { page: "menu", opening });
    if (!result.ok) throw new Error(result.message);
    return result.files.spec;
  };
  const enabled = change(KIOSK.replace(/ {6}(hours|lead): .*\n/g, ""), "Opening");
  const ir = read(enabled).ir;
  if (!ir) throw new Error(errors(enabled).join());
  expect(pattern(enabled)).toMatchObject({
    opening: { model: "Opening", state: "state", from: "from", until: "until", note: "note" },
    wanted: "wanted",
  });
  const state = ir.models.find((m) => m.name === "Opening")?.fields[0];
  expect(state?.required).toBe(false);
  expect(state?.default).toBeUndefined();
  const off = change(enabled, "none");
  expect(pattern(off).opening).toBeUndefined();
  expect(read(off).ir?.models).toEqual(ir.models);
  expect(pattern(change(off, "Opening"))).toEqual(pattern(enabled));
  expect(applyOperation({ spec: KIOSK }, "setOrder", { page: "menu", opening: "Dish" }).ok).toBe(
    false,
  );
  expect(
    applyOperation({ spec: enabled }, "removeField", { model: "Opening", field: "from" }).ok,
  ).toBe(false);

  const auth = (grants: string) =>
    validateAuth(
      {
        path: "smithable.auth.yml",
        text: `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: shared
roles: { staff: { pages: all } }
defaultRole: staff
public: { pages: [menu], ${grants} }
`,
      },
      ir,
    );
  expect(auth("read: [Dish], create: [Order]").auth).toBeDefined();
  for (const grants of ["read: [Dish, Opening]", "create: [Order, Opening]"])
    expect(auth(grants).diagnostics).toContainEqual(
      expect.objectContaining({
        severity: "error",
        message: expect.stringContaining("Opening controls ordering"),
      }),
    );
});

/** The kiosk with its opening model as a first draft wrote it (T7336): the choice always set,
 * visitors reading it, and the order page not going by it. */
const DRAFTED = KIOSK.replace(
  "models:\n",
  "models:\n  Opening:\n    fields:\n      state: closed | open\n      from: datetime!\n      until: datetime\n      note: text\n",
);
const draftedAuth = `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: shared
roles: { staff: { pages: all } }
public: { pages: [menu], read: [Dish, Opening], create: [Order] }
`;

test("an order page that no closing stops is noted, with the operation that connects it", () => {
  const notes = (spec: string) =>
    read(spec).diagnostics.filter((d) => d.code === "opening-unconnected");
  expect(notes(DRAFTED)).toMatchObject([
    { fix: { op: "setOrder", args: { page: "menu", opening: "Opening" } } },
  ]);
  expect(notes(KIOSK)).toEqual([]);
  expect(notes(DRAFTED.replace("from: datetime!", "from: string!"))).toEqual([]);
  // The operation it recommends can be made where writing the key by hand could not.
  const [note] = notes(DRAFTED);
  expect(note?.hint).toContain("smithable op setOrder menu --opening Opening");
  const files = { spec: DRAFTED, auth: draftedAuth };
  const made = applyOperation(files, "setOrder", { page: "menu", opening: "Opening" });
  expect(made.ok && notes(made.files.spec ?? "")).toEqual([]);
  // Every order page that goes by nothing is named.
  const second = applyOperation(files, "addOrderPage", {
    page: "late",
    from: "Dish",
    into: "Order",
  });
  if (!second.ok) throw new Error(second.message);
  expect(notes(second.files.spec ?? "").map((d) => d.fix?.args.page)).toEqual(
    expect.arrayContaining(["menu", "late"]),
  );
});

test("setOrder --opening fits the model that is there and takes it from visitors", () => {
  const result = applyOperation({ spec: DRAFTED, auth: draftedAuth }, "setOrder", {
    page: "menu",
    opening: "Opening",
  });
  if (!result.ok) throw new Error(result.message);
  expect(pattern(result.files.spec).opening).toEqual({
    model: "Opening",
    state: "state",
    from: "from",
    until: "until",
    note: "note",
  });
  expect(result.files.auth).toContain("read: [Dish]");
  const closed = "visitors can no longer read openings: the order page tells them what holds";
  expect(result.description).toContain(closed);
  expect(result.description).toContain(
    "openings already there hold for the order page from now on",
  );
  expect(result.description).toContain("customers read the text of the one that holds");
  // Who else would open and close the shop is said with it, for a model that is there or a new one.
  const auth = draftedAuth.replace("{ pages: all }", "{ pages: all, create: all, delete: all }");
  for (const opening of ["Opening", "Sign"])
    expect(
      applyOperation({ spec: DRAFTED, auth }, "setOrder", { page: "menu", opening }),
    ).toMatchObject({
      ok: true,
      description: expect.stringContaining(
        `anyone who signs up may add and delete ${opening.toLowerCase()}s, and so open and close the shop`,
      ),
    });
  // Nothing to fit, nothing to say.
  const again = applyOperation(result.files, "setOrder", { page: "menu", opening: "Opening" });
  expect(again).toMatchObject({ ok: true, files: result.files });
  expect(again.ok && again.description).not.toMatch(/visitors|already there/);
});

test("records visitors may add never open or close the shop, and everyone who signs up is said", () => {
  const files = {
    spec: DRAFTED,
    auth: draftedAuth.replace("create: [Order]", "create: [Order, Opening]"),
  };
  const refused = applyOperation(files, "setOrder", { page: "menu", opening: "Opening" });
  expect(refused).toMatchObject({
    ok: false,
    message:
      "Visitors may add openings, and those already there would open and close the shop. Take Opening out of public.create, look through its records, then connect it.",
  });
  const warned = (auth: string) => {
    const done = applyOperation({ spec: DRAFTED, auth }, "setOrder", {
      page: "menu",
      opening: "Opening",
    });
    if (!done.ok || !done.files.auth) throw new Error("not connected");
    const ir = read(done.files.spec).ir;
    return validateAuth(
      { path: "smithable.auth.yml", text: done.files.auth },
      ir,
    ).diagnostics.filter((d) => d.code === "opening-open-access").length;
  };
  const staff = draftedAuth.replace("{ pages: all }", "{ pages: all, create: all }");
  expect(warned(staff)).toBe(1);
  expect(warned(staff.replace("[email] }", "[email], allowedDomains: [shop.example] }"))).toBe(0);
  expect(warned(draftedAuth)).toBe(0);
  // Changing or deleting the staff's records opens and closes the shop too.
  for (const may of ["write: all", "write: [Opening]", "delete: [Opening]"])
    expect(warned(draftedAuth.replace("{ pages: all }", `{ pages: all, ${may} }`))).toBe(1);
  expect(warned(draftedAuth.replace("{ pages: all }", "{ pages: all, write: [Order] }"))).toBe(0);
});
