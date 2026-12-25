import { expect, test } from "vitest";
import { applyOperation } from "./apply.js";
import { validateAuth } from "./auth.js";
import type { SpecIR } from "./ir.js";
import { validateSpec } from "./spec.js";

const read = (models: string, rest = "") =>
  validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1\napp: { name: Tools }\nmodels:\n${models}${rest}`,
  });
const errors = (models: string, rest = "") =>
  read(models, rest)
    .diagnostics.filter((d) => d.severity === "error")
    .map((d) => d.message);
const item = (field: string, flags = "") =>
  `  Item: { ${flags}fields: { name: string!, ${field}: string } }\n`;

test.each([
  ["trash", "deletedAt", "itemDeletedAt"],
  ["trash", "deletedBy", "itemDeletedBy"],
  ["trash", "deletedWith", "itemDeletedWith"],
  ["window", "windowFrom", "itemWindowFrom"],
  ["window", "windowUntil", "itemWindowUntil"],
])(
  "a model with %s has %s itself: the field is refused with a name to use",
  (flag, field, better) => {
    const found = errors(item(field, `${flag}: true, `));
    expect(found).toHaveLength(1);
    expect(found[0]).toContain(`Field name "${field}" is the app's own`);
    expect(found[0]).toContain(`name the field "${better}"`);
    // Without the flag the app has no such column, and the field is one like any other.
    expect(errors(item(field))).toEqual([]);
  },
);

test.each([
  "constructor",
  "hasOwnProperty",
  "isPrototypeOf",
  "propertyIsEnumerable",
  "toLocaleString",
  "toString",
  "valueOf",
])("%s is refused as a field's name on any model", (field) => {
  const better = `item${field.charAt(0).toUpperCase()}${field.slice(1)}`;
  expect(errors(item(field))).toEqual([
    `Field name "${field}" is a word the code reserves: name the field "${better}".`,
  ]);
});

test("a field named as the held payment's column is refused only where a payment creates the record", () => {
  const model = item("payHeldAt").replace("name: string!", "name: string!, total: money!");
  const pay = (when: string) =>
    `payments:\n  fee: { on: Item, amount: total, ${when}description: "Item {name}" }\n`;
  expect(errors(model)).toEqual([]);
  expect(errors(model, pay("when: created, "))).toContainEqual(
    expect.stringContaining('name the field "itemPayHeldAt"'),
  );
});

test("the name offered is never one the model has", () => {
  const model =
    "  Item: { trash: true, fields: { name: string!, deletedAt: date, itemDeletedAt: date } }\n";
  expect(errors(model)[0]).toContain("choose another name");
});

test("a refused field is kept, so a page that shows it reports nothing more", () => {
  const found = errors(
    item("deletedAt", "trash: true, "),
    "pages:\n  items: { crud: Item, sortable: [deletedAt] }\n",
  );
  expect(found).toHaveLength(1);
});

const signedIn = (models: string, signIn = "{ providers: [google] }", rest = "") => {
  const { ir, diagnostics } = read(models);
  expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const text = `smithableAuth: 0.1\nsignIn: ${signIn}\n${signIn === "none" ? "" : "defaultAccess: private\n"}${rest}`;
  return validateAuth({ path: "smithable.auth.yml", text }, ir as SpecIR)
    .diagnostics.filter((d) => d.severity === "error")
    .map((d) => d.message);
};
const model = (name: string) => `  ${name}: { fields: { name: string! } }\n`;
const refused = (name: string, better: string) =>
  `Model name "${name}" is one the app uses itself: name the model "${better}".`;

test.each([
  ["App", "Application"],
  ["Custom", "CustomItem"],
  ["DevDoor", "Door"],
  ["Hooks", "Hook"],
  ["Other", "OtherItem"],
  ["Page", "WebPage"],
  ["Pages", "WebPage"],
  ["Read", "Reading"],
])("a model named %s is refused with a name to use", (name, better) => {
  expect(errors(model(name))).toEqual([refused(name, better)]);
  expect(errors(model(better))).toEqual([]);
  expect(errors(model(name) + model(better))[0]).toContain("choose another name");
});

test.each([
  ["Activity", "ActivityEntry"],
  ["MyTime", "TimeEntry"],
  ["Roles", "PersonRole"],
])("a model named %s is refused in an app with sign-in, and only there", (name, better) => {
  expect(signedIn(model(name))).toEqual([refused(name, better)]);
  expect(signedIn(model(better))).toEqual([]);
  expect(signedIn(model(name), "none")).toEqual([]);
});

test("a model named Ask is refused where the app has the assistant", () => {
  const assistant = "assistant: { for: signed-in, may: read }\n";
  expect(signedIn(model("Ask"), undefined, assistant)).toEqual([refused("Ask", "Question")]);
  expect(signedIn(model("Question"), undefined, assistant)).toEqual([]);
  expect(signedIn(model("Ask"))).toEqual([]);
});

