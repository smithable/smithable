import {
  applyOperation,
  buildJsonSchema,
  COMPANION_SCHEMAS,
  operationsSetting,
} from "@smithable/core";
import { expect, test } from "vitest";
import { parse } from "yaml";
import {
  alternativeFor,
  choicesFor,
  controlOf,
  finiteAlternatives,
  isRuleList,
  kindLabel,
  labelOf,
  numberLimits,
  operationFor,
  renameFor,
  semanticDraftReady,
  uncovered,
  valuesFor,
  wordOrList,
} from "./spec-form";

test("every key of the spec and its companion files has a control (what-it-does.md §2)", () => {
  const files = { "smithable.yml": buildJsonSchema(), ...COMPANION_SCHEMAS };
  const missing = Object.entries(files).flatMap(([file, schema]) =>
    uncovered(schema).map((path) => `${file}: ${path}`),
  );
  expect(missing).toEqual([]);
});

test("a key's control follows its schema's shape", () => {
  expect(controlOf({ type: "string", enum: ["a", "b"] })).toEqual({
    kind: "choice",
    values: ["a", "b"],
  });
  expect(controlOf({ type: "boolean" })).toEqual({ kind: "check" });
  expect(controlOf({ type: "integer", minimum: 1 })).toEqual({ kind: "number", min: 1 });
  expect(controlOf({ type: "object", additionalProperties: { type: "string" } })?.kind).toBe(
    "entries",
  );
  expect(controlOf({ type: "array", items: { type: "string" } })?.kind).toBe("list");
  expect(controlOf({ oneOf: [{ type: "string" }, { type: "object" }] })?.kind).toBe("alternatives");
});

test("a value is shown in the form it is written in; a new one in the long form", () => {
  const options = [{ type: "string" }, { type: "object", properties: {} }];
  expect(alternativeFor(options, "string!")).toBe(options[0]);
  expect(alternativeFor(options, { type: "string" })).toBe(options[1]);
  expect(alternativeFor(options, undefined)).toBe(options[1]);
});

test("a label is the description's first sentence, or the key made readable", () => {
  expect(labelOf("x", { description: "Who may sign up. Defaults to anyone." })).toBe(
    "Who may sign up",
  );
  expect(
    labelOf("currency", { description: "ISO 4217 currency code, e.g. EUR. Used for money." }),
  ).toBe("ISO 4217 currency code, e.g. EUR");
  expect(labelOf("defaultRole", {})).toBe("Default role");
  // A heading is in sentence case, also when the description is too long to serve (T4912).
  expect(labelOf("secondButton", { description: "A long sentence, ".repeat(6) })).toBe(
    "Second button",
  );
});

test("a key with an operation of its own goes through it; the rest through editSpec", () => {
  expect(operationFor("smithable.content.yml", ["pages", "home", "title"], "Hem")).toEqual([
    "setText",
    { path: ["pages", "home", "title"], text: "Hem" },
  ]);
  expect(operationFor("smithable.content.yml", ["pages", "home", "title"], undefined)).toEqual([
    "setText",
    { path: ["pages", "home", "title"], text: "" },
  ]);
  expect(operationFor("smithable.yml", ["app", "timezone"], "Europe/Stockholm")).toEqual([
    "setApp",
    { timezone: "Europe/Stockholm" },
  ]);
  expect(operationFor("smithable.yml", ["models", "Customer", "trash"], true)).toEqual([
    "setTrash",
    { model: "Customer", trash: true },
  ]);
  // The show window's switch: on and off through setWindow (T3117).
  expect(operationFor("smithable.yml", ["models", "Film", "window"], true)).toEqual([
    "setWindow",
    { model: "Film", window: true },
  ]);
  expect(operationFor("smithable.yml", ["models", "Film", "window"], undefined)).toEqual([
    "setWindow",
    { model: "Film", window: false },
  ]);
  expect(operationFor("smithable.yml", ["models", "Customer", "unique"], [])).toBeUndefined();
  expect(
    operationFor("smithable.yml", ["models", "Customer", "fields", "phone"], "phone!"),
  ).toEqual(["changeField", { model: "Customer", field: "phone", type: "phone!" }]);
  expect(
    operationFor("smithable.yml", ["models", "Customer", "fields", "phone"], undefined),
  ).toEqual(["removeField", { model: "Customer", field: "phone" }]);
  expect(operationFor("smithable.ux.yml", ["pages", "customers", "icon"], "star")).toEqual([
    "setIcon",
    { page: "customers", icon: "star" },
  ]);
  // The form's Add: a new field as a text, a new kind of record with a required name.
  expect(operationFor("smithable.yml", ["models", "Customer", "fields", "website"], {})).toEqual([
    "addField",
    { model: "Customer", field: "website", type: "string" },
  ]);
  expect(operationFor("smithable.yml", ["models", "Supplier"], {})).toEqual([
    "addModel",
    { model: "Supplier", fields: { name: "string!" } },
  ]);
  expect(operationFor("smithable.auth.yml", ["defaultAccess"], "private")).toEqual([
    "setDefaultAccess",
    { access: "private" },
  ]);
  expect(operationFor("smithable.auth.yml", ["public", "read"], ["Customer"])).toEqual([
    "setPublic",
    { read: ["Customer"] },
  ]);
});

test("a role's grants go through grant", () => {
  const auth = "smithable.auth.yml";
  expect(operationFor(auth, ["roles", "sales", "pages"], ["contacts"])).toEqual([
    "grant",
    { role: "sales", what: "pages", names: ["contacts"] },
  ]);
  expect(operationFor(auth, ["roles", "sales", "write"], "all")).toEqual([
    "grant",
    { role: "sales", what: "write", names: ["all"] },
  ]);
  expect(operationFor(auth, ["roles", "sales", "delete"], undefined)).toEqual([
    "grant",
    { role: "sales", what: "delete", names: ["none"] },
  ]);
  // No actions named is the key left out (editSpec); none only when it is what was chosen (T5767).
  expect(operationFor(auth, ["roles", "sales", "actions"], undefined)).toBeUndefined();
  expect(operationFor(auth, ["roles", "sales", "actions"], [])).toBeUndefined();
  expect(operationFor(auth, ["roles", "sales", "actions"], "none")).toEqual([
    "grant",
    { role: "sales", what: "actions", names: ["none"] },
  ]);
  expect(operationFor(auth, ["roles", "sales", "actions"], ["close"])).toEqual([
    "grant",
    { role: "sales", what: "actions", names: ["close"] },
  ]);
  expect(operationFor(auth, ["roles", "sales"], "all")).toEqual([
    "grant",
    { role: "sales", what: "all" },
  ]);
  expect(operationFor(auth, ["roles", "sales", "description"], "Sells")).toBeUndefined();
});

