import { expect, test } from "vitest";
import type { AuthIR, SpecIR } from "../index.js";
import { applyOperation, uniqueScope, validateAuth, validateSpec } from "../index.js";

const spec = (models: string) => `smithable: 0.1
app: { name: Shop }
models:
${models}
pages:
  invoices: { crud: Invoice }
`;
const invoices = `  Customer:
    fields:
      name: string!
  Invoice:
    fields:
      customer: Customer!
      number: int!
      reference: { type: string, unique: owner }
      code: { type: string, unique: app }
      slug: string unique
    unique: [[customer, number]]
`;
const authOf = (text: string) => validateAuth({ path: "smithable.auth.yml", text }).auth as AuthIR;
const privateApp = authOf(
  "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: private\n",
);
const sharedApp = authOf(
  "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\n",
);
const codes = (text: string) =>
  validateSpec({ path: "smithable.yml", text }).diagnostics.map((d) => `${d.severity}:${d.code}`);

test("a field's unique says where: true as the access reads it, owner or app outright", () => {
  const checked = validateSpec({ path: "smithable.yml", text: spec(invoices) });
  expect(checked.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const invoice = (checked.ir as SpecIR).models.find((m) => m.name === "Invoice");
  const field = (name: string) => invoice?.fields.find((f) => f.name === name);
  expect(field("reference")?.unique).toBe("owner");
  expect(field("code")?.unique).toBe("app");
  expect(field("slug")?.unique).toBe(true);
  expect(field("number")?.unique).toBe(false);
  const model = invoice as SpecIR["models"][number];
  expect(uniqueScope(true, model, privateApp)).toBe("owner");
  expect(uniqueScope(true, model, sharedApp)).toBe("app");
  expect(uniqueScope("owner", model, sharedApp)).toBe("owner");
  expect(uniqueScope("app", model, privateApp)).toBe("app");
  expect(uniqueScope(false, model, privateApp)).toBeUndefined();
  expect(invoice?.unique).toEqual([{ fields: ["customer", "number"], scope: true }]);
});

test("unique together takes two or more stored fields, with a scope in the long form", () => {
  const long = spec(
    "  Invoice:\n    fields:\n      customer: string!\n      number: int!\n    unique: [{ fields: [customer, number], scope: app }]\n",
  );
  const checked = validateSpec({ path: "smithable.yml", text: long });
  expect(checked.ir?.models[0]?.unique).toEqual([{ fields: ["customer", "number"], scope: "app" }]);
  expect(
    codes(spec("  Invoice:\n    fields:\n      number: int!\n    unique: [[number]]\n")),
  ).toContain("error:invalid-value");
  expect(
    codes(spec("  Invoice:\n    fields:\n      number: int!\n    unique: [[number, nope]]\n")),
  ).toContain("error:unknown-field");
  expect(
    codes(
      spec(
        "  Invoice:\n    fields:\n      number: int! unique\n      year: int!\n    unique: [[number, year]]\n",
      ),
    ),
  ).toContain("error:invalid-value");
  expect(
    codes(
      spec(
        "  Invoice:\n    fields:\n      number: int!\n      total: { type: money, formula: number * 2 }\n    unique: [[number, total]]\n",
      ),
    ),
  ).toContain("error:invalid-value");
  expect(
    codes(spec("  Invoice:\n    fields:\n      number: { type: int!, unique: sometimes }\n")),
  ).toContain("error:expected-boolean");
});

test("unique per owner needs sign-in", () => {
  const ir = validateSpec({ path: "smithable.yml", text: spec(invoices) }).ir as SpecIR;
  const none = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [invoices], read: [Invoice, Customer] }\n",
    },
    ir,
  );
  expect(none.diagnostics.map((d) => d.code)).toContain("unique-owner-no-sign-in");
  // Without sign-in there is no owner to be unique per: the scope reads as the app's.
  const model = ir.models.find((m) => m.name === "Invoice") as SpecIR["models"][number];
  const visitors = authOf(
    "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [invoices], read: [Invoice] }\n",
  );
  expect(uniqueScope("owner", model, visitors)).toBe("app");
});

