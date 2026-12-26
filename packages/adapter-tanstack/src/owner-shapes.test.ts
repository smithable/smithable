import { emptyContent, type SpecIR, validateAuth, validateSpec, validateUx } from "@smithable/core";
import { describe, expect, test } from "vitest";
import { generateApp } from "./generate.js";
import { keptRunFiles } from "./kept-test.js";

// An owner that is an address, and an owner one reference away (docs/design/support-portal-path.md
// §2); a role whose written actions grant is the whole of what it runs (§3); the reply box's side by
// who the viewer is (§4). The support portal's spec, as the note has it, before it is a starter.
const spec = `smithable: 0.1
app: { name: Portal }
models:
  SupportCase:
    fields:
      subject: string!
      customerEmail: { type: email!, locked: true }
      status: open | closed
      body: text
      attachments: files
      messages: Message[]
    ownedBy: customerEmail
  Message:
    fields:
      content: text!
      sender: agent | customer
      agent: { type: User, by: app, default: ME() }
      attachments: files
      supportCase: SupportCase!
    ownedBy: supportCase
pages:
  cases:
    crud: SupportCase
    actions: [close]
  support:
    route: /
    landing:
      hero: { button: cases }
      contact: { form: SupportCase }
actions:
  close:
    on: SupportCase
    when: { status: open }
    set: { status: closed }
`;
const authText = `smithableAuth: 0.1
signIn: { providers: [email], selfSignUp: true }
defaultAccess: private
roles:
  admin: all
  agent: { pages: all, read: all, create: all, write: all, actions: all }
  customer:
    pages: [cases]
    create: [SupportCase, Message]
    actions: none
defaultRole: customer
public:
  pages: [support]
  create: [SupportCase]
`;
const uxText = `smithableUx: 0.1
pages:
  cases:
    record:
      lists: { messages: thread }
`;

function generate(specText: string, auth: string, ux?: string) {
  const roles = validateAuth({ path: "smithable.auth.yml", text: auth }).auth?.roles.map(
    (r) => r.name,
  );
  const checked = validateSpec({ path: "smithable.yml", text: specText }, roles ? { roles } : {});
  if (!checked.ir)
    throw new Error(checked.diagnostics.map((d) => `${d.code}: ${d.message}`).join("\n"));
  const ir = checked.ir as SpecIR;
  const checkedAuth = validateAuth({ path: "smithable.auth.yml", text: auth }, ir);
  if (!checkedAuth.auth)
    throw new Error(checkedAuth.diagnostics.map((d) => `${d.code}: ${d.message}`).join("\n"));
  const authIr = checkedAuth.auth;
  const uxIr = ux ? validateUx({ path: "smithable.ux.yml", text: ux }, ir).ux : undefined;
  const files = generateApp(ir, {
    smithableVersion: "0.0.0",
    auth: authIr,
    content: emptyContent(),
    ...(uxIr ? { ux: uxIr } : {}),
  });
  return {
    ir,
    auth: authIr,
    errors: checked.diagnostics.filter((d) => d.severity === "error"),
    file: (path: string) => files.find((f) => f.path === path)?.content ?? "",
  };
}