test("a grant is all or a list of names, offering the app's pages, kinds of record or actions", () => {
  const list = { type: "array", items: { type: "string" } };
  expect(wordOrList([{ enum: ["all"] }, list])).toEqual({ words: [{ word: "all" }], list });
  // A role's actions may be none too: a choice of its own that says what it is.
  expect(
    wordOrList([{ enum: ["all"] }, { enum: ["none"], description: "No action." }, list]),
  ).toEqual({ words: [{ word: "all" }, { word: "none", says: "No action." }], list });
  expect(wordOrList([{ type: "string" }, { type: "object" }])).toBeUndefined();
  const spec = { models: { Customer: {} }, pages: { home: {} }, actions: { close: {} } };
  const auth = "smithable.auth.yml";
  expect(choicesFor(auth, ["roles", "sales", "delete"], spec)).toEqual(["Customer"]);
  expect(choicesFor(auth, ["roles", "sales", "pages"], spec)).toEqual(["home"]);
  expect(choicesFor(auth, ["public", "read"], spec)).toEqual(["Customer"]);
  expect(choicesFor(auth, ["roles", "sales", "actions"], spec)).toEqual(["close"]);
  expect(choicesFor("smithable.yml", ["models"], spec)).toEqual([]);
});

test("an entry is renamed through its own operation; others offer no rename", () => {
  expect(renameFor("smithable.yml", ["models", "Customer", "fields", "phone"], "mobile")).toEqual([
    "renameField",
    { model: "Customer", from: "phone", to: "mobile" },
  ]);
  expect(renameFor("smithable.yml", ["models", "Customer"], "Client")).toEqual([
    "renameModel",
    { from: "Customer", to: "Client" },
  ]);
  expect(renameFor("smithable.yml", ["pages", "home"], "start")).toEqual([
    "renamePage",
    { from: "home", to: "start" },
  ]);
  expect(renameFor("smithable.yml", ["actions", "merge"], "join")).toEqual([
    "renameAction",
    { from: "merge", to: "join" },
  ]);
  expect(renameFor("smithable.yml", ["queries", "churnRisk"], "atRisk")).toEqual([
    "renameQuery",
    { from: "churnRisk", to: "atRisk" },
  ]);
  expect(renameFor("smithable.ux.yml", ["pages", "home"], "start")).toBeUndefined();
  expect(renameFor("smithable.yml", ["timers", "remind"], "nudge")).toBeUndefined();
});

test("a page, an action and a query are taken away through their own operations", () => {
  expect(operationFor("smithable.yml", ["pages", "team"], undefined)).toEqual([
    "removePage",
    { page: "team" },
  ]);
  expect(operationFor("smithable.yml", ["actions", "merge"], undefined)).toEqual([
    "removeAction",
    { action: "merge" },
  ]);
  expect(operationFor("smithable.yml", ["queries", "atRisk"], undefined)).toEqual([
    "removeQuery",
    { query: "atRisk" },
  ]);
});

test("a key's label is its schema title where core gives one, the first sentence otherwise", () => {
  expect(labelOf("currency", { title: "Currency", description: "ISO 4217 currency code." })).toBe(
    "Currency",
  );
  expect(labelOf("thing", { description: "What it holds. More words." })).toBe("What it holds");
});

test("every operation a control writes through is one core lists for its key", () => {
  const cases: [string, (string | number)[], unknown][] = [
    ["smithable.content.yml", ["pages", "home", "title"], "Hem"],
    ["smithable.yml", ["app", "name"], "Shop"],
    ["smithable.yml", ["models", "Order"], {}],
    ["smithable.yml", ["models", "Order", "fields", "note"], {}],
    ["smithable.yml", ["models", "Order", "fields", "note"], "text"],
    ["smithable.yml", ["models", "Order", "fields", "note"], undefined],
    ["smithable.yml", ["pages", "orders"], undefined],
    ["smithable.yml", ["actions", "ship"], undefined],
    ["smithable.yml", ["queries", "atRisk"], undefined],
    ["smithable.ux.yml", ["pages", "orders", "icon"], "Box"],
    ["smithable.auth.yml", ["defaultAccess"], "private"],
    ["smithable.auth.yml", ["public", "read"], ["Order"]],
    ["smithable.auth.yml", ["roles", "sales"], "all"],
    ["smithable.auth.yml", ["roles", "sales", "write"], ["Order"]],
    ["smithable.auth.yml", ["signIn", "selfSignUp"], false],
    ["smithable.auth.yml", ["signIn", "providers"], ["email"]],
    ["smithable.auth.yml", ["signIn", "allowedDomains"], ["acme.com"]],
    ["smithable.auth.yml", ["admins"], ["a@example.com"]],
    ["smithable.auth.yml", ["assistant"], undefined],
    ["smithable.auth.yml", ["api"], undefined],
    ["smithable.yml", ["app", "intent"], "Bookings without phone calls"],
    ["smithable.yml", ["models", "Order", "description"], "One order"],
    ["smithable.yml", ["models", "Order", "intent"], undefined],
    ["smithable.yml", ["models", "Order", "fields", "note", "description"], "What was said"],
    ["smithable.yml", ["models", "Order", "trash"], true],
    ["smithable.yml", ["models", "Order", "ownedBy"], "customer"],
    ["smithable.yml", ["models", "Order", "namedBy"], ["customer", "placedAt"]],
    ["smithable.yml", ["models", "Order", "review"], "all"],
    ["smithable.yml", ["models", "Order", "fields", "note", "by"], "app"],
    ["smithable.yml", ["models", "Order", "fields", "note", "unique"], "owner"],
    ["smithable.yml", ["models", "Order", "fields", "note", "locked"], true],
    ["smithable.yml", ["models", "Order", "fields", "note", "required"], { status: "paid" }],
    ["smithable.yml", ["models", "Order", "fields", "minutes", "default"], 60],
    ["smithable.yml", ["models", "Order", "fields", "minutes", "min"], 15],
    ["smithable.yml", ["models", "Order", "fields", "minutes", "max"], undefined],
    ["smithable.yml", ["models", "Order", "fields", "number", "sequence"], true],
    ["smithable.yml", ["models", "Order", "thread"], undefined],
    ["smithable.yml", ["models", "Order", "capacity"], undefined],
    ["smithable.yml", ["models", "Order", "schedule"], undefined],
    ["smithable.yml", ["models", "Order", "occupies"], undefined],
    ["smithable.yml", ["models", "Order", "unique"], [["customer", "number"]]],
    ["smithable.yml", ["pages", "orders", "route"], "/sales"],
    ["smithable.yml", ["pages", "orders", "search"], ["name"]],
    ["smithable.yml", ["pages", "orders", "filters"], ["status"]],
    ["smithable.yml", ["pages", "orders", "export"], false],
    ["smithable.yml", ["pages", "orders", "favorites"], true],
    ["smithable.yml", ["pages", "orders", "mine"], true],
    ["smithable.yml", ["pages", "orders", "period"], "placedAt"],
    ["smithable.yml", ["pages", "orders", "contact"], "owner"],
    ["smithable.yml", ["pages", "orders", "defaultFilter", "status"], "open"],
    ["smithable.yml", ["pages", "orders", "description"], "Every order"],
    ["smithable.yml", ["timers", "reminder"], undefined],
    ["smithable.yml", ["timers", "reminder", "cron"], "0 8 * * *"],
    ["smithable.yml", ["outgoing", "receipt"], undefined],
    ["smithable.yml", ["outgoing", "receipt", "to"], "owner"],
    ["smithable.yml", ["payments", "deposit"], undefined],
    ["smithable.yml", ["payments", "deposit", "amount"], "total"],
    ["smithable.yml", ["payments", "deposit", "paid", "set"], { paid: true }],
    ["smithable.yml", ["incoming", "mail"], undefined],
    ["smithable.yml", ["actions", "ship", "description"], "Sends the order"],
    ["smithable.ux.yml", ["pages", "orders", "table", "columns"], ["total"]],
    ["smithable.ux.yml", ["pages", "orders", "table", "totals"], ["total"]],
    ["smithable.ux.yml", ["pages", "orders", "table", "view"], "cards"],
    ["smithable.ux.yml", ["pages", "orders", "table", "sort"], "-total"],
    ["smithable.ux.yml", ["pages", "orders", "table", "text"], "notes"],
    ["smithable.ux.yml", ["pages", "orders", "table", "actions"], "menu"],
    ["smithable.ux.yml", ["pages", "orders", "filters", "shown"], ["status"]],
    ["smithable.ux.yml", ["pages", "orders", "filters", "look"], "chips"],
    ["smithable.ux.yml", ["pages", "orders", "calendar", "colorBy"], "status"],
    ["smithable.ux.yml", ["pages", "orders", "calendar", "view"], "agenda"],
    ["smithable.ux.yml", ["pages", "orders", "calendar", "filters"], ["timeOfDay"]],
    ["smithable.ux.yml", ["pages", "orders", "frame"], "site"],
    ["smithable.ux.yml", ["pages", "orders", "width"], "wide"],
    ["smithable.ux.yml", ["pages", "orders", "record", "pictures"], "top"],
    ["smithable.ux.yml", ["pages", "orders", "record", "first"], "thread"],
    ["smithable.ux.yml", ["pages", "orders", "form", "fieldOrder"], ["total"]],
    ["smithable.ux.yml", ["pages", "orders", "form", "columns"], 2],
    ["smithable.yml", ["pages", "home", "landing", "faq"], undefined],
  ];
  for (const [file, path, value] of cases) {
    const [op] = operationFor(file, path, value) ?? [];
    expect(op, `${file}:${path.join(".")}`).toBeDefined();
    expect(
      operationsSetting(file, path).map((o) => o.name),
      `${file}:${path.join(".")}`,
    ).toContain(op);
  }
});

