// What the generated access test sends is what its role may send (T3752): a correct app passes it.
import { type AuthIR, emptyUx, type SpecIR, validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { accessTestSource } from "./access-test.js";

/** One test of the generated file: what `role` may do with `model`. */
function testOf(models: string, roles: string, model: string, role: string): string {
  const text = `smithable: 0.1\napp: { name: Small }\nmodels:\n${models}`;
  const { ir, diagnostics } = validateSpec({ path: "smithable.yml", text });
  expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const checked = validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\ndefaultRole: ${role}\nroles:\n${roles}`,
    },
    ir as SpecIR,
  );
  expect(checked.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const auth = checked.auth as AuthIR;
  const source = accessTestSource(ir as SpecIR, auth, [], emptyUx());
  expect(source.includes("function without<")).toBe(source.includes(", without("));
  const described = source.split(`describe("${model}", () => {`)[1]?.split("\n});")[0] ?? "";
  const found = described.split(`  test("${role}", async () => {`)[1]?.split("\n  });")[0];
  expect(found).toBeDefined();
  return found as string;
}

const visits = `  Pet: { fields: { name: string! } }
  Visit: { fields: { what: string!, pet: Pet! } }
`;

test("a change of everyone's records leaves out a reference the role may not read", () => {
  const roles =
    "  staff: { read: [Visit], write: [Visit] }\n  vet: { read: all, write: [Visit] }\n";
  const staff = testOf(visits, roles, "Visit", "staff");
  expect(staff).toContain(
    'visits.update(viewer, others.id, without(visitValues(stranger.id), "petId"))',
  );
  expect(staff).toContain("changeOthers: true");
  // Their own record points to a pet of their own, which they may read.
  expect(staff).toContain("visits.update(viewer, own.id, visitValues(viewer.id))");
  // Nor is a role refused for the reference when it may not change them.
  const reader = testOf(visits, "  reader: { read: [Visit] }\n", "Visit", "reader");
  expect(reader).toContain('others.id, without(visitValues(stranger.id), "petId"))');
  expect(reader).toContain("changeOthers: false");
  // A role that may read it sends it.
  expect(testOf(visits, roles, "Visit", "vet")).toContain(
    "visits.update(viewer, others.id, visitValues(stranger.id))",
  );
});

test("a person whom only one record may name is another one for each", () => {
  const { ir } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Desks }
models:
  Desk: { fields: { name: string!, person: { type: User, required: true, unique: app } } }
  Profile: { ownedBy: person, fields: { person: { type: User, required: true, unique: app }, about: text } }
  Note: { fields: { name: string!, person: User! } }
`,
  });
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\n",
    },
    ir as SpecIR,
  ).auth as AuthIR;
  const source = accessTestSource(ir as SpecIR, auth, [], emptyUx());
  const values = (model: string) => source.split(`function ${model}Values(`)[1]?.split("\n}")[0];
  expect(values("desk")).toContain('personId: signedIn("member").id');
  expect(values("note")).toContain("personId: owner ?? stranger.id");
  // One record of an owner at a time.
  expect(source.split('describe("Profile"')[1]).toContain("await isolatedFixture(");
});

test("the same where records are unique by more than one field", () => {
  const unique = visits.replace("Visit: {", "Visit: { unique: [[what, pet]],");
  const roles = "  staff: { read: [Visit], write: [Visit] }\n";
  const staff = testOf(unique, roles, "Visit", "staff");
  expect(staff).toContain(
    'visits.update(viewer, row.id, without(visitValues(stranger.id), "petId"))',
  );
  expect(staff).toContain("visits.update(viewer, row.id, visitValues(viewer.id))");
});

test("a customer's own message is on the customer's side, the team's on ours", () => {
  const models = `  Case: { fields: { subject: string!, messages: "Message[]" } }
  Message: { thread: { side: { field: sender, ours: agent } }, fields: { content: text!, sender: agent | customer, case: Case! } }
`;
  const roles = "  agent: { read: all, write: all }\n  customer: { create: [Case, Message] }\n";
  expect(testOf(models, roles, "Message", "customer")).toContain(
    'const own = insertMessage(viewer.id, {"sender":"customer"});',
  );
  expect(testOf(models, roles, "Message", "agent")).toContain(
    "const own = insertMessage(viewer.id);",
  );
});

