import { generateApp } from "@smithable/adapter-tanstack";
import { actionAccess, modelAccess, pageAccess, validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { draftOffers, publicExports, publicHeaderButton } from "./new-access.js";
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

test("a first build opens a list for a role with no page without widening any record access", () => {
  const rules = `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
roles:
  admin: all
  staff: { read: [Guide] }
  writer: { write: [Guide] }
  desk: { pages: [requests], read: all }
  key: { read: [Request] }
defaultRole: staff
api: { models: [Request] }
`;
  const ir = validateSpec({ path: "smithable.yml", text: spec }).ir;
  if (!ir) throw Error("missing spec");
  const read = (text: string) => validateAuth({ path: "smithable.auth.yml", text }, ir);
  const before = read(rules);
  const result = draft(rules);
  expect(result.refused).toBeUndefined();
  const after = read(result.files["smithable.auth.yml"] ?? "");
  if (!before.auth || !after.auth) throw Error("missing access rules");
  const opened = after.auth;
  const pages = (role: string) =>
    ir.pages.filter((p) => pageAccess(p, opened).roles.includes(role)).map((p) => p.id);
  expect(pages("staff")).toEqual(["guides"]);
  expect(pages("writer")).toEqual([]);
  expect(pages("desk")).toEqual(["requests"]);
  expect(pages("key")).toEqual([]);
  for (const model of ir.models)
    expect(modelAccess(model, opened)).toEqual(modelAccess(model, before.auth));
  expect(opened.public).toEqual(before.auth.public);
  const warnings = (result: typeof before) =>
    result.diagnostics.filter((d) => d.code === "role-opens-nothing");
  expect(warnings(before)).toHaveLength(2);
  expect(warnings(after).map((d) => d.message)).toEqual([expect.stringContaining("writer")]);
  const generated = generateApp(ir, { auth: opened, smithableVersion: "0.0.0" });
  expect(generated.find((f) => f.path === "src/generated/pages.ts")?.content).toContain(
    'guides: { public: false, roles: ["admin", "staff"]',
  );
  // A role no list can be given to is asked about, and a second pass opens nothing more.
  expect(result.assumptions.map((a) => `${a.question} ${a.chosen}`)).toContain(
    "Which pages can writer open? None yet, so writer sees nothing after signing in. Choose them in Who can, under No code.",
  );
  expect(draftOffers(result.files).files).toEqual(result.files);
});

test("under shared access only a list for a role's own grant is added, never team management", () => {
  const rules = `smithableAuth: 0.1
signIn: { providers: [email], selfSignUp: false }
defaultAccess: shared
roles:
  admin: all
  editor: { write: [Request] }
  observer: {}
  moderator: { read: [Guide], review: [Guide] }
defaultRole: editor
`;
  const reviewed = spec.replace(
    "title: string!",
    "title: string!\n      photo: picture\n    review: [photo]",
  );
  const result = draft(
    rules,
    `${reviewed}  people: { users: manage }
  moderation: { review: all }
`,
  );
  expect(result.refused).toBeUndefined();
  const after = validateAuth({
    path: "smithable.auth.yml",
    text: result.files["smithable.auth.yml"] ?? "",
  }).auth;
  expect(after?.roles.find((r) => r.name === "editor")?.grants).toEqual({
    write: ["Request"],
    pages: ["requests"],
  });
  expect(after?.roles.find((r) => r.name === "observer")?.grants).toEqual({});
  expect(after?.roles.find((r) => r.name === "moderator")?.grants).toEqual({
    read: ["Guide"],
    review: ["Guide"],
  });
  expect(result.assumptions[0]?.chosen).toContain("editor can open requests");
});

test("the header leads only to a public alternative for the same records or a way to enquire", () => {
  const files = {
    "smithable.yml": `smithable: 0.1
app: { name: Repairs }
models:
  Enquiry: { fields: { message: text! } }
  Service: { fields: { name: string! } }
pages:
  home:
    route: /
    landing: { hero: {}, contact: {}, footer: {} }
  requests: { crud: Enquiry }
  services: { crud: Service }
  quote:
    landing: { hero: {}, contact: { form: Enquiry }, footer: {} }
siteNavigation:
  main: [home]
  button: requests
`,
    "smithable.auth.yml": `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
roles:
  admin: all
  member: { pages: [requests] }
defaultRole: member
public: { pages: [home, services, quote], read: [Service], create: [Enquiry] }
`,
    "smithable.content.yml": `smithableContent: 0.1
menus: { button: { label: Track a repair } }
business: { phone: "555 0100" }
`,
  };
  const check = (input: Record<string, string>, button: string | undefined) => {
    const { files: after, dropped, refused } = publicHeaderButton(input);
    expect(refused).toBeUndefined();
    expect(after["smithable.auth.yml"]).toBe(input["smithable.auth.yml"]);
    const { ir } = validateSpec({ path: "smithable.yml", text: after["smithable.yml"] ?? "" });
    expect(ir?.siteButton).toBe(button);
    expect(ir?.siteNavigation).toEqual([{ name: "main", pages: ["home"] }]);
    expect(after["smithable.content.yml"]).not.toContain("Track a repair");
    if (button) expect(dropped).toBeUndefined();
    else expect(dropped).toContain("no public alternative");
    expect(publicHeaderButton(after).files).toBe(after);
    return after;
  };
  expect(check(files, "quote.contact")["smithable.content.yml"]).toContain("Contact us");
  const noForm = {
    ...files,
    "smithable.auth.yml": files["smithable.auth.yml"].replace("services, quote", "services"),
  };
  check(noForm, "home.contact");
  // A list of unrelated records is no substitute. A private page in the site frame stays private.
  const bare = {
    ...noForm,
    "smithable.content.yml": files["smithable.content.yml"].split("business:")[0] ?? "",
    "smithable.ux.yml": "smithableUx: 0.1\npages: { quote: { frame: site } }\n",
  };
  check(bare, undefined);
  const related = {
    ...files,
    "smithable.yml": files["smithable.yml"].replace(
      "  requests: { crud: Enquiry }",
      "  requests: { crud: Service }",
    ),
  };
  check(related, "services");
  const already = {
    ...files,
    "smithable.yml": files["smithable.yml"].replace("button: requests", "button: quote"),
  };
  expect(publicHeaderButton(already).files).toBe(already);
});