test("a card's text is a field, whatever its name, false for none, or left to the rule (T5736)", () => {
  const set = (value: unknown) =>
    operationFor("smithable.ux.yml", ["pages", "orders", "table", "text"], value);
  expect(set("none")).toEqual(["setCardText", { page: "orders", field: "none" }]);
  expect(set(false)).toEqual(["setCardText", { page: "orders", noText: true }]);
  expect(set(undefined)).toEqual(["setCardText", { page: "orders" }]);
});

test("the Data keys go through their operations, a group's key written with the rest of it", () => {
  const spec = {
    models: {
      Booking: {
        fields: { session: "Session!", status: "booked | cancelled" },
        capacity: { per: "session", max: "session.capacity", where: { status: "booked" } },
      },
      Message: { fields: { body: "text", from: "email" }, thread: { body: "body" } },
    },
  };
  const at = ["models", "Booking", "capacity"];
  expect(
    operationFor("smithable.yml", [...at, "closes"], "1 hour before session.startsAt", spec),
  ).toEqual([
    "setCapacity",
    {
      model: "Booking",
      per: "session",
      max: "session.capacity",
      where: { status: "booked" },
      closes: "1 hour before session.startsAt",
    },
  ]);
  expect(operationFor("smithable.yml", [...at, "max"], 12, spec)?.[1]).toMatchObject({ max: "12" });
  expect(operationFor("smithable.yml", at, undefined, spec)).toEqual([
    "setCapacity",
    { model: "Booking", per: "none" },
  ]);
  // closesChanges goes with the deadline it needs.
  const until = { ...spec.models.Booking.capacity, cancelUntil: "session.startsAt" };
  const timed = { models: { Booking: { ...spec.models.Booking, capacity: until } } };
  expect(operationFor("smithable.yml", [...at, "closesChanges"], true, timed)?.[1]).toMatchObject({
    cancelUntil: "session.startsAt",
    closesChanges: true,
  });
  expect(
    operationFor("smithable.yml", [...at, "closesChanges"], true, spec)?.[1],
  ).not.toHaveProperty("closesChanges");
  // The deadline taken out of the whole group, as its form saves it, takes closesChanges along.
  const { cancelUntil: _out, ...open } = { ...until, closesChanges: true };
  const closing = {
    models: { Booking: { capacity: { ...open, cancelUntil: "session.startsAt" } } },
  };
  expect(operationFor("smithable.yml", at, open, closing)).toEqual([
    "setCapacity",
    { model: "Booking", per: "session", max: "session.capacity", where: { status: "booked" } },
  ]);
  // A capacity without its limit yet stays with editSpec until it is whole.
  expect(operationFor("smithable.yml", [...at, "max"], undefined, spec)).toBeUndefined();
  const thread = ["models", "Message", "thread"];
  expect(operationFor("smithable.yml", [...thread, "author"], "from", spec)).toEqual([
    "setThread",
    { model: "Message", body: "body", author: "from" },
  ]);
  // A side half given waits for its other half with editSpec.
  expect(
    operationFor("smithable.yml", [...thread, "side"], { field: "from" }, spec),
  ).toBeUndefined();
  expect(operationFor("smithable.yml", ["models", "Message", "review"], [])).toEqual([
    "setReview",
    { model: "Message", fields: ["none"] },
  ]);
  // A key taken away from it: setThread keeps what it is not given, so editSpec takes it away.
  expect(operationFor("smithable.yml", [...thread, "body"], undefined, spec)).toBeUndefined();
  const field = ["models", "Booking", "fields", "status"];
  expect(operationFor("smithable.yml", [...field, "locked"], { status: "cancelled" })).toEqual([
    "setFieldRules",
    { model: "Booking", field: "status", once: false, locked: { status: "cancelled" } },
  ]);
  expect(operationFor("smithable.yml", [...field, "locked"], undefined)?.[1]).toMatchObject({
    once: false,
    locked: {},
  });
  // Always required is the type's "!", through changeField; only a condition is a field rule.
  expect(operationFor("smithable.yml", [...field, "required"], true)).toBeUndefined();
  expect(operationFor("smithable.yml", [...field, "unique"], undefined)?.[1]).toMatchObject({
    unique: "false",
  });
  expect(operationFor("smithable.yml", [...field, "intent"], "")).toEqual([
    "setMeaning",
    { concept: "Booking.status", intent: "" },
  ]);
  expect(operationFor("smithable.yml", ["models", "Booking", "namedBy"], "session")).toEqual([
    "setNamedBy",
    { model: "Booking", parts: ["session"] },
  ]);
  expect(operationFor("smithable.yml", ["models", "Booking", "ownedBy"], undefined)).toEqual([
    "setOwner",
    { model: "Booking" },
  ]);
  expect(operationFor("smithable.yml", ["models", "Booking", "review"], undefined)).toEqual([
    "setReview",
    { model: "Booking", fields: ["none"] },
  ]);
});