describe("the support portal: an owner by address, and reading through a reference", () => {
  const app = generate(spec, authText, uxText);
  const cases = app.file("src/generated/support-case.server.ts");
  const messages = app.file("src/generated/message.server.ts");

  test("the spec is in order", () => {
    expect(app.errors).toEqual([]);
  });

  test("a case belongs to whoever signed in as its address, proven; stored and compared lower-case and trimmed", () => {
    expect(cases).toContain("const address = viewer.proven ? addressOf(viewer) : null;");
    expect(cases).toContain(
      "return address ? eq(schema.supportCases.customerEmail, address) : sql`false`;",
    );
    expect(cases).toContain(
      'return scope === "own" && viewer ? supportCaseData.own(viewer) : sql`false`;',
    );
    // Whose a case is, as allows compares it: the viewer, or no one they can be.
    expect(cases).toContain("return addressOwner(row.customerEmail, viewer);");
    expect(cases).toContain(
      'if (what === "changed") check(supportCaseAccess.write, viewer, addressOwner(row.customerEmail, viewer));',
    );
    // The viewer's sign-in says whether the address is proven.
    expect(app.file("src/lib/viewer.server.ts")).toContain(
      "return { id, name, email, role, proven: emailVerified === true };",
    );
  });

  test("on create the address is the viewer's own proven one unless they may choose; a visitor's form takes the address written", () => {
    expect(cases).toContain(
      "const asAddress = (given: string | null | undefined) => given?.trim().toLowerCase() || null;",
    );
    expect(cases).toContain(
      'throw new AccessDenied(true, "Prove your address first: sign in with a code sent to it, or with a provider that has confirmed it.");',
    );
    // A visitor's case starts where its workflow does, whatever the request sent (T2459).
    expect(cases).toContain(
      'values({ ...{ ...values, customerEmail: ownerFor(viewer, values.customerEmail) }, ...(viewer ? {} : { status: "open" }), ...(viewer && !viewer.system && !["admin","agent"].includes(viewer.role) ? { status: "open" } : {}) })',
    );
    // On a change: left out it stays; given, a chooser's as written, anyone else's own.
    expect(cases).toContain(
      "const withOwner = (current: typeof schema.supportCases.$inferSelect) => supportCaseData.ownedAfter(viewer, given, current);",
    );
    expect(cases).toContain(
      "{ ...given, customerEmail: given.customerEmail === undefined || !chooses(viewer) ? current.customerEmail : ownerFor(viewer, given.customerEmail) }",
    );
    // Visitors' cases are counted in the audit log, the last day, since no owner column tells them apart.
    expect(cases).toContain(
      'eq(schema.auditLog.model, "SupportCase"), gt(schema.auditLog.at, new Date(Date.now() - 24 * 60 * 60 * 1000))',
    );
    // ownerFor is the data function's too: an action's add, a copy, a split and a merge give the owner as create() does.
    expect(cases).toContain("\n  ownerFor,\n");
  });

  test("owning through a reference is reading: a message keeps its creator, and is read through its case", () => {
    expect(messages).toContain(
      "return or(eq(schema.messages.ownerId, viewer.id), inArray(schema.messages.supportCaseId, db.select({ id: schema.supportCases.id }).from(schema.supportCases).where(supportCaseData.readable(viewer)))) as SQL;",
    );
    expect(messages).not.toContain("whose(");
    // The creator's column, as a model without ownedBy has it: change and delete are the creator's.
    expect(messages).toContain(
      "const made = tx.insert(schema.messages).values({ ...values, ownerId: personOf(viewer), agentId: personOf(viewer) })",
    );
    expect(messages).toContain(
      'if (what === "changed") check(messageAccess.write, viewer, row.ownerId);',
    );
    expect(messages).toContain("function shownTo<R extends { ownerId: string | null }>");
    // The case named must be one the viewer may read (checkReferences), on create and on change.
    expect(messages).toContain(
      "if (values.supportCaseId != null && values.supportCaseId !== before?.supportCaseId && !supportCaseData.canRead(viewer, values.supportCaseId))",
    );
    expect(messages).toContain("checkReferences(viewer, updated, before);");
    // And the reference is locked once the message exists.
    expect(messages).toContain(
      '"supportCaseId" in given && JSON.stringify(given.supportCaseId ?? null) !== JSON.stringify(before.supportCaseId ?? null)) throw new BadInput(w.cannotChangeNow("Support case"));',
    );
    expect(app.file("src/generated/message.schema.ts")).toContain(
      "omit({ id: true, ownerId: true,",
    );
  });

  test("the record page and the actions check the owner by kind, on the client too", () => {
    expect(app.file("src/generated/support-case.ts")).toContain(
      "canWrite: allows(supportCaseAccess.write, viewer, addressOwner(row.customerEmail, viewer)),",
    );
    expect(app.file("src/generated/message.ts")).toContain(
      "canWrite: allows(messageAccess.write, viewer, row.ownerId),",
    );
    expect(app.file("src/generated/actions/close.server.ts")).toContain(
      "check(close_access, viewer, addressOwner(row.customerEmail, viewer));",
    );
    expect(app.file("src/routes/cases/$id.tsx")).toContain(
      "allows(close_access, viewer, addressOwner(row.customerEmail, viewer)) && close_fits(row, viewer)",
    );
  });

  test("actions none: customers run no action, their own cases included", () => {
    expect(
      app.file("src/generated/actions/close.ts"),
    ).toContain(`export const close_access: Rule = {
  public: false,
  roles: ["admin", "agent"],
  owner: true,
  among: ["admin", "agent"],
};`);
  });

  test("the reply box writes our side for a role granted read or write on everyone's messages, the other side for anyone else; the server checks it", () => {
    expect(app.file("src/generated/message.ts")).toContain(
      'export const messageOurs: string[] = ["admin", "agent"];',
    );
    expect(app.file("src/routes/cases/$id.tsx")).toContain(
      'await createMessage({ data: { content: text, supportCaseId: row.id, sender: viewer && messageOurs.includes(viewer.role) ? "agent" : "customer" } as never, headers: once });',
    );
    expect(messages).toContain('if (!ours(viewer)) values = { ...values, sender: "customer" };');
    expect(messages).toContain(`    if (!ours(viewer)) {
      if (before.sender === "agent") throw new AccessDenied(viewer !== null);
      updated.sender = "customer";
    }`);
    // Unread marks go by who wrote a message (its creator), as for any message model.
    expect(cases).toContain(
      "or(isNull(target.ownerId), ne(target.ownerId, viewer.id)), gt(target.createdAt",
    );
  });

  test("the side rule holds without the ux file too: a mail's reply makes the model a message model", () => {
    const plain = generate(spec, authText);
    expect(plain.file("src/generated/message.ts")).not.toContain("messageOurs");
    const mailed = generate(
      `${spec}incoming:
  support:
    mail: true
    create: SupportCase
    fields: { from: customerEmail, subject: subject, body: body }
    reply:
      create: Message
      fields: { body: content }
      set: { sender: customer }
`,
      authText,
    );
    expect(mailed.errors).toEqual([]);
    expect(mailed.file("src/generated/message.ts")).toContain("messageOurs");
  });

  test("a record's files follow its data function, so a message's attachments are read as the message is", () => {
    expect(app.file("src/generated/uploads.ts")).toContain(
      '"attachments": { kind: "file", data: messageData, access: messageAccess, key: "attachments" },',
    );
    expect(app.file("src/routes/files/$model.$id.$field.ts")).toContain(
      "const row = (await entry.data.get(await currentViewer(), id))",
    );
    expect(messages).toContain(
      "where: and(eq(schema.messages.id, id), messageData.readable(viewer)),",
    );
  });

  test("a creator changes and deletes their own message: the creator's column is selected and checked", () => {
    expect(messages).toContain(
      ".select({ ownerId: schema.messages.ownerId, attachments: schema.messages.attachments })",
    );
    expect(messages).toContain("check(messageAccess.delete, viewer, row.ownerId);");
    // Only reading reaches through the case: own(viewer) is the read scope's and nothing else's.
    expect(messages.match(/messageData\.own\(viewer\)/g)?.length).toBe(1);
  });

  test("a chooser clearing an optional address owner gets none; left out, their own", () => {
    expect(cases).toContain(
      "const owner = !viewer ? asAddress(given) : chooses(viewer) ? (given === undefined ? addressOf(viewer) : asAddress(given)) : addressOf(viewer);",
    );
    expect(cases).toContain(
      "viewer ? (personOf(viewer) ? `Name the customer email (customerEmail).`",
    );
  });

  test("a record made beside another takes that record's address, never the viewer's; a chooser's value wins", () => {
    // A chooser's explicit value wins; anyone else never gets a value they supplied: the source's
    // address, else their own through ownerFor (the proof and the key's refusal with it).
    expect(cases).toContain("if (viewer && chooses(viewer) && given !== undefined) {");
    expect(cases).toContain("return asAddress(from) ?? ownerFor(viewer, undefined);");
    expect(cases).toContain("\n  chooses,\n  ownerLike,\n");
    const escalated = generate(
      `${spec}  escalate:
    on: SupportCase
    add:
      Escalation: { reason: Escalated by the team. }
`.replace(
        "pages:",
        `  Escalation:
    fields:
      reason: text!
      customerEmail: email!
      supportCase: SupportCase!
    ownedBy: customerEmail
pages:`,
      ),
      authText,
    );
    expect(escalated.errors).toEqual([]);
    const action = escalated.file("src/generated/actions/escalate.server.ts");
    expect(action).toContain("source: row.customerEmail,");
    expect(action).toContain("added0: escalationSettable.partial({ customerEmail: true }).parse({");
    expect(action).toContain(
      "customerEmail: escalationData.ownerLike(viewer, one.added0.customerEmail, one.source)",
    );
    // Added beside a record that is not address-owned: ownerFor's rule (their own, or the chooser's value).
    const fromMessage = generate(
      `${spec}  escalate:
    on: Message
    add:
      Escalation: { reason: Escalated by the team. }
`.replace(
        "pages:",
        `  Escalation:
    fields:
      reason: text!
      customerEmail: email!
      message: Message!
    ownedBy: customerEmail
pages:`,
      ),
      authText,
    );
    expect(fromMessage.errors).toEqual([]);
    const other = fromMessage.file("src/generated/actions/escalate.server.ts");
    expect(other).not.toContain("source:");
    expect(other).toContain(
      "customerEmail: escalationData.ownerFor(viewer, one.added0.customerEmail)",
    );
    // On the action's own record, one that does not name the owner keeps it, and one that asks for it
    // says so, which refuses a non-chooser (T5810): an action without adds goes through update()
    // (above); one with adds writes in its own transaction.
    expect(app.file("src/generated/actions/close.server.ts")).not.toContain("ownerFor(");
    const retargets = generate(
      `${spec}  escalate:
    on: SupportCase
    set: { customerEmail: }
    add:
      Escalation: { reason: Escalated by the team. }
`.replace(
        "pages:",
        `  Escalation:
    fields:
      reason: text!
      customerEmail: email!
      supportCase: SupportCase!
    ownedBy: customerEmail
pages:`,
      ),
      authText,
    );
    expect(retargets.errors).toEqual([]);
    expect(retargets.file("src/generated/actions/escalate.server.ts")).toContain(
      'supportCaseData.ownedAfter(viewer, one.values, before, "asked")',
    );
  });

  test("the app's tests try to move a message to another case, and expect the lock's refusal", () => {
    const tests = app.file("src/generated/access.test.ts");
    expect(tests).toContain('import { BadInput } from "#/kit/refusal";');
    expect(tests).toContain('test("a message is not moved to another support case"');
    expect(tests).toContain("update(viewer, row.id, { supportCaseId: second.id });");
    expect(tests).toContain("await expect(moved).rejects.toThrow(BadInput);");
    // The lock's own words, so no other refusal stands in for it.
    expect(tests).toContain('rejects.toThrow(new RegExp(w.cannotChangeNow(".+")));');
    // A message with a condition on its lock may move on the test's record: nothing is asked.
    const loose = generate(
      spec.replace(
        "supportCase: SupportCase!",
        "supportCase: { type: SupportCase!, locked: { sender: agent } }",
      ),
      authText,
    );
    expect(loose.errors).toEqual([]);
    expect(loose.file("src/generated/access.test.ts")).not.toContain("is not moved to another");
    expect(loose.file("src/generated/access.test.ts")).not.toContain("#/kit/refusal");
  });

  test("a kept rule's run holds its own cases only, so it names nothing of the lock's", () => {
    // The run is of one rule's examples, on the app that has the locked reference.
    const run = keptRunFiles(app.ir, app.auth, [
      {
        name: "cancelling",
        says: "A customer cancels a message an hour before.",
        about: "Message.capacity.cancelUntil",
        as: "customer",
        examples: [{ at: "1 hour before supportCase.createdAt", answer: "allowed" }],
      },
    ]);
    const tests = run.find((f) => f.path === "src/generated/kept.test.ts")?.content ?? "";
    expect(tests).toContain('test("example 0"');
    expect(tests).not.toContain("is not moved to another");
    expect(tests).not.toContain("BadInput");
    expect(tests).not.toContain("cannotChangeNow");
  });

  test("the visitors' cap is tested in the app, counted as audit() writes the lines", () => {
    const test = app.file("src/generated/access.test.ts");
    expect(test).toContain("visitors' support cases stop at the cap, counted in the audit log");
    expect(test).toContain('inArray(schema.auditLog.who, ["visitor", "the app"])');
    expect(test).toContain('import { and, count, eq, gt, inArray } from "drizzle-orm";');
    expect(test).toContain("gt(schema.auditLog.at, new Date(Date.now() - 24 * 60 * 60 * 1000))");
    expect(cases).toContain("(Number(process.env.VISITOR_ROWS) || 10000)");
    // The module imports what the cap's query uses.
    expect(cases).toMatch(/import \{[^}]*\bgt\b[^}]*\binArray\b[^}]*\} from "drizzle-orm";/);
  });

  test("a record added beside a form gets its owner as create() gives it, and its number per that owner", () => {
    const shop = generate(
      `smithable: 0.1
app: { name: Shop }
models:
  Customer:
    fields:
      name: string!
      email: email!
      orders: Order[]
    ownedBy: email
  Order:
    fields:
      number: { type: int!, sequence: true }
      customer: Customer!
      status: open | shipped
    ownedBy: customer
pages:
  customers: { crud: Customer, actions: [placeOrder] }
  orders: { crud: Order }
actions:
  placeOrder:
    on: Customer
    add:
      Order: { status: open }
`,
      "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: private\nroles:\n  admin: all\n  sales: { pages: all, create: all }\ndefaultRole: sales\n",
    );
    expect(shop.errors).toEqual([]);
    const action = shop.file("src/generated/actions/place-order.server.ts");
    // The order's creator owns it (through is reading), numbered per that creator.
    expect(action).toContain(", ownerId: personOf(viewer)");
    const orders = shop.file("src/generated/order.server.ts");
    expect(orders).toContain(
      "return or(eq(schema.orders.ownerId, viewer.id), inArray(schema.orders.customerId, db.select({ id: schema.customers.id }).from(schema.customers).where(customerData.readable(viewer)))) as SQL;",
    );
  });
});