test("what the app keeps itself: a locked field is sent as the record has it", () => {
  const models =
    "  Line: { trash: true, fields: { what: { type: string!, locked: true }, note: string } }\n";
  const text = `smithable: 0.1\napp: { name: Small }\nmodels:\n${models}`;
  const ir = validateSpec({ path: "smithable.yml", text }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\n",
    },
    ir,
  ).auth as AuthIR;
  expect(accessTestSource(ir, auth)).toContain(
    "lineData.update(viewer, made.id, { ...{ ...lineValues(viewer.id), what: made.what }, ...{ deletedAt",
  );
});

test("the user table is imported only where a test changes a user's row", () => {
  // The word is also in a role's name and in the made-up addresses, which are no use of it.
  const source = (model: string) => {
    const { ir } = validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1\napp: { name: Small }\nmodels:\n${model}`,
    });
    const { auth, diagnostics } = validateAuth(
      {
        path: "smithable.auth.yml",
        text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\ndefaultRole: user\nroles:\n  user: { read: all, write: all }\n",
      },
      ir as SpecIR,
    );
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    return accessTestSource(ir as SpecIR, auth as AuthIR, [], emptyUx());
  };
  const kept = source("  Pet: { fields: { name: string! } }\n");
  expect(kept).toContain('signedIn("user")');
  expect(kept).toContain('import { auditLog } from "#/db/schema";');
  const shown = source("  Pet: { window: true, fields: { name: string! } }\n");
  expect(shown).toContain("db.update(user)");
  expect(shown).toMatch(/import \{ (auditLog, )?user \} from "#\/db\/schema";/);
});

test.each([
  ["a role that reads and changes only its own", "Pet: {", "defaultAccess: private"],
  ["the same with room for one record", "Pet: { unique: [[kind, size]],", "defaultAccess: private"],
  ["a role that reads all and changes its own", "Pet: {", "defaultAccess: shared"],
  [
    "a role that reads its own and changes none",
    "Pet: {",
    "defaultAccess: private\ndefaultRole: guest\nroles:\n  guest: { create: [Pet] }",
  ],
])("a test of a show window names only the times it uses: %s", (_, model, access) => {
  const { ir, diagnostics } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1\napp: { name: Small }\nmodels:\n  ${model} window: true, fields: { name: string!, kind: cat | dog, size: small | big } }\n`,
  });
  expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const checked = validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1\nsignIn: { providers: [email] }\n${access}\n`,
    },
    ir as SpecIR,
  );
  expect(checked.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const source = accessTestSource(ir as SpecIR, checked.auth as AuthIR, [], emptyUx());
  const shown = source.split('describe("Pet: on show between its times"')[1] ?? "";
  expect(shown.includes("isolatedFixture(")).toBe(model.includes("unique"));
  const tests = shown.split("\n  test(").slice(1);
  expect(tests.length).toBeGreaterThan(1);
  for (const one of tests)
    for (const name of ["earlier", "later"])
      expect(one.includes(`const ${name} =`), one).toBe(new RegExp(`: ${name}\\b`).test(one));
});

test("other tests on the records need no file an app made before does not have", () => {
  const { ir } = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Small }\nmodels:\n  Pet: { fields: { name: string! } }\n",
  });
  const { auth } = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\ndefaultRole: staff\nroles:\n  staff: { read: all, write: all }\n",
    },
    ir as SpecIR,
  );
  const source = accessTestSource(ir as SpecIR, auth as AuthIR, [], undefined, {
    imports: "",
    tests: ['test("one", () => { insertPet(signedIn("staff").id); });'],
  });
  expect(source).toContain("function signedIn(role: string): Viewer {");
  expect(source).toMatch(/import \{ (auditLog, )?user \} from "#\/db\/schema";/);
  expect(source).not.toMatch(/#\/kit\/testing|generated\/use|asCaller/);
});

test("an action that asks is given what its role may use, and values of the fields' own types", () => {
  const text = `smithable: 0.1
app: { name: Small }
models:
  Client: { fields: { name: string! } }
  Bill: { fields: { name: string!, client: Client, kind: low | high, paper: { type: file, required: { state: sent } }, state: open | sent } }
actions:
  assign: { on: Bill, when: { state: open }, set: { client: } }
  send: { on: Bill, when: { state: open }, set: { state: sent, name: , kind: } }
`;
  const { ir, diagnostics } = validateSpec({ path: "smithable.yml", text });
  expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\n",
    },
    ir as SpecIR,
  ).auth as AuthIR;
  const source = accessTestSource(ir as SpecIR, auth, [], emptyUx());
  const of = (action: string, name: string) =>
    source
      .split(`describe("the ${action} action"`)[1]
      ?.split(`test("${name}"`)[1]
      ?.split("\n  });")[0];
  // An administrator reads a stranger's client; a member only their own.
  expect(of("assign", "admin")).toContain('{ "clientId": insertClient(stranger.id).id }');
  expect(of("assign", "member")).toContain('{ "clientId": insertClient(viewer.id).id }');
  const send = of("send", "member");
  expect(send).toContain('"kind": "low" as const');
  expect(send).toContain("const by = viewer.id;");
  expect(send).toContain('...receipt(by, "bill", "paper"');
  expect(of("send", "a visitor who has not signed in")).toContain("const by = null;");
  expect(source).toContain("function receipt(");
});

test("a visitor's run over chosen records sends its own values, and a record shown to all is one that is", () => {
  const { ir } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Small }
models:
  Client: { fields: { name: string!, stage: draft | listed } }
  Bill: { fields: { name: string!, client: Client, state: open | sent, paper: { type: file, required: { state: sent } } } }
  Paper: { fields: { name: string!, state: open | sent, scan: { type: file, required: { state: open } } } }
actions:
  assign: { on: Bill, set: { client: } }
  send: { on: Bill, when: { state: open }, set: { state: sent } }
`,
  });
  const authOf = (read: string) =>
    validateAuth(
      {
        path: "smithable.auth.yml",
        text: `smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\npublic: { read: [${read}] }\n`,
      },
      ir as SpecIR,
    ).auth as AuthIR;
  const listed = accessTestSource(
    ir as SpecIR,
    authOf("Bill, { Client: { where: { stage: listed } } }"),
    [],
    emptyUx(),
  );
  expect(listed).toContain(
    "const askAsVisitor = () => {\n      const n = next();\n      const by = null;",
  );
  expect(listed).toContain("await runSendMany(null, [again.id], askAsVisitor())");
  expect(listed).toMatch(/insertClient\(stranger\.id, \{ stage: "listed" \}\)\.id/);
  // A file its first state requires is one the record's own values send.
  expect(listed).toContain("function paperValues(_owner: string | null, by?: string | null)");
  // Nothing a visitor may read: the field is left empty, so only the action's access can refuse.
  expect(accessTestSource(ir as SpecIR, authOf("Bill"), [], emptyUx())).toContain(
    '{ "clientId": null }',
  );
});