test("a schedule, what a booking occupies and fields unique together, each through its operation", () => {
  const spec = {
    models: {
      Barber: {
        fields: { name: "string!" },
        schedule: { hours: { "mon-fri": "09:00-17:00" }, gap: 10 },
      },
      Visit: {
        fields: {
          barber: "Barber!",
          startsAt: "datetime!",
          minutes: "int!",
          customer: "string!",
          day: "date!",
        },
        occupies: {
          resource: "barber",
          starts: "startsAt",
          duration: "minutes",
          cancelUntil: "12h",
        },
        unique: [["barber", "startsAt"]],
      },
    },
  };
  const schedule = ["models", "Barber", "schedule"];
  expect(operationFor("smithable.yml", [...schedule, "hours", "sat"], "10:00-14:00", spec)).toEqual(
    [
      "setSchedule",
      { model: "Barber", hours: { "mon-fri": "09:00-17:00", sat: "10:00-14:00" }, gap: "10" },
    ],
  );
  // A merging setter retains omitted keys; removal falls back to editSpec.
  expect(operationFor("smithable.yml", [...schedule, "gap"], undefined, spec)).toBeUndefined();
  expect(operationFor("smithable.yml", schedule, undefined, spec)).toEqual([
    "setSchedule",
    { model: "Barber", hours: "none" },
  ]);
  const occupies = ["models", "Visit", "occupies"];
  expect(
    operationFor("smithable.yml", [...occupies, "cancelUntil"], undefined, spec),
  ).toBeUndefined();
  expect(operationFor("smithable.yml", [...occupies, "starts"], undefined, spec)).toBeUndefined();
  expect(operationFor("smithable.yml", [...occupies, "closesChanges"], true, spec)).toEqual([
    "setOccupies",
    {
      model: "Visit",
      resource: "barber",
      starts: "startsAt",
      duration: "minutes",
      cancelUntil: "12h",
      closesChanges: true,
    },
  ]);
  const unique = ["models", "Visit", "unique"];
  expect(
    operationFor(
      "smithable.yml",
      unique,
      [
        ["barber", "startsAt"],
        ["customer", "day"],
      ],
      spec,
    ),
  ).toEqual(["setUnique", { model: "Visit", fields: ["customer", "day"] }]);
  expect(operationFor("smithable.yml", unique, undefined, spec)).toEqual([
    "setUnique",
    { model: "Visit", fields: ["barber", "startsAt"], remove: true },
  ]);
  expect(
    operationFor(
      "smithable.yml",
      [...unique, 0],
      { fields: ["barber", "startsAt"], scope: "app" },
      spec,
    ),
  ).toEqual(["setUnique", { model: "Visit", fields: ["barber", "startsAt"], scope: "app" }]);
  // Two rules changed at once are more than one operation: editSpec writes them.
  expect(operationFor("smithable.yml", unique, [["customer", "day"]], spec)).toBeUndefined();
});

test("a page's lists, filters and choices each go through their own operation", () => {
  const spec = {
    pages: {
      orders: {
        crud: "Order",
        filters: ["status", "placedAt"],
        defaultFilter: { placedAt: "upcoming" },
        contact: { to: "owner", keep: "Note" },
      },
    },
    actions: { report: { on: "Order" } },
  };
  const page = (...rest: (string | number)[]) => ["pages", "orders", ...rest];
  expect(operationFor("smithable.yml", page("search"), ["name", "email"])).toEqual([
    "setSearch",
    { page: "orders", fields: ["name", "email"] },
  ]);
  expect(operationFor("smithable.yml", page("filters"), undefined)).toEqual([
    "setFilters",
    { page: "orders", fields: [] },
  ]);
  expect(operationFor("smithable.yml", page("sortable"), ["total"])?.[0]).toBe("setSortable");
  expect(operationFor("smithable.yml", page("export"), false)).toEqual([
    "setExport",
    { page: "orders", offered: "off" },
  ]);
  expect(operationFor("smithable.yml", page("import"), undefined)).toEqual([
    "setImport",
    { page: "orders", offered: "rule" },
  ]);
  expect(operationFor("smithable.yml", page("favorites"), "only")?.[1]).toEqual({
    page: "orders",
    mode: "only",
  });
  expect(operationFor("smithable.yml", page("mine"), undefined)?.[1]).toEqual({
    page: "orders",
    mode: "off",
  });
  expect(operationFor("smithable.yml", page("period"), { Invoice: "issuedOn" })).toEqual([
    "setPeriod",
    { page: "orders", byModel: { Invoice: "issuedOn" } },
  ]);
  expect(operationFor("smithable.yml", page("contact", "keep"), undefined, spec)).toEqual([
    "setContact",
    { page: "orders", to: "owner" },
  ]);
  expect(operationFor("smithable.yml", page("contact"), undefined, spec)).toEqual([
    "setContact",
    { page: "orders" },
  ]);
  // One filter's value at a time; a list of values is written as setDefaultFilter reads it.
  expect(
    operationFor(
      "smithable.yml",
      page("defaultFilter"),
      { placedAt: "upcoming", status: ["open", "paid"] },
      spec,
    ),
  ).toEqual(["setDefaultFilter", { page: "orders", field: "status", value: "open,paid" }]);
  expect(operationFor("smithable.yml", page("defaultFilter", "placedAt"), undefined, spec)).toEqual(
    ["setDefaultFilter", { page: "orders", field: "placedAt", value: "none" }],
  );
  expect(operationFor("smithable.yml", page("intent"), "Find an order fast", spec)).toEqual([
    "setMeaning",
    { concept: "orders", intent: "Find an order fast" },
  ]);
  // A page named like an action: setMeaning would explain the action, so editSpec writes it.
  expect(
    operationFor("smithable.yml", ["pages", "report", "intent"], "Monthly figures", spec),
  ).toBeUndefined();
});

test("a default filter value with a comma of its own stays with editSpec", () => {
  expect(
    operationFor(
      "smithable.yml",
      ["pages", "orders", "defaultFilter", "status"],
      ["on hold, waiting"],
    ),
  ).toBeUndefined();
});