test("a visitor's create never sets what moves the record along: its stage or a person it names (T2459)", () => {
  // A contact form's model links to nothing (refused); a visitor creates through the API too.
  const staged = spec
    .replace("      contact: { form: SupportCase }\n", "")
    .replace(
      "      status: open | closed\n",
      "      status: { type: waiting | open | closed, default: open }\n      assignee: User\n      priority: low | high\n",
    );
  const made = generate(staged, authText, uxText).file("src/generated/support-case.server.ts");
  // The stage an action sets takes its default; a person is left empty; a choice no action sets is
  // the visitor's to give.
  expect(made).toContain('...(viewer ? {} : { status: "open", assigneeId: null }),');
  expect(made).not.toContain('priority: "low"');
  // A stage without a default takes its first value.
  const first = generate(
    spec.replace("status: open | closed", "status: closed | open"),
    authText,
    uxText,
  );
  expect(first.file("src/generated/support-case.server.ts")).toContain(
    '...(viewer ? {} : { status: "closed" }),',
  );
  expect(made).not.toContain("if (!viewer) throw new AccessDenied(false);");
  // A person the record must name: a visitor's create is refused, never left to the database.
  const required = generate(
    staged.replace("assignee: User\n", "assignee: { type: User, required: true }\n"),
    authText,
    uxText,
  ).file("src/generated/support-case.server.ts");
  expect(required).toContain("if (!viewer) throw new AccessDenied(false);");
  expect(required).toContain('...(viewer ? {} : { status: "open" }),');
});

