import { actionAccess, validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { draftOffers } from "./new-access.js";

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