test("a section taken away, and which records one shows, through their operations", () => {
  const home = (...rest: string[]) => ["pages", "home", "landing", ...rest];
  expect(operationFor("smithable.yml", home("faq"), undefined)).toEqual([
    "removeSection",
    { page: "home", section: "faq" },
  ]);
  expect(operationFor("smithable.yml", home("items", "where"), { featured: "true" })).toEqual([
    "setSectionWhere",
    { page: "home", section: "items", where: { featured: "true" } },
  ]);
  expect(
    operationFor("smithable.yml", ["pages", "about", "sections", "team", "where"], undefined),
  ).toEqual(["setSectionWhere", { page: "about", section: "team", where: {} }]);
  // The hero's buttons are any section's key in the schema: editSpec writes them.
  expect(operationFor("smithable.yml", home("hero", "button"), "items")).toBeUndefined();
});

test("a page's look, one key to one operation, and each taken away as that operation says", () => {
  const ux = (...rest: string[]) => ["pages", "orders", ...rest];
  expect(operationFor("smithable.ux.yml", ux("table", "columns"), ["customer", "total"])).toEqual([
    "setColumns",
    { page: "orders", columns: ["customer", "total"] },
  ]);
  expect(operationFor("smithable.ux.yml", ux("table", "columns"), undefined)).toEqual([
    "setColumns",
    { page: "orders" },
  ]);
  expect(operationFor("smithable.ux.yml", ux("table", "sort"), undefined)).toEqual([
    "setSort",
    { page: "orders", field: "none" },
  ]);
  expect(operationFor("smithable.ux.yml", ux("table", "view"), "cards")?.[1]).toEqual({
    page: "orders",
    view: "cards",
  });
  expect(operationFor("smithable.ux.yml", ux("calendar", "view"), undefined)?.[1]).toEqual({
    page: "orders",
    view: "inherit",
  });
  expect(operationFor("smithable.ux.yml", ux("frame"), undefined)?.[1]).toEqual({
    page: "orders",
    frame: "default",
  });
  expect(operationFor("smithable.ux.yml", ux("form", "columns"), 2)?.[1]).toEqual({
    page: "orders",
    columns: 2,
  });
  expect(operationFor("smithable.ux.yml", ux("filters", "shown"), undefined)?.[1]).toEqual({
    page: "orders",
    fields: [],
  });
  // A list where a word is expected (or the other way round) is left to editSpec's checks.
  expect(operationFor("smithable.ux.yml", ux("table", "sort"), ["total"])).toBeUndefined();
  expect(operationFor("smithable.ux.yml", ux("table", "header"), "x")).toBeUndefined();
});

test("timers, outgoing mail, payments, incoming calls and an action's meaning through their operations", () => {
  const y = "smithable.yml";
  expect(operationFor(y, ["timers", "reminder"], undefined)).toEqual([
    "removeTimer",
    { name: "reminder" },
  ]);
  expect(operationFor(y, ["outgoing", "receipt"], undefined)).toEqual([
    "removeOutgoing",
    { outgoing: "receipt" },
  ]);
  expect(operationFor(y, ["payments", "deposit"], undefined)).toEqual([
    "removePayment",
    { name: "deposit" },
  ]);
  expect(operationFor(y, ["incoming", "mail"], undefined)).toEqual([
    "removeIncoming",
    { name: "mail" },
  ]);
  expect(operationFor(y, ["timers", "reminder", "every"], "1 day")).toEqual([
    "setTimer",
    { name: "reminder", every: "1 day" },
  ]);
  expect(operationFor(y, ["timers", "reminder", "at"], undefined)?.[1]).toEqual({
    name: "reminder",
    at: "none",
  });
  expect(operationFor(y, ["timers", "reminder", "where"], { status: "open" })?.[1]).toEqual({
    name: "reminder",
    where: { status: "open" },
  });
  expect(operationFor(y, ["outgoing", "receipt", "to"], "customer.email")).toEqual([
    "setOutgoingTo",
    { outgoing: "receipt", to: "customer.email" },
  ]);
  expect(operationFor(y, ["payments", "deposit", "description"], undefined)?.[1]).toEqual({
    name: "deposit",
    description: "none",
  });
  expect(operationFor(y, ["payments", "deposit", "paid", "set"], { paid: true })?.[1]).toEqual({
    name: "deposit",
    paidSet: { paid: true },
  });
  expect(operationFor(y, ["payments", "deposit", "refund", "by"], ["staff"])?.[1]).toEqual({
    name: "deposit",
    refundBy: ["staff"],
  });
  expect(operationFor(y, ["actions", "merge", "intent"], "One customer, not two")).toEqual([
    "setMeaning",
    { concept: "merge", intent: "One customer, not two" },
  ]);
  expect(operationFor(y, ["payments", "deposit", "refund", "by"], undefined)?.[1]).toEqual({
    name: "deposit",
    refundBy: ["none"],
  });
  // A payment's amount taken away has no "none": editSpec writes it, and the checks say why not.
  expect(operationFor(y, ["payments", "deposit", "amount"], undefined)).toBeUndefined();
});

test("the whole app's look goes through its operations", () => {
  const u = "smithable.ux.yml";
  expect(operationFor(u, ["aiBadge"], false)).toEqual(["setAiBadge", { value: "off" }]);
  expect(operationFor(u, ["aiBadge"], true)).toEqual(["setAiBadge", { value: "on" }]);
  expect(operationFor(u, ["aiBadge"], undefined)).toEqual(["setAiBadge", { value: "default" }]);
  expect(operationFor(u, ["builtWith"], true)).toEqual(["setBuiltWith", { value: "on" }]);
  expect(operationFor(u, ["builtWith"], undefined)).toEqual(["setBuiltWith", { value: "off" }]);
  expect(operationFor(u, ["chrome"], undefined)).toEqual(["setChrome", { chrome: "inherit" }]);
  expect(operationFor(u, ["navigation"], "topbar")).toEqual([
    "setMenuLayout",
    { navigation: "topbar" },
  ]);
  expect(operationFor(u, ["menuActive"], "subtle")).toEqual([
    "setMenuActive",
    { active: "subtle" },
  ]);
  expect(operationFor(u, ["assistant", "voice"], "formal")).toEqual([
    "setAssistantVoice",
    { voice: "formal" },
  ]);
  expect(operationFor(u, ["assistant", "dictation"], true)).toEqual([
    "setAssistantDictation",
    { value: "on" },
  ]);
  expect(operationFor(u, ["assistant", "dictation"], false)).toEqual([
    "setAssistantDictation",
    { value: "off" },
  ]);
  expect(operationFor(u, ["theme", "preset"], "minimal")).toEqual([
    "setTheme",
    { preset: "minimal" },
  ]);
  expect(operationFor(u, ["theme", "brand", "primary"], undefined)).toEqual([
    "setTheme",
    { primary: "none" },
  ]);
  expect(operationFor(u, ["theme", "density"], "compact")).toEqual([
    "setTheme",
    { density: "compact" },
  ]);
  // Motion's "none" is no motion at all, so taking the key away stays with editSpec.
  expect(operationFor(u, ["theme", "motion"], undefined)).toBeUndefined();
});

