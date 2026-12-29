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
  expect(listed).toContain("await send_run_many(null, [again.id], askAsVisitor())");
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

// The app scripts/fixtures/access-rules runs all of these in its own tests (T5496).
const sourceOf = (models: string, auth: string, rest = "") => {
  const text = `smithable: 0.1\napp: { name: Small, currency: EUR }\nmodels:\n${models}${rest}`;
  const { ir, diagnostics } = validateSpec({ path: "smithable.yml", text });
  expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const checked = validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1\nsignIn: { providers: [email] }\n${auth}`,
    },
    ir as SpecIR,
  );
  expect(checked.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  return accessTestSource(ir as SpecIR, checked.auth as AuthIR, [], emptyUx());
};

test("someone whose address one record may have is given the one they have", () => {
  const models = (unique: string) =>
    `  Member: { ownedBy: email, fields: { name: string!, email: { type: email${unique} } } }
  Entry: { ownedBy: member, fields: { note: string!, member: Member! } }
`;
  const one = sourceOf(models(", unique: app"), "defaultAccess: private\n");
  expect(one).toContain(
    "tryInsertMember(owner, values) ?? (owner === null ? undefined : db.update(schema.members).set({ ...values, email: mailOf(owner) }).where(eq(schema.members.email, mailOf(owner))).returning().get());",
  );
  expect(one.split('describe("Member"')[1]).toContain("await isolatedFixture(");
  // There is no second member of theirs to move an entry to.
  expect(one).not.toContain("is not moved to another member");
  const many = sourceOf(models(""), "defaultAccess: private\n");
  expect(many).toContain("is not moved to another member");
  expect(many).not.toContain("tryInsertMember");
});

test("a copy of a booking is asked for at a time that is free", () => {
  const source = sourceOf(
    `  Room: { schedule: { hours: { mon-fri: "09:00-17:00" } }, fields: { name: string!, minutes: int! } }
  Stay: { occupies: { resource: room, starts: startsAt, duration: room.minutes }, fields: { room: Room!, startsAt: datetime! } }
`,
    "defaultAccess: shared\n",
    "actions:\n  again: { on: Stay, copy: { startsAt: } }\n",
  );
  expect(source).toContain('startsAt: instantOf("2099-01-12T09:00", app.timeZone)');
  expect(source).toContain('{ "startsAt": instantOf("2099-01-19T09:00", app.timeZone) }');
});

test("a condition on a reference is a person or a record in the test's, never the word", () => {
  const action = (when: string) => {
    const source = sourceOf(
      `  Area: { fields: { name: string! } }
  Sheet: { ownedBy: worker, fields: { note: string!, status: draft | done, worker: User, checker: User, area: Area } }
`,
      "defaultAccess: private\ndefaultRole: worker\nroles:\n  admin: all\n  worker: { create: all, actions: all }\n",
      `actions:\n  settle: { on: Sheet, when: { ${when}, status: draft }, set: { status: done } }\n`,
    );
    const role = (name: string) =>
      source.split('describe("the settle action"')[1]?.split(`test("${name}"`)[1] ?? "";
    return role;
  };
  const other = action("checker: not ME()")("admin");
  expect(other).toContain(
    'insertSheet(viewer.id, { "status": "draft", "checkerId": stranger.id })',
  );
  const mine = action("checker: ME()")("admin");
  expect(mine).toContain('insertSheet(stranger.id, { "status": "draft", "checkerId": viewer.id })');
  const none = action("checker: none")("admin");
  expect(none).toContain('insertSheet(viewer.id, { "status": "draft", "checkerId": null })');
  const any = action("area: any")("admin");
  expect(any).toContain('"areaId": insertArea(viewer.id).id })');
  // Whose record it is, the owner says; on a record it cannot fit, whoever may run it is told so.
  const told = '"This cannot be done now."';
  const notOwn = action("worker: not ME()");
  expect(notOwn("admin")).toContain(`toEqual({ others: true, own: ${told} })`);
  expect(notOwn("worker")).toContain(`toEqual({ others: false, own: ${told} })`);
  expect(action("worker: ME()")("admin")).toContain(`toEqual({ others: ${told}, own: true })`);
  expect(action("worker: any")("admin")).toContain("toEqual({ others: true, own: true })");
  const nobody = action("worker: none")("admin");
  expect(nobody).toContain('insertSheet(stranger.id, { "status": "draft", "workerId": null })');
  expect(nobody).toContain(`toEqual({ others: true, own: ${told} })`);
});

test("a visitor makes what is paid for when it is made only by paying", () => {
  const source = sourceOf(
    "  Ticket: { fields: { name: string!, total: money!, paid: bool } }\n",
    "defaultAccess: shared\npublic: { create: [Ticket] }\n",
    "payments:\n  ticketPayment: { on: Ticket, amount: total, when: created, paid: { set: { paid: true } } }\n",
  );
  const visitor = source.split('test("a visitor who has not signed in"')[1] ?? "";
  expect(visitor.split("toEqual({")[1]).toMatch(/^[^}]*create: false,/);
  expect(source).toContain("ticketData.create(null, ticketValues(null), true))).toBe(true);");
});

test("a record shown to all in one state is not read by all in another", () => {
  const source = sourceOf(
    "  Post: { fields: { title: string, state: draft | shown } }\n",
    "defaultAccess: private\ndefaultRole: member\npublic: { read: [{ Post: { where: { state: shown } } }] }\nroles:\n  admin: all\n  member: { create: all, actions: all }\n",
    "actions:\n  show: { on: Post, when: { state: draft }, set: { state: shown } }\n",
  );
  const show = source.split('describe("the show action"')[1] ?? "";
  expect(show.split('test("member"')[1]).toContain("toEqual({ others: false, own: true })");
  expect(show.split('test("admin"')[1]).toContain("toEqual({ others: true, own: true })");
  // Nor has a record without a name one in the log.
  expect(source).toContain("Boolean(l.title))).toEqual([false, false, false]);");
});

test("a role's own message is on the other side, with or without a ux file (T6145)", () => {
  const own = (side: string, ux?: ReturnType<typeof emptyUx>) => {
    const { ir, diagnostics } = validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1
app: { name: Support }
models:
  Request: { fields: { title: string!, email: email!, body: text, messages: "Message[]" } }
  Message: { ${side}fields: { request: Request!, from: email, body: text!, direction: in | out } }
incoming:
  support:
    mail: true
    create: Request
    fields: { from: email, subject: title, body: body }
    reply: { create: Message, fields: { from: from, body: body }, set: { direction: in } }
`,
    });
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const auth = validateAuth(
      {
        path: "smithable.auth.yml",
        text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\nroles:\n  admin: {}\n  member: { pages: all }\n",
      },
      ir as SpecIR,
    ).auth as AuthIR;
    const source = accessTestSource(ir as SpecIR, auth, [], ux);
    const described = source.split('describe("Message", () => {')[1]?.split("\n});")[0] ?? "";
    const of = (role: string) => described.split(`  test("${role}", async`)[1]?.split("\n  });")[0];
    return { member: of("member"), admin: of("admin") };
  };
  for (const ux of [undefined, emptyUx()]) {
    const { member, admin } = own("", ux);
    expect(member).toContain('own = insertMessage(viewer.id, {"direction":"out"})');
    expect(member).toContain("changeOwn: true");
    expect(member).toContain("changeOthers: false");
    // An administrator writes on our side, which is the first choice.
    expect(admin).toContain("own = insertMessage(viewer.id)");
  }
  // Where the model says that ours is the second, the first is already the other side.
  const named = own("thread: { side: { field: direction, ours: out } }, ");
  expect(named.member).toContain("own = insertMessage(viewer.id)");
  expect(named.member).toContain("changeOwn: true");
});