test("a signed-in role that runs no action setting a record's stage starts it where its workflow does (T2470)", () => {
  const server = (s: string, a = authText) =>
    generate(s, a, uxText).file("src/generated/support-case.server.ts");
  // Customers (actions: none) add cases but run neither close nor reopen: their status is the
  // default; admin and agent, who run them, give it as they may later.
  const fixed =
    '...(viewer && !viewer.system && !["admin","agent"].includes(viewer.role) ? { status: "open" } : {})';
  expect(server(spec)).toContain(fixed);
  // Without a default, the first value.
  expect(server(spec.replace("status: open | closed", "status: closed | open"))).toContain(
    '!["admin","agent"].includes(viewer.role) ? { status: "closed" } : {})',
  );
  // A locked stage is the lock's, and a choice no action sets is the creator's to give.
  expect(
    server(
      spec.replace(
        "      status: open | closed\n",
        "      status: { type: open | closed, locked: true }\n",
      ),
    ),
  ).not.toContain("!viewer.system && !");
  // A customer who may run the actions only as the case's owner sets it on a case that is theirs:
  // a role that chooses the owner (writes everyone's) may make it another's, and gets the default.
  expect(server(spec, authText.replace("    actions: none\n", ""))).toContain(
    '...(viewer && !viewer.system && !(["admin","agent"].includes(viewer.role) || (["customer"].includes(viewer.role) && !supportCaseAccess.write.roles.includes(viewer.role))) ? { status: "open" } : {})',
  );
  // The same on a model owned by a chosen person: a role that writes everyone's names the owner.
  const personOwned = spec
    .replace("      customerEmail: { type: email!, locked: true }\n", "      customer: User\n")
    .replace("    ownedBy: customerEmail\n", "    ownedBy: customer\n")
    .replace("      contact: { form: SupportCase }\n", "");
  expect(
    server(
      personOwned,
      authText
        .replace("    actions: none\n", "")
        .replace("  create: [SupportCase]\n", "  create: []\n"),
    ),
  ).toContain(
    '...(viewer && !viewer.system && !(["admin","agent"].includes(viewer.role) || (["customer"].includes(viewer.role) && !supportCaseAccess.write.roles.includes(viewer.role))) ? { status: "open" } : {})',
  );
  // No spec leaves the roles that run the actions outright empty: admin is always "all" (the
  // generator still names no empty list, since \`[].includes(role)\` would not type-check).
});