test("Who can: sign-in, the administrators, the roles, Ask and the API, each through its operation", () => {
  const a = "smithable.auth.yml";
  const auth = {
    signIn: { providers: ["email"], selfSignUp: false },
    admins: ["owner@example.com"],
    roles: { admin: "all", sales: { description: "Sells", read: ["Order"] }, member: {} },
    assistant: { for: ["sales"], may: "change" },
    api: { models: ["Order"], actions: ["ship"], assistants: { delete: true } },
  };
  expect(operationFor(a, ["signIn", "selfSignUp"], undefined)).toEqual([
    "setSignUp",
    { who: "anyone" },
  ]);
  expect(operationFor(a, ["signIn", "selfSignUp"], false)).toEqual([
    "setSignUp",
    { who: "invited" },
  ]);
  expect(operationFor(a, ["signIn", "changeOwnName"], undefined)).toEqual([
    "setNameChange",
    { who: "people" },
  ]);
  expect(operationFor(a, ["signIn", "changeOwnName"], false)).toEqual([
    "setNameChange",
    { who: "admins" },
  ]);
  expect(operationFor(a, ["signIn", "providers"], ["email", "google"])).toEqual([
    "setProviders",
    { providers: ["email", "google"] },
  ]);
  // Without providers there is no sign-in: not a change a list control makes.
  expect(operationFor(a, ["signIn", "providers"], undefined)).toBeUndefined();
  expect(operationFor(a, ["signIn", "allowedDomains"], undefined)).toEqual([
    "setDomains",
    { domains: [] },
  ]);
  expect(operationFor(a, ["admins"], ["owner@example.com", "boss@example.com"])).toEqual([
    "setAdmins",
    { admins: ["owner@example.com", "boss@example.com"] },
  ]);
  // An app with sign-in keeps at least one administrator: an empty list is editSpec's to refuse.
  expect(operationFor(a, ["admins"], undefined)).toBeUndefined();
  // A role's description with every role as it is; setRoles keeps what each was granted.
  expect(operationFor(a, ["roles", "member", "description"], "Books classes", auth)).toEqual([
    "setRoles",
    { roles: { admin: "", sales: "Sells", member: "Books classes" } },
  ]);
  expect(operationFor(a, ["roles", "sales", "description"], undefined, auth)).toBeUndefined();
  expect(operationFor(a, ["defaultRole"], "member", auth)).toEqual([
    "setRoles",
    { roles: { admin: "", sales: "Sells", member: "" }, defaultRole: "member" },
  ]);
  // The new users' role the file has is given again with a description, never dropped or added.
  const chosen = { ...auth, defaultRole: "member" };
  expect(operationFor(a, ["roles", "sales", "description"], "Sells more", chosen)?.[1]).toEqual({
    roles: { admin: "", sales: "Sells more", member: "" },
    defaultRole: "member",
  });
  const one = { roles: { admin: "all", member: {} } };
  expect(operationFor(a, ["roles", "member", "description"], "Books", one)).toBeUndefined();
  // An edit of except beside a list writes nothing through setApi: editSpec says why not.
  expect(operationFor(a, ["api", "except"], ["Secret"], auth)).toBeUndefined();
  // A left-over except is dropped when models change from all to a list.
  expect(
    operationFor(a, ["api", "models"], ["Order"], {
      ...auth,
      api: { models: "all", except: ["Secret"] },
    })?.[1],
  ).not.toHaveProperty("except");
  expect(operationFor(a, ["assistant", "may"], undefined, auth)).toEqual([
    "setAssistant",
    { for: ["sales"] },
  ]);
  expect(operationFor(a, ["assistant", "for"], "signed-in", auth)).toEqual([
    "setAssistant",
    { for: ["signed-in"], may: "change" },
  ]);
  expect(operationFor(a, ["assistant"], undefined, auth)).toEqual(["setAssistant", { for: [] }]);
  expect(
    operationFor(a, ["api", "except"], ["Secret"], {
      ...auth,
      api: { ...auth.api, models: "all" },
    })?.[1],
  ).toEqual({
    models: ["all"],
    actions: ["ship"],
    except: ["Secret"],
    assistants: true,
    assistantsDelete: true,
  });
  expect(operationFor(a, ["api", "assistants"], undefined, auth)).toEqual([
    "setApi",
    { models: ["Order"], actions: ["ship"] },
  ]);
  expect(operationFor(a, ["api", "models"], "all", auth)?.[1]).toMatchObject({ models: ["all"] });
  expect(operationFor(a, ["api"], undefined, auth)).toEqual(["setApi", {}]);
});

test("an emptied default box takes the default away", () => {
  expect(
    operationFor("smithable.yml", ["models", "Order", "fields", "minutes", "default"], ""),
  ).toEqual(["setFieldDefault", { model: "Order", field: "minutes", remove: true }]);
});

test("unset finite alternatives offer typed values without treating free text as a menu", () => {
  expect(finiteAlternatives([{ type: "boolean" }, { enum: ["only"] }])).toEqual([
    false,
    true,
    "only",
  ]);
  expect(finiteAlternatives([{ const: 0 }, { enum: [0, "0"] }])).toEqual([0, "0"]);
  expect(finiteAlternatives([{ type: "string" }, { type: "boolean" }])).toBeUndefined();
  expect(finiteAlternatives([{ type: "object" }])).toBeUndefined();
});

test("numeric bounds use the schema and the other field limit without inventing restrictions", () => {
  const document = { models: { Item: { fields: { price: { min: -3.5, max: 9.5 } } } } };
  const path = ["models", "Item", "fields", "price"];
  expect(numberLimits({ type: "number" }, [...path, "min"], document)).toEqual({
    max: 9.5,
    integer: false,
  });
  expect(numberLimits({ type: "number" }, [...path, "max"], document)).toEqual({
    min: -3.5,
    integer: false,
  });
  expect(numberLimits({ type: "integer", minimum: 1, maximum: 5 }, ["limit"], document)).toEqual({
    min: 1,
    max: 5,
    integer: true,
  });
  expect(numberLimits({ type: "number", maximum: 4 }, [...path, "min"], document)).toEqual({
    max: 4,
    integer: false,
  });
  expect(numberLimits({ type: "number" }, [...path, "default"], document)).toEqual({
    integer: false,
  });
});