test("a short unique that is per owner while a role besides admin reads them all is said", () => {
  const loans = (code: string, more = "") =>
    spec(
      `  Loan:\n    fields:\n      code: ${code}\n      year: int!\n      shelf: string!\n${more}`,
    ).replace("crud: Invoice", "crud: Loan");
  const advice = (text: string, roles: string, access = "private", rest = "") => {
    const checked = validateSpec({ path: "smithable.yml", text });
    expect(checked.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const auth = validateAuth(
      {
        path: "smithable.auth.yml",
        text: `smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: ${access}\nroles:\n  admin: all\n${roles}defaultRole: member\n${rest}`,
      },
      checked.ir,
    );
    expect(auth.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    return auth.diagnostics.filter((d) => d.code === "unique-per-owner");
  };
  const member = "  member: { pages: all, create: [Loan] }\n";
  const staff = "  staff: { pages: all, read: [Loan], create: [Loan] }\n";
  const short = loans("string! unique");

  const [note, ...others] = advice(short, staff + member);
  expect(others).toEqual([]);
  expect(note?.severity).toBe("note");
  expect(note?.message).toBe(
    "Loan.code is unique among one owner's records, not in the whole app, though staff may read everyone's: two people can each have a Loan with the same code.",
  );
  expect(note?.hint).toContain("setFieldRules Loan code --unique app");
  // Which was meant is the builder's to say, so nothing is offered to apply.
  expect(note?.fix).toBeUndefined();
  // Fields unique together too.
  const pair = advice(loans("string!", "    unique: [[year, shelf]]\n"), staff + member);
  expect(pair.map((d) => d.message)).toEqual([
    "Loan's year and shelf together are unique among one owner's records, not in the whole app, though staff may read everyone's: two people can each have a Loan with the same year and shelf.",
  ]);
  expect(pair[0]?.hint).toContain("setUnique Loan year shelf --scope app");

  // Only admin reads them all; or it is the whole app's: every role reads them, shared, public.
  expect(advice(short, member)).toEqual([]);
  expect(advice(short, "  member: { pages: all, read: [Loan], create: [Loan] }\n")).toEqual([]);
  expect(advice(short, member, "shared")).toEqual([]);
  expect(advice(short, staff + member, "private", "public: { read: [Loan] }\n")).toEqual([]);
  // Said outright, there is nothing to say.
  for (const where of ["owner", "app"])
    expect(advice(loans(`{ type: string!, unique: ${where} }`), staff + member)).toEqual([]);
  // One booking per person and session is what a capacity's unique reference is for.
  const booking = (capacity: string) =>
    spec(
      `  Session:\n    fields:\n      name: string!\n  Loan:\n    fields:\n      session: Session! unique\n${capacity}`,
    ).replace("crud: Invoice", "crud: Loan");
  expect(advice(booking(""), staff + member)).toHaveLength(1);
  expect(advice(booking("    capacity: { per: session, max: 5 }\n"), staff + member)).toEqual([]);
});

test("a number counting up per owner while a role besides admin reads them all is warned about", () => {
  const checked = (number: string, roles: string, access = "private", rest = "") => {
    const { ir, diagnostics } = validateSpec({
      path: "smithable.yml",
      text: `${spec(`  Invoice:\n    fields:\n      number: ${number}\n      customer: string!\n  Job:\n    fields:\n      what: string!\n`)}  jobs: { crud: Job }\nactions:\n  again: { on: Invoice, copy: {} }\n`,
    });
    // A copy takes the next number, wherever it is unique, so it gives none.
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const auth = validateAuth(
      {
        path: "smithable.auth.yml",
        text: `smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: ${access}\nroles:\n  admin: all\n${roles}defaultRole: mechanic\n${rest}`,
      },
      ir,
    );
    expect(auth.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    return auth.diagnostics.filter((d) => d.code.endsWith("-per-owner"));
  };
  const desk = "  desk: { pages: all, read: all, create: all, write: all, actions: all }\n";
  const mechanic = "  mechanic: { pages: [jobs], read: [Job] }\n";
  const counted = "{ type: int!, sequence: true }";

  const [warning, ...others] = checked(counted, desk + mechanic);
  expect(others).toEqual([]);
  expect(warning).toMatchObject({
    severity: "warning",
    code: "sequence-per-owner",
    message:
      "Invoice.number counts up for each owner by itself, not once for the whole app, though desk may read everyone's: two people can each have an Invoice with number 1.",
  });
  expect(warning?.hint).toContain("setFieldRules Invoice number --unique app");
  expect(warning?.hint).toContain("setFieldRules Invoice number --unique owner");
  // A plain `unique: true` says no more of where, and is said once.
  expect(
    checked("{ type: int!, sequence: true, unique: true }", desk + mechanic).map((d) => d.code),
  ).toEqual(["sequence-per-owner"]);

  // Said outright, there is nothing to say.
  for (const where of ["owner", "app"])
    expect(checked(`{ type: int!, sequence: true, unique: ${where} }`, desk + mechanic)).toEqual(
      [],
    );
  // Only admin reads them all; or one count in the whole app: every role reads them, shared, public.
  expect(checked(counted, mechanic)).toEqual([]);
  expect(checked(counted, "  mechanic: { pages: all, read: all }\n")).toEqual([]);
  expect(checked(counted, desk + mechanic, "shared")).toEqual([]);
  expect(checked(counted, desk + mechanic, "private", "public: { read: [Invoice] }\n")).toEqual([]);
});

const files = {
  spec: spec(
    "  Customer:\n    fields:\n      name: string!\n  Invoice:\n    fields:\n      customer: Customer!\n      number: int!\n      slug: string unique\n",
  ),
  auth: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\n",
};

test("setFieldRules --unique writes where a field is unique, and back to the shorthand for a plain true", () => {
  const owner = applyOperation(files, "setFieldRules", {
    model: "Invoice",
    field: "slug",
    unique: "owner",
  });
  if (!owner.ok) throw new Error(owner.message);
  expect(owner.files.spec).toContain("      slug:\n        type: string\n        unique: owner\n");
  const plain = applyOperation(owner.files, "setFieldRules", {
    model: "Invoice",
    field: "slug",
    unique: "true",
  });
  if (!plain.ok) throw new Error(plain.message);
  expect(plain.files.spec).toContain("      slug: string unique\n");
  const off = applyOperation(plain.files, "setFieldRules", {
    model: "Invoice",
    field: "slug",
    unique: "false",
  });
  if (!off.ok) throw new Error(off.message);
  expect(off.files.spec).toContain("      slug: string\n");
  const app = applyOperation(files, "setFieldRules", {
    model: "Invoice",
    field: "number",
    unique: "app",
  });
  if (!app.ok) throw new Error(app.message);
  expect(app.files.spec).toContain("      number:\n        type: int!\n        unique: app\n");
});

test("setUnique adds, changes and removes a rule for fields unique together", () => {
  const added = applyOperation(files, "setUnique", {
    model: "Invoice",
    fields: ["customer", "number"],
  });
  if (!added.ok) throw new Error(added.message);
  expect(added.files.spec).toContain("    unique: [[customer, number]]\n");
  const scoped = applyOperation(added.files, "setUnique", {
    model: "Invoice",
    fields: ["number", "customer"],
    scope: "app",
  });
  if (!scoped.ok) throw new Error(scoped.message);
  expect(scoped.files.spec).toContain("    unique: [{ fields: [number, customer], scope: app }]\n");
  expect(
    validateSpec({ path: "smithable.yml", text: scoped.files.spec }).ir?.models[1]?.unique,
  ).toEqual([{ fields: ["number", "customer"], scope: "app" }]);
  const removed = applyOperation(scoped.files, "setUnique", {
    model: "Invoice",
    fields: ["customer", "number"],
    remove: true,
  });
  if (!removed.ok) throw new Error(removed.message);
  expect(removed.files.spec).not.toContain("unique:");
  const alone = applyOperation(files, "setUnique", {
    model: "Invoice",
    fields: ["slug", "number"],
  });
  expect(alone.ok ? "" : alone.message).toContain("unique by itself");
  const one = applyOperation(files, "setUnique", {
    model: "Invoice",
    fields: ["number", "number"],
  });
  expect(one.ok ? "" : one.message).toContain("two or more");
});

test("a rule twice, a number counting up in a rule, or a unique list of records is refused", () => {
  expect(
    codes(
      spec(
        "  Invoice:\n    fields:\n      customer: string!\n      number: int!\n    unique: [[customer, number], [number, customer]]\n",
      ),
    ),
  ).toContain("error:invalid-value");
  expect(
    codes(
      spec(
        "  Invoice:\n    fields:\n      customer: string!\n      number: { type: int!, sequence: true }\n    unique: [[customer, number]]\n",
      ),
    ),
  ).toContain("error:invalid-value");
  expect(
    codes(
      spec(
        '  Invoice:\n    fields:\n      name: string!\n      lines: { type: "Line[]", unique: true }\n  Line:\n    fields:\n      invoice: Invoice!\n',
      ),
    ),
  ).toContain("error:invalid-field");
});

test("setFieldRules refuses to make a field in a rule unique by itself, and a sequence not unique", () => {
  const ruled = applyOperation(files, "setUnique", {
    model: "Invoice",
    fields: ["customer", "number"],
  });
  if (!ruled.ok) throw new Error(ruled.message);
  const alone = applyOperation(ruled.files, "setFieldRules", {
    model: "Invoice",
    field: "number",
    unique: "app",
  });
  expect(alone.ok ? "" : alone.message).toContain("unique together with customer");
  const counting = {
    ...files,
    spec: spec(
      "  Invoice:\n    fields:\n      number: { type: int!, sequence: true }\n      name: string!\n",
    ),
  };
  const off = applyOperation(counting, "setFieldRules", {
    model: "Invoice",
    field: "number",
    unique: "false",
  });
  expect(off.ok ? "" : off.message).toContain("unique by its nature");
  // A plain unique beside another key stays a key, not the shorthand.
  const lockedToo = applyOperation(files, "setFieldRules", {
    model: "Invoice",
    field: "slug",
    once: true,
    unique: "true",
  });
  if (!lockedToo.ok) throw new Error(lockedToo.message);
  expect(lockedToo.files.spec).toContain(
    "      slug:\n        type: string\n        unique: true\n        locked: true\n",
  );
});

test("renaming or removing a field follows into the rules; a rule left with one field goes", () => {
  const ruled = applyOperation(files, "setUnique", {
    model: "Invoice",
    fields: ["customer", "number"],
  });
  if (!ruled.ok) throw new Error(ruled.message);
  const renamed = applyOperation(ruled.files, "renameField", {
    model: "Invoice",
    from: "number",
    to: "serial",
  });
  if (!renamed.ok) throw new Error(renamed.message);
  expect(renamed.files.spec).toContain("    unique: [[customer, serial]]\n");
  const removed = applyOperation(renamed.files, "removeField", {
    model: "Invoice",
    field: "serial",
  });
  if (!removed.ok) throw new Error(removed.message);
  expect(removed.files.spec).not.toContain("unique:");
});

test("changeField keeps a field in a rule a single stored value; a rule that shrinks onto another goes", () => {
  const ruled = applyOperation(files, "setUnique", {
    model: "Invoice",
    fields: ["customer", "number"],
  });
  if (!ruled.ok) throw new Error(ruled.message);
  const unique = applyOperation(ruled.files, "changeField", {
    model: "Invoice",
    field: "number",
    type: "int! unique",
  });
  expect(unique.ok ? "" : unique.message).toContain("cannot become unique by itself");
  const picture = applyOperation(ruled.files, "changeField", {
    model: "Invoice",
    field: "number",
    type: "picture",
  });
  expect(picture.ok ? "" : picture.message).toContain("cannot become a picture");
  const three = {
    ...files,
    spec: spec(
      "  Customer:\n    fields:\n      name: string!\n  Invoice:\n    fields:\n      customer: Customer!\n      number: int!\n      year: int!\n    unique: [[customer, number], [customer, number, year]]\n",
    ),
  };
  const removed = applyOperation(three, "removeField", { model: "Invoice", field: "year" });
  if (!removed.ok) throw new Error(removed.message);
  expect(removed.files.spec).toContain("    unique: [[customer, number]]\n");
});