/** The generated tests under one heading, from a whole spec and its roles. */
function testsOf(spec: string, roles: string, heading: string): string {
  const { ir, diagnostics } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1\napp: { name: Small }\n${spec}`,
  });
  expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const checked = validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\ndefaultRole: staff\nroles:\n  staff: { read: all, create: all, write: all, actions: all }\n${roles}`,
    },
    ir as SpecIR,
  );
  expect(checked.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const source = accessTestSource(ir as SpecIR, checked.auth as AuthIR, [], emptyUx());
  return source.split(`describe("${heading}", () => {\n`)[1]?.split("\n});")[0] ?? "";
}
const ofRole = (tests: string, role: string) =>
  tests.split(`  test("${role}", async () => {`)[1]?.split("\n  });")[0] ?? "";

const invoices = `models:
  Customer: { fields: { name: string! } }
  Invoice: { fields: { number: string!, customer: Customer!, seller: Customer } }
pages:
  invoices: { crud: Invoice, actions: [duplicate] }
actions:
  duplicate: { on: Invoice, copy: { number: Copy } }
`;

test("a copy is refused to a role that may not read a record it takes along (T6060)", () => {
  const roles =
    "  clerk: { read: [Invoice], create: all, actions: all }\n  seller: { read: [Invoice, Customer], create: all, actions: all }\n";
  const tests = testsOf(invoices, roles, "the duplicate action");
  // Another person's invoice names a customer the clerk may not read; their own names their own.
  expect(ofRole(tests, "clerk")).toContain("toEqual({ others: false, own: true })");
  expect(ofRole(tests, "clerk")).toContain("othersBefore");
  expect(ofRole(tests, "seller")).toContain("toEqual({ others: true, own: true })");
  expect(ofRole(tests, "staff")).toContain("toEqual({ others: true, own: true })");
  // A reference the test's record leaves empty refuses nobody.
  const optional = invoices.replace("customer: Customer!", "customer: Customer");
  expect(ofRole(testsOf(optional, roles, "the duplicate action"), "clerk")).toContain(
    "toEqual({ others: true, own: true })",
  );
});