test("domain rule additions stay drafts until written and named existing rules remain intact", () => {
  const schema = {
    type: "array",
    "x-semantic": true,
    items: {
      oneOf: [{ type: "string" }, { type: "object", properties: { rule: { type: "string" } } }],
    },
  };
  const named = { id: "no-overbooking", rule: "Never overbook a room." };
  expect(isRuleList(schema)).toBe(true);
  expect(isRuleList({ ...schema, "x-semantic": false })).toBe(false);
  expect(semanticDraftReady(schema, [named, ""], [named])).toBe(false);
  expect(semanticDraftReady(schema, [named, "   "], [named])).toBe(false);
  expect(semanticDraftReady(schema, [named, "Keep the receipt."], [named])).toBe(true);
  expect(semanticDraftReady(schema, [named], [named])).toBe(true);
  expect(semanticDraftReady(schema, undefined, [named])).toBe(true);
  expect(semanticDraftReady(schema, [""], [""])).toBe(true);
  expect(semanticDraftReady(schema, [""], [named, ""])).toBe(true);
  expect(semanticDraftReady(schema, ["", ""], [""])).toBe(false);
  expect(
    semanticDraftReady({ type: "object", properties: { rules: schema } }, { rules: [""] }, {}),
  ).toBe(false);
});

test("new control values round-trip through the existing operations", () => {
  const spec = `smithable: 0.1
app: { name: Controls, timezone: UTC }
models:
  Item:
    fields:
      name: string!
      amount: { type: decimal, min: -3.5, max: 9.5 }
pages:
  items: { crud: Item }
`;
  for (const value of [true, false, "only"]) {
    expect(
      applyOperation({ spec }, "editSpec", {
        file: "smithable.yml",
        path: ["pages", "items", "favorites"],
        value,
      }).ok,
    ).toBe(true);
  }
  for (const type of ["pictures", "file", "files"]) {
    expect(
      applyOperation({ spec }, "addField", { model: "Item", field: "attachment", type }).ok,
    ).toBe(true);
  }
  const rules = [{ id: "receipt", rule: "Keep every receipt." }, "Keep the total accurate."];
  expect(
    applyOperation({ spec }, "editSpec", {
      file: "smithable.yml",
      path: ["models", "Item", "rules"],
      value: rules,
    }).ok,
  ).toBe(true);
  expect(
    applyOperation({ spec }, "setFieldRange", {
      model: "Item",
      field: "amount",
      min: -2.5,
      max: 9.5,
    }).ok,
  ).toBe(true);
  expect(
    applyOperation({ spec }, "setFieldRange", { model: "Item", field: "amount", min: 10, max: 9.5 })
      .ok,
  ).toBe(false);
});

test("removing an optional dependent key replaces it through editSpec instead of retaining it", () => {
  const groups = {
    capacity: { per: "room", max: 3, closes: "ends" },
    schedule: { hours: { "mon-fri": "09:00-17:00" }, gap: 5 },
    occupies: { resource: "room", starts: "starts", duration: "minutes", while: { active: true } },
  };
  const whole = { models: { Item: groups } };
  for (const [group, key] of [
    ["capacity", "closes"],
    ["schedule", "gap"],
    ["occupies", "while"],
  ])
    expect(
      operationFor("smithable.yml", ["models", "Item", group, key], undefined, whole),
    ).toBeUndefined();
});

test("the dependent-key editSpec fallback actually removes a saved optional value", () => {
  const spec = `smithable: 0.1
app: { name: Schedule, timezone: UTC }
models:
  Room:
    fields: { name: string! }
    schedule: { hours: { mon: '09:00-17:00' }, gap: 5 }
`;
  const path = ["models", "Room", "schedule", "gap"];
  const document = parse(spec);
  expect(operationFor("smithable.yml", path, undefined, document)).toBeUndefined();
  const result = applyOperation({ spec }, "editSpec", { file: "smithable.yml", path, value: null });
  expect(result.ok).toBe(true);
  if (!result.ok) throw Error(result.message);
  expect(parse(result.files.spec).models.Room.schedule).toEqual({ hours: { mon: "09:00-17:00" } });
});

test("a film's two forms show as one group of keys, with no kind to choose (T1557)", () => {
  const find = (node: unknown): Record<string, unknown> | undefined => {
    if (!node || typeof node !== "object") return undefined;
    const film = (node as { properties?: Record<string, unknown> }).properties?.film;
    if (film) return film as Record<string, unknown>;
    for (const child of Object.values(node)) {
      const found = find(child);
      if (found) return found;
    }
    return undefined;
  };
  const film = find(COMPANION_SCHEMAS["smithable.content.yml"]);
  expect(film).toBeDefined();
  const control = controlOf(film as Parameters<typeof controlOf>[0]);
  expect(control?.kind).toBe("group");
  expect(control && "kinds" in control ? control.kinds : undefined).toBeUndefined();
  expect(control && "keys" in control ? control.keys.map(([key]) => key) : []).toEqual([
    "src",
    "asset",
    "heights",
    "generated",
    "kind",
  ]);
});

test("a page's kind key reads in Studio's words, not the spec's (T1669)", () => {
  // The No code page form showed "crud" and "A model to list, view, create, edit and delete".
  expect(kindLabel(["pages", "orders", "crud"])).toBe("A list of records");
  expect(kindLabel(["pages", "visits", "calendar"])).toBe("A calendar of");
  // A key below the kind, or a kind's name elsewhere, keeps its own label.
  expect(kindLabel(["pages", "visits", "calendar", "model"])).toBeUndefined();
  expect(kindLabel(["models", "Order", "crud"])).toBeUndefined();
});

