// A required field given no value is refused where a record is made and changed (T5421), whatever
// asks for it: the generated checks themselves are run, as own code and a merge reach them.
import { stripTypeScriptTypes } from "node:module";
import { generateApp } from "@smithable/adapter-tanstack";
import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";

// The kit's own file, as the generated apps get it (a path the build does not follow).
const path: string = "../../adapter-tanstack/templates/src/kit/refusal.ts";
const { BadInput, valueGiven } = await import(path);

/** Stands for whatever a module imports: called, read or made, it is itself again. */
const anything: unknown = new Proxy(() => undefined, {
  get: (_, key) => (key === Symbol.toPrimitive ? () => "" : anything),
  apply: () => anything,
  construct: () => anything as object,
});

/** What a module exports, with what it imports stood for by `anything` but for what is given. */
function load(code: string, exported: string[], given: Record<string, unknown> = {}) {
  const imported = [...code.matchAll(/^import (?!type)\{([^}]*)\} from/gm)].flatMap((m) =>
    (m[1] ?? "")
      .split(",")
      .map((name) => name.trim())
      .filter((name) => name && !name.startsWith("type ")),
  );
  const body = stripTypeScriptTypes(code)
    .replace(/^import [^;]*;$/gm, "")
    .replace(/^export /gm, "");
  const scope = {
    ...Object.fromEntries(imported.map((name) => [name, anything])),
    schema: anything,
    ...given,
  };
  return new Function(...Object.keys(scope), `${body}; return { ${exported.join(", ")} };`)(
    ...Object.values(scope),
  );
}

const spec = validateSpec({
  path: "smithable.yml",
  text: `smithable: 0.1
app: { name: Stock }
models:
  Shelf:
    fields: { name: string! }
  Item:
    fields:
      name: string!
      size: int!
      shelf: Shelf!
      state: { type: new | used, required: true }
      kind: string! = plain
      number: { type: int, required: true, sequence: true }
      note: string
actions:
  joinItems: { merge: Item, into: new }
pages:
  items: { crud: Item, actions: [joinItems] }
  shelves: { crud: Shelf }
`,
});
const ir = spec.ir as SpecIR;
const auth = validateAuth(
  {
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\n",
  },
  ir,
).auth as AuthIR;
const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
const file = (path: string) => files.find((f) => f.path === path)?.content ?? "";
const { itemData } = load(file("src/generated/item.server.ts"), ["itemData"], {
  valueGiven,
  BadInput,
});
const viewer = { id: "a", role: "admin" };
const whole = { name: "Lamp", size: 0, shelfId: 1, state: "new" };
const create = (values: object) => () => itemData.checkCreate(anything, viewer, values);
const change = (values: object, before: object) => () =>
  itemData.checkUpdate(anything, viewer, 1, values, before);

test("the spec is right", () => {
  expect(spec.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
});

test("a new record without a required value is refused with the field's name", () => {
  expect(create({ ...whole, name: null })).toThrow("Name is required.");
  expect(create({ name: "Lamp", shelfId: 1, state: "new" })).toThrow("Size is required.");
  expect(create({ ...whole, shelfId: undefined })).toThrow("Shelf is required.");
});

test("an empty text and a 0 are values, and what has a default or the app fills in may be left out", () => {
  expect(create(whole)()).toEqual(whole);
  expect(create({ ...whole, name: "" })()).toEqual({ ...whole, name: "" });
  // A required choice starts at its first value, so it has a default as well.
  const { state: _, ...unsaid } = whole;
  expect(create(unsaid)()).toEqual(unsaid);
});

test("a change may not take a required value away, and leaves alone a record that is without", () => {
  const before = { id: 1, ...whole };
  expect(change({ name: null }, before)).toThrow("Name is required.");
  expect(change({ name: "" }, before)()).toEqual({ name: "" });
  expect(change({ note: null }, before)()).toEqual({ note: null });
  // A published app's record from before the field was required.
  const without = { ...before, size: null };
  expect(change({ note: "a" }, without)()).toEqual({ note: "a" });
  expect(change({ note: "a", size: null }, without)()).toEqual({ note: "a", size: null });
});

test("own code and a merge into a new record go through the check", () => {
  expect(file("src/generated/use/item.server.ts")).toContain(
    "return itemData.create(accepted(caller)",
  );
  expect(file("src/generated/item.server.ts")).toContain(
    "values = itemData.checkCreate(tx, viewer,",
  );
  expect(files.find((f) => f.path.endsWith("actions/join-items.server.ts"))?.content).toContain(
    "const values = itemData.checkCreate(tx, viewer,",
  );
});