test("ownerId is refused where sign-in gives the record its owner, and only there", () => {
  expect(signedIn(item("ownerId"))).toEqual([
    'Item: Field name "ownerId" is the app\'s own, for who owns the record: name the field "itemOwnerId".',
  ]);
  expect(signedIn(item("ownerId"), "none")).toEqual([]);
  const owned =
    "  Item: { ownedBy: seller, fields: { name: string!, seller: User!, ownerId: string } }\n";
  expect(signedIn(owned)).toEqual([]);
});

const door = (name: string, listed: boolean, flags = "") =>
  errors(
    `  Door: { ${flags}fields: { name: string!, state: open | shut } }\n`,
    `actions:\n  ${name}: { on: Door, set: { state: shut } }\npages:\n  doors: { crud: Door${listed ? `, actions: [${name}]` : ""} }\n`,
  );
const usedBy = (name: string) =>
  `Action name "${name}" is one the app uses itself: name the action "${name}Door".`;

test.each([
  ..."row viewer db eq download count back user".split(" "),
  ..."getDoor updateDoor deleteDoor deleteDoors listDoors importDoors".split(" "),
  ..."doorAccess doorDeleteRule".split(" "),
])("an action named %s is refused where a page lists it, and only there", (name) => {
  expect(door(name, true)).toEqual([usedBy(name)]);
  expect(door(`${name}Door`, true)).toEqual([]);
  expect(door(name, false)).toEqual([]);
});

test.each("page writer z doorUi doorSchema doorData".split(" "))(
  "an action named %s is refused wherever it is",
  (name) => {
    expect(door(name, true)).toEqual([usedBy(name)]);
    expect(door(name, false)).toEqual([usedBy(name)]);
  },
);

test("restoring many is the app's own only for a model with a trash", () => {
  expect(door("restoreDoors", true)).toEqual([]);
  expect(door("restoreDoors", true, "trash: true, ")).toEqual([usedBy("restoreDoors")]);
});

test("what an app does is an ordinary name", () => {
  for (const name of "approve archive close edit open pay restore send submit".split(" "))
    expect(door(name, true)).toEqual([]);
});

const AUTH = "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: private\n";
const app = (models: string, rest = "") =>
  `smithable: 0.1\napp: { name: Tools }\nmodels:\n${models}pages:\n  items: { crud: Item }\n${rest}`;

test.each([
  ["ownerId", "itemOwnerId", ""],
  ["deletedAt", "itemDeletedAt", "trash: true, "],
  ["windowFrom", "itemWindowFrom", "window: true, "],
])(
  "a field %s is renamed in the file as advised, and the app keeps its column",
  (from, to, flags) => {
    const spec = app(item(from, flags));
    const result = applyOperation({ spec, auth: AUTH }, "editSpec", {
      text: spec.replace(`${from}: string`, `${to}: string`),
    });
    // Taken as the rename it is, so what names the field follows; its column is not the field's.
    expect(result).toMatchObject({
      ok: true,
      destructive: false,
      effects: [{ kind: "rename-field", from, to, storage: "none" }],
    });
    expect(result.ok && result.description).toContain(`${to} starts empty`);
  },
);

test("a reference of such a name keeps its values: its column is its own", () => {
  const spec = app(`${item("note")}  Order: { trash: true, fields: { deletedWith: Item } }\n`);
  const args = { model: "Order", from: "deletedWith", to: "item" };
  expect(applyOperation({ spec, auth: AUTH }, "renameField", args)).toMatchObject({
    ok: false,
    message: expect.stringContaining("smithable.yml has errors"),
  });
  const text = spec.replace("deletedWith:", "item:");
  expect(applyOperation({ spec, auth: AUTH }, "editSpec", { text })).toMatchObject({
    ok: true,
    effects: [{ kind: "rename-field", storage: "reference" }],
  });
});

test("a field of such a name keeps its values in an app that has no such column", () => {
  const spec = app(item("ownerId"));
  const args = { model: "Item", from: "ownerId", to: "code" };
  const auth = "smithableAuth: 0.1\nsignIn: none\n";
  expect(applyOperation({ spec, auth }, "renameField", args)).toMatchObject({
    ok: true,
    effects: [{ kind: "rename-field", storage: "value" }],
  });
});

test("a model of a refused name is renamed in the file, and keeps its records", () => {
  const spec = app(item("note") + model("Hooks"));
  const text = spec.replace("Hooks:", "Hook:");
  expect(applyOperation({ spec, auth: AUTH }, "editSpec", { text })).toMatchObject({
    ok: true,
    destructive: false,
    effects: [{ kind: "rename-model", from: "Hooks", to: "Hook" }],
  });
});