test("a chart's choices go through setChart, so Studio and the command line write the same files (T2910)", () => {
  const spec = `smithable: 0.1
app: { name: Kiln }
models:
  Firing:
    fields:
      firedOn: date
      glaze: matte | gloss | raw
      kiln: gas | wood
      hours: decimal
pages:
  firings: { crud: Firing }
  overview:
    dashboard:
      glazes: { sum: Firing.hours, by: glaze }
      total: { count: Firing }
  log:
    route: /log
    sections:
      intro: { text: }
      weekly: { chart: { count: Firing, by: firedOn, period: week } }
      outro: { text: }
`;
  const content = `smithableContent: 0.1
languages: [sv]
pages:
  log:
    title: Log
    weekly: { title: Firings a week }
  overview:
    glazes: { label: Hours by glaze }
`;
  const translations = {
    sv: `smithableContent: 0.1\npages:\n  log:\n    title: Logg\n    weekly: { title: Bränningar i veckan }\n  overview:\n    glazes: { label: Timmar per glasyr }\n`,
  };
  const files = { spec, content, translations };
  const whole = parse(spec);
  const steps: [(string | number)[], unknown, Record<string, unknown>][] = [
    [["pages", "log", "sections", "weekly", "chart", "view"], "line", { view: "line" }],
    [["pages", "log", "sections", "weekly", "chart", "period"], undefined, { period: "none" }],
    [["pages", "overview", "dashboard", "glazes", "view"], "donut", { view: "donut" }],
    [["pages", "overview", "dashboard", "glazes", "view"], undefined, { view: "bar" }],
  ];
  for (const [path, value, args] of steps) {
    const chart = path[3] as string;
    const page = path[1] as string;
    const form = operationFor("smithable.yml", path, value, whole);
    expect(form).toEqual(["setChart", { page, chart, ...args }]);
    const studio = applyOperation(files, "setChart", form?.[1] ?? {});
    const line = applyOperation(files, "setChart", { page, chart, ...args });
    if (!studio.ok || !line.ok)
      throw new Error(JSON.stringify(studio.ok ? line : studio).slice(0, 600));
    expect(studio.files).toEqual(line.files);
    // The measure, the order of the sections and of the keys, and every language's texts kept.
    expect(line.files.content).toBe(content);
    expect(line.files.translations).toEqual(translations);
    const changed = line.files.spec;
    expect(changed.indexOf("intro:")).toBeLessThan(changed.indexOf("weekly:"));
    expect(changed.indexOf("weekly:")).toBeLessThan(changed.indexOf("outro:"));
    expect(changed.indexOf("glazes:")).toBeLessThan(changed.indexOf("total:"));
  }
  expect(
    applyOperation(
      files,
      "setChart",
      steps[0]?.[2] && { page: "log", chart: "weekly", view: "line" },
    ),
  ).toMatchObject({
    ok: true,
    files: {
      spec: expect.stringContaining(
        "weekly: { chart: { count: Firing, by: firedOn, period: week, view: line } }",
      ),
    },
  });
  // Entering or leaving a split view changes the view and the series in one edit.
  const split = parse(
    spec.replace(
      "glazes: { sum: Firing.hours, by: glaze }",
      "glazes: { sum: Firing.hours, by: glaze, view: stackedBar, series: kiln }",
    ),
  );
  const tile = ["pages", "overview", "dashboard", "glazes"];
  expect(operationFor("smithable.yml", [...tile, "series"], "kiln", whole)).toEqual([
    "setChart",
    { page: "overview", chart: "glazes", series: "kiln", view: "groupedBar" },
  ]);
  expect(operationFor("smithable.yml", [...tile, "series"], undefined, split)).toEqual([
    "setChart",
    { page: "overview", chart: "glazes", series: "none", view: "bar" },
  ]);
  expect(operationFor("smithable.yml", [...tile, "view"], "donut", split)).toEqual([
    "setChart",
    { page: "overview", chart: "glazes", view: "donut", series: "none" },
  ]);
  expect(operationFor("smithable.yml", [...tile, "view"], "groupedBar", split)).toEqual([
    "setChart",
    { page: "overview", chart: "glazes", view: "groupedBar" },
  ]);
  for (const [path, value, document] of [
    [[...tile, "series"], "kiln", whole],
    [[...tile, "series"], undefined, split],
    [[...tile, "view"], "donut", split],
  ] as const) {
    const text =
      document === whole
        ? spec
        : spec.replace(
            "glazes: { sum: Firing.hours, by: glaze }",
            "glazes: { sum: Firing.hours, by: glaze, view: stackedBar, series: kiln }",
          );
    const args = operationFor("smithable.yml", [...path], value, document)?.[1] ?? {};
    expect(
      applyOperation({ spec: text, content, translations }, "setChart", args).ok,
      JSON.stringify(args),
    ).toBe(true);
  }
  // Not a chart yet, or a by taken away: the file's own edit, as before.
  expect(
    operationFor(
      "smithable.yml",
      ["pages", "overview", "dashboard", "total", "view"],
      "line",
      whole,
    )?.[0],
  ).not.toBe("setChart");
  expect(
    operationFor(
      "smithable.yml",
      ["pages", "log", "sections", "weekly", "chart", "by"],
      undefined,
      whole,
    )?.[0],
  ).not.toBe("setChart");
});

test("a chart's view offers split views only with a series, and only them while it has one; each accepted", () => {
  const spec = `smithable: 0.1
app: { name: Quarry }
models:
  Load:
    fields: { cutOn: date!, stone: slate | granite, truck: small | large, tons: decimal, site: Site }
  Site:
    fields: { name: string!, region: east | west, openedOn: date }
pages:
  loads: { crud: Load }
  yard:
    dashboard:
      total: { count: Load }
      plain: { count: Load, by: cutOn }
      split: { count: Load, by: cutOn, view: stackedBar, series: truck }
      stones: { count: Load, by: stone }
      regions: { count: Load, by: site.region }
      mean: { average: Load.tons, by: stone }
      meanSplit: { average: Load.tons, by: stone, view: groupedBar, series: truck }
`;
  const views = ["bar", "line", "pie", "donut", "groupedBar", "stackedBar"];
  const whole = parse(spec);
  const offered = (tile: string) =>
    valuesFor("smithable.yml", ["pages", "yard", "dashboard", tile, "view"], views, whole);
  expect(offered("total")).toEqual([]);
  expect(offered("plain")).toEqual(["bar", "line"]);
  expect(offered("split")).toEqual(["groupedBar", "stackedBar"]);
  expect(offered("stones")).toEqual(["bar", "pie", "donut"]);
  expect(offered("regions")).toEqual(["bar", "pie", "donut"]);
  // A path that names no choice (the file's own error) offers bars alone.
  const broken = parse(spec.replace("by: site.region", "by: site.missing"));
  expect(
    valuesFor("smithable.yml", ["pages", "yard", "dashboard", "regions", "view"], views, broken),
  ).toEqual(["bar"]);
  // A date one reference away, or a path further than one: no line, no pie.
  // A trailing dot (site., stone.) names no field: bars alone, never the choice it starts with.
  for (const by of ["site.openedOn", "site.region.extra", "stone.", "site."]) {
    const far = parse(spec.replace("by: site.region", `by: ${by}`));
    expect(
      valuesFor("smithable.yml", ["pages", "yard", "dashboard", "regions", "view"], views, far),
      by,
    ).toEqual(["bar"]);
  }
  expect(offered("mean")).toEqual(["bar"]);
  expect(offered("meanSplit")).toEqual(["groupedBar"]);
  // Every view offered, sent as the form sends it, is one core takes.
  for (const tile of ["plain", "split", "stones", "regions", "mean", "meanSplit"])
    for (const view of offered(tile)) {
      const args =
        operationFor(
          "smithable.yml",
          ["pages", "yard", "dashboard", tile, "view"],
          view,
          whole,
        )?.[1] ?? {};
      expect(applyOperation({ spec }, "setChart", args).ok, `${tile} ${view}`).toBe(true);
    }
  expect(valuesFor("smithable.yml", ["pages", "yard", "period"], views, whole)).toEqual(views);
  // What the form sends for each view a line chart can be drawn as, and a split one, core takes.
  for (const [tile, view] of [
    ["plain", "line"],
    ["split", "groupedBar"],
  ] as const) {
    const path = ["pages", "yard", "dashboard", tile, "view"];
    const args = operationFor("smithable.yml", path, view, whole)?.[1] ?? {};
    expect(applyOperation({ spec }, "setChart", args).ok, `${tile} ${view}`).toBe(true);
  }
});