const entries = `models:
  Topic: { fields: { name: string!, status: { type: hidden | shown, default: hidden } } }
  Entry: { fields: { title: string!, topic: Topic! } }
pages:
  entries: { crud: Entry, actions: [again] }
actions:
  again: { on: Entry, copy: { title: Again } }
`;

test("a reference read only while it is shown to all is one that is, or is left out", () => {
  const roles =
    "  porter: { read: [Entry], create: all, write: [Entry], actions: all }\npublic: { read: [{ Topic: { where: { status: shown } } }] }\n";
  // The copy of another person's entry takes a topic along that is shown.
  const again = ofRole(testsOf(entries, roles, "the again action"), "porter");
  expect(again).toMatch(
    /const others = insertEntry\(.*insertTopic\(stranger\.id, .*"?status"?: "shown"/,
  );
  expect(again).toContain("toEqual({ others: true, own: true })");
  // So does one whose condition wants a topic, whichever it is, required or not.
  const wants = entries.replace("{ on: Entry,", "{ on: Entry, when: { topic: any },");
  for (const spec of [wants, wants.replace("Topic!", "Topic")]) {
    const porter = ofRole(testsOf(spec, roles, "the again action"), "porter");
    expect(porter).toMatch(
      /const others = insertEntry\(.*insertTopic\(stranger\.id, .*"?status"?: "shown"/,
    );
    expect(porter.match(/"topicId"/g)).toHaveLength(2);
    expect(porter).toContain("toEqual({ others: true, own: true })");
  }
  // A change of it sends none: that topic need not be one of them.
  const entry = ofRole(testsOf(entries, roles, "Entry"), "porter");
  expect(entry).toContain('without(entryValues(stranger.id), "topicId")');
  expect(entry).toContain("changeOthers: true");
});

const contacts = `models:
  Contact:
    fields:
      main: email!
      second: email
      note: text
      state: { type: open | done, default: open }
pages:
  contacts: { crud: Contact, actions: [swap, remark] }
actions:
  swap: { on: Contact, when: { state: open }, set: { main: (second) } }
  remark: { on: Contact, set: { note: (second) } }
`;

test("a required value worked out from an optional field has that field filled (T6139)", () => {
  const swap = testsOf(contacts, "", "the swap action");
  expect(swap).toContain("const forFormulas = () => {");
  expect(swap).toMatch(/return { second: `contact\$\{n\}@example\.com` };/);
  expect(ofRole(swap, "staff")).toContain('{ ...forFormulas(), "state": "open" }');
  // An optional value may stay empty: nothing is filled for it.
  expect(testsOf(contacts, "", "the remark action")).not.toContain("forFormulas");
});
