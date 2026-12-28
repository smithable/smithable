import { actionAccess, validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { draftOffers, publicExports } from "./new-access.js";
import { STARTERS } from "./starters.gen.js";

const spec = `smithable: 0.1
app: { name: Repairs }
models:
  Request:
    fields:
      subject: string!
      requester: { type: User!, default: ME() }
      technician: User
    ownedBy: requester
  Guide:
    fields:
      title: string!
actions:
  accept:
    on: Request
    set: { technician: ME() }
pages:
  requests: { crud: Request, actions: [accept] }
  guides: { crud: Guide }
`;
const auth = `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
roles:
  admin: all
  team: { pages: all, read: all, write: all, actions: all }
  resident:
    pages: [requests, guides]
    create: [Request]
defaultRole: resident
public: { pages: [guides], read: [Guide] }
`;
const draft = (rules = auth, text = spec) =>
  draftOffers({ "smithable.yml": text, "smithable.auth.yml": rules });

test("a submitter cannot take the team's action even on their own request", () => {
  const result = draft();
  expect(result.refused).toBeUndefined();
  expect(result.assumptions).toHaveLength(2);
  const ir = validateSpec({ path: "smithable.yml", text: result.files["smithable.yml"] ?? "" }).ir;
  if (!ir?.actions[0]) throw Error("missing action");
  const rules = validateAuth(
    { path: "smithable.auth.yml", text: result.files["smithable.auth.yml"] ?? "" },
    ir,
  ).auth;
  if (!rules) throw Error("missing roles");
  const access = actionAccess(ir.actions[0], rules, ir.models);
  expect(access.roles).toContain("team");
  expect(access.roles).not.toContain("resident");
  expect(access.among).toEqual(["admin", "team"]);
  expect(ir.pages.map((p) => p.export)).toEqual([undefined, false]);
  expect(draftOffers(result.files)).toEqual({ files: result.files, assumptions: [] });
});

test("keep deliberate grants and leave unrelated workflows alone", () => {
  for (const grant of ["write: [Request]", "actions: [accept]", "actions: none"]) {
    const rules = auth.replace("defaultRole:", `    ${grant}\ndefaultRole:`);
    expect(draft(rules).files["smithable.auth.yml"]).toEqual(rules);
  }
  const other = draft(auth, spec.replace("technician: ME()", "subject: received"));
  expect(other.files["smithable.auth.yml"]).toBe(auth);
  expect(other.files["smithable.yml"]).toContain("export: false");
});

test("the creator also owns a request without an explicit owner field", () => {
  const implicit = draft(auth, spec.replace("    ownedBy: requester\n", ""));
  expect(implicit.files["smithable.auth.yml"]).toContain("actions: none");
});

test("an unchanged starter says which public lists visitors can save, by the names they see", () => {
  const said = (name: string) =>
    publicExports(STARTERS[name] as unknown as Record<string, string>)?.said;
  expect(said("records")).toContain('the list "Cards"');
  // Their public lists are cards, which offer no Export CSV (T3605).
  for (const name of ["builder", "business", "kiosk", "marketplace", "painter"])
    expect(said(name), name).toBeUndefined();
  expect(said("invoicing")).toBeUndefined();
  expect(said("barbers")).toBeUndefined();
});

test("only a public list that visitors may read and that offers Export CSV is named", () => {
  const files = (page: string, open: string) => ({
    "smithable.yml": spec.replace("guides: { crud: Guide }", page),
    "smithable.auth.yml": auth.replace("{ pages: [guides], read: [Guide] }", open),
  });
  const list = "guides: { crud: Guide }";
  const both = publicExports(files(list, "{ pages: [requests, guides], read: [Request, Guide] }"));
  expect(both?.said).toMatch(/these lists .*: Requests, Guides\.$/);
  expect(both?.undo).toMatch(
    /smithable op setExport requests off; smithable op setExport guides off$/,
  );
  expect(publicExports(files(list, "{ pages: [guides], read: [Guide] }"))?.said).toMatch(
    /the list "Guides"/,
  );
  // Shown as cards, it offers none, and a draft has nothing to turn off.
  const cards = {
    ...files(list, "{ pages: [guides], read: [Guide] }"),
    "smithable.ux.yml": "smithableUx: 0.1\npages:\n  guides:\n    table: { view: cards }\n",
  };
  expect(publicExports(cards)).toBeUndefined();
  expect(draftOffers(cards).files["smithable.yml"]).not.toContain("export: false");
  // Off already, a page whose records visitors may not read, or nothing public.
  expect(
    publicExports(
      files("guides: { crud: Guide, export: false }", "{ pages: [guides], read: [Guide] }"),
    ),
  ).toBeUndefined();
  expect(publicExports(files(list, "{ pages: [guides], read: [] }"))).toBeUndefined();
  expect(publicExports(files(list, "{ pages: [], read: [] }"))).toBeUndefined();
});
