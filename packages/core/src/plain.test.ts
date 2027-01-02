import { expect, test } from "vitest";
import {
  applyOperation,
  applyOperations,
  type OperationArgs,
  OperationError,
  type OperationResult,
  type ProjectFiles,
  plainReason,
  validateAuth,
  validateSpec,
} from "./index.js";

const spec = `smithable: 0.1
app: { name: Shop }
models:
  Customer: { fields: { name: string!, email: email } }
  Order:
    fields: { number: string!, customer: Customer!, status: new | paid }
pages:
  home: { landing: { hero: {}, features: {} } }
  orders: { crud: Order, filters: [status] }
`;
const auth = `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
admins: [ann@example.com]
roles: { admin: all, staff: {} }
defaultRole: staff
`;
const files: ProjectFiles = {
  spec,
  auth,
  ux: "smithableUx: 0.1\n",
  content: "smithableContent: 0.1\n",
};

type Refused = Extract<OperationResult, { ok: false }>;
function refused(op: string, args: OperationArgs, given = files): Refused {
  const result = applyOperation(given, op, args);
  if (result.ok) throw new Error(`${op} was not refused`);
  return result;
}

test("an operation's refusal carries its hint and plain words, beside its message", () => {
  const bare = new OperationError("No.");
  expect([bare.message, bare.hint, bare.plain]).toEqual(["No.", undefined, undefined]);
  expect(refused("removePage", { page: "order" })).toEqual({
    ok: false,
    message: 'There is no page named "order".',
    hint: 'Did you mean "orders"?',
    plain: "There is no page called “Order”. Did you mean “Orders”?",
    diagnostics: [],
  });
  // A refusal nobody wrote plain words for says none.
  const unsaid = refused("setMeaning", { concept: "" });
  expect(Object.keys(unsaid).sort()).toEqual(expect.arrayContaining(["message", "ok"]));
});

test("in a list of operations the plain words name no step", () => {
  const result = applyOperations(files, [
    { op: "setSearch", args: { page: "orders", fields: ["number"] } },
    { op: "removePage", args: { page: "order" } },
  ]);
  if (result.ok) throw new Error("not refused");
  expect(result.message).toBe('Step 2 of 2 (removePage): There is no page named "order".');
  expect(plainReason(result)).toBe("There is no page called “Order”. Did you mean “Orders”?");
});

test("a missing auth file says what to do, with a file that is one", () => {
  const { auth: _none, ...without } = files;
  const said = refused("setPublic", { pages: ["home"] }, without);
  expect(said.message).toBe("This project has no smithable.auth.yml.");
  expect(said.hint).toContain("Put it back from the project's history");
  expect(said.plain).not.toMatch(/\.yml|smithable/i);
  // The least the hint says it holds is a file without errors.
  const least = [...(said.hint ?? "").matchAll(/"([^"]+: [^"]+)"/g)].map((m) => m[1]).join("\n");
  const ir = validateSpec({ path: "smithable.yml", text: spec }).ir;
  const { diagnostics } = validateAuth({ path: "smithable.auth.yml", text: least }, ir);
  expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
});

test("a taken name asks for another", () => {
  expect(refused("addPage", { page: "orders", model: "Order" })).toMatchObject({
    message: 'Page "orders" already exists.',
    hint: "Choose another name.",
    plain: "There is already a page called “Orders”. Choose another name.",
  });
  expect(refused("addField", { model: "Order", field: "status", type: "string" }).plain).toBe(
    "“Order” already has a field called “Status”. Choose another name.",
  );
});

test("a missing kind of record offers the near name", () => {
  expect(refused("setTrash", { model: "Ordr", trash: true })).toMatchObject({
    message: 'There is no model named "Ordr".',
    hint: 'Did you mean "Order"?',
    plain: "There is no kind of record called “Ordr”. Did you mean “Order”?",
  });
  // Far from every name: no guess, and a way on all the same.
  expect(refused("setTrash", { model: "Invoice", trash: true })).toMatchObject({
    plain:
      "There is no kind of record called “Invoice”. It may have been renamed or removed: choose one that is there.",
  });
});

test("an error of the file it would make has plain words too, each said once", () => {
  const result = refused("setSearch", { page: "orders", fields: ["titel", "titel"] });
  expect(result.plain).toBeUndefined();
  expect(plainReason(result)).toBe(
    "“Order” has no field called “Titel”. It may have been renamed or removed: choose one that is there.",
  );
});

test("a contact form that must link to another record says what to do instead", () => {
  const linked = {
    ...files,
    spec: spec.replace("features: {}", "features: {}, contact: { form: Customer }"),
  };
  const job = { model: "Customer", field: "job" };
  // One that may stay empty is left out of the form.
  expect(applyOperation(linked, "addField", { ...job, type: "Order" }).ok).toBe(true);
  expect(plainReason(refused("addField", { ...job, type: "Order!" }, linked))).toBe(
    "The contact form cannot use “Customer”: its field “Job” must link to another record, which a visitor would have to choose. Make it optional, or give the form its own kind of record, such as “Message” with a name, an email and a message.",
  );
});

test("a text a section does not have names the section and where to change it", () => {
  const said = (path: string[]) => plainReason(refused("setText", { path, text: "Hi" }));
  const way = "Quote the words you want changed, or change them under Content.";
  expect(said(["pages", "home", "hero", "paragraph"])).toBe(
    `The “Hero” section has no “paragraph” text. ${way}`,
  );
  expect(said(["models", "Order", "titel"])).toBe(`“Order” has no “titel” text. ${way}`);
});

test("a section asked to show two things is one of each", () => {
  const result = refused("addSection", {
    page: "home",
    section: "news",
    records: "Order",
    text: true,
  });
  expect(result.plain).toBe(
    "A new section shows one thing only, such as records or a text. Ask for each as a section of its own.",
  );
});

test("what was wrong before the change is no reason of the change", () => {
  const broken = { ...files, spec: spec.replace("crud: Order", "crud: Ordr") };
  expect(plainReason(refused("setTrash", { model: "Order", trash: true }, broken))).toBeUndefined();
});
