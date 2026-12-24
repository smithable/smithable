import { expect, test } from "vitest";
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