test("an owner whose role may not create what the action adds is expected to be refused", () => {
  const { ir } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Small }
models:
  Job: { fields: { name: string!, note: text } }
  Remark: { fields: { text: string!, job: Job! } }
actions:
  remarkJob: { on: Job, set: { note: }, add: { Remark: { text: } } }
  jot: { on: Job, set: { note: } }
`,
  });
  const own = (action: string, create: string) => {
    const { auth } = validateAuth(
      {
        path: "smithable.auth.yml",
        text: `smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\ndefaultRole: member\nroles: { admin: all, member: { create: ${create} } }\n`,
      },
      ir as SpecIR,
    );
    return accessTestSource(ir as SpecIR, auth as AuthIR, [], emptyUx())
      .split(`describe("the ${action} action"`)[1]
      ?.split('test("member"')[1]
      ?.match(/toEqual\(\{ others: \w+, own: (\w+) \}\)/)?.[1];
  };
  expect(own("remarkJob", "[Job]")).toBe("false");
  expect(own("remarkJob", "[Job, Remark]")).toBe("true");
  expect(own("jot", "[Job]")).toBe("true");
});

test("what belongs to a record is read by whoever reads the record", () => {
  const models = (
    fault: string,
  ) => `  Fault: { ownedBy: resident, fields: { title: string!, status: open | done, resident: User } }
  Remark: { ownedBy: fault, fields: { body: text!, fault: ${fault} } }
`;
  const roles = "  board: { read: [Fault], write: [Remark] }\n  resident: { create: all }\n";
  const required = testOf(models("Fault!"), roles, "Remark", "board");
  expect(required).toContain("readOthers: true,\n      readOwn: true,");
  expect(required).toContain("changeOthers: true,");
  expect(required).toContain("deleteOthers: false,");
  expect(required).toContain("const others = insertRemark(stranger.id);");
  // Without a record it belongs to, nobody else reads it: the test's has one.
  expect(testOf(models("Fault"), roles, "Remark", "board")).toMatch(
    /const others = insertRemark\(stranger\.id, \{ faultId: insertFault\(signedIn\("\w+"\)\.id\)\.id \}\);/,
  );
  // Who reads only their own faults reads only the remarks of those.
  expect(testOf(models("Fault!"), roles, "Remark", "resident")).toContain("readOthers: false,");
});