// The generated access test asks what the generated server answers (T3047, ultra's app): a
// change keeps the reference a record belongs through, a role with `actions: none` runs no action
// on its own records, and a field required while the record is booked gets a value.
test("the access test sends what the server takes: the through reference kept, actions: none, a value required now (T3047)", () => {
  const desk = generate(
    `smithable: 0.1
app: { name: Desk }
models:
  Repair:
    ownedBy: memberEmail
    fields:
      item: string!
      memberEmail: email!
      status: { type: received | working, default: received, by: app }
      updates: RepairUpdate[]
  RepairUpdate:
    ownedBy: repair
    fields:
      repair: Repair!
      note: text!
  Appointment:
    fields:
      startsAt: datetime!
      status: { type: booked | canceled, default: booked, by: app }
      project: { type: string, required: { status: booked } }
      reason: { type: string, required: { status: canceled } }
      room: { type: east | west, default: none, required: { status: booked } }
      key: { type: string, required: { room: east } }
  Ticket:
    ownedBy: holder
    fields:
      holder: { type: User, required: { status: open } }
      status: { type: open | closed, default: open, by: app }
actions:
  beginRepair:
    on: Repair
    when: { status: received }
    set: { status: working }
`,
    `smithableAuth: 0.1
signIn: { providers: [email], selfSignUp: true }
defaultAccess: private
roles:
  admin: all
  staff: { pages: all, read: all, create: all, write: all, actions: [beginRepair] }
  member:
    create: [Repair, RepairUpdate, Appointment]
    actions: none
defaultRole: member
`,
  );
  expect(desk.errors).toEqual([]);
  const test = desk.file("src/generated/access.test.ts");
  expect(test).toContain(
    "repairUpdates.update(viewer, own.id, { ...repairUpdateValues(viewer.id), repairId: own.repairId })",
  );
  const action = test.slice(test.indexOf('describe("the beginRepair action"'));
  const from = action.indexOf('test("member"');
  const member = action.slice(from, action.indexOf("\n  });", from));
  expect(member).toContain("}).toEqual({ others: false, own: false });");
  expect(test).toMatch(/project: `Appointment project \$\{n\}`/);
  // Required only when canceled, which the test's booked record is not: left empty, as before.
  expect(test).toContain("reason: null");
  // A choice required on a condition the record fits has its first value, which another
  // field's condition then reads: the room is east while booked, so its key is required too.
  expect(test).toMatch(/room: "east", key: `Appointment key \$\{n\}`/);
  // An owner required on a condition is a user even when the test acts as a visitor.
  expect(test).toContain("holderId: owner ?? stranger.id");
});

// A chain each link of which is checked before the one it reads (the worklist takes the last
// field first), so it fits only when that one is added, gets every value (T3251); a loop gives
// neither field a value.
test("conditional fields the test's record fills: a chain checked link before link all filled, a loop not (T3251)", () => {
  const app = generate(
    `smithable: 0.1
app: { name: Chain }
models:
  Visit:
    fields:
      when: datetime!
      status: { type: open | shut, default: open, by: app }
      kind: { type: walk | ride, default: none, required: { status: open } }
      door: { type: front | back, default: none, required: { kind: walk } }
      gate: { type: string, required: { door: front } }
      ping: { type: yes | no, default: none, required: { pong: yes } }
      pong: { type: yes | no, default: none, required: { ping: yes } }
`,
    `smithableAuth: 0.1
signIn: { providers: [email], selfSignUp: true }
defaultAccess: shared
roles:
  admin: all
`,
  );
  expect(app.errors).toEqual([]);
  const test = app.file("src/generated/access.test.ts");
  expect(test).toMatch(/gate: `Visit gate \$\{n\}`/);
  expect(test).toContain('door: "front"');
  expect(test).toContain('kind: "walk"');
  expect(test).toContain("ping: null");
  expect(test).toContain("pong: null");
});
