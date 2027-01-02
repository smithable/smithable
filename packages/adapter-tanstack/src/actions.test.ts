import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

const generate = (
  name: string,
  action: string,
  content = emptyContent(),
  status = "status: open | done",
  authMore = "",
) => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Tasks }
models:
  Task:
    fields:
      title: string!
      ${status}
actions:
  ${name}: ${action}
pages:
  tasks: { crud: Task, actions: [${name}] }
`,
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\n${authMore}`,
    },
    ir,
  ).auth as AuthIR;
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content });
  return (path: string) => files.find((f) => f.path === path)?.content ?? "";
};

test("a record page whose only action is a copy has no router (the copy opens the new record)", () => {
  const copyOnly = generate("duplicate", "{ on: Task, copy: { status: open } }");
  expect(copyOnly("src/routes/tasks/$id.tsx")).toContain("duplicate");
  expect(copyOnly("src/routes/tasks/$id.tsx")).not.toMatch(/\buseRouter\b/);
  const change = generate("finish", "{ on: Task, when: { status: open }, set: { status: done } }");
  expect(change("src/routes/tasks/$id.tsx")).toContain("await router.invalidate();");
});

test("an action's help in the content file is its button's tooltip and its dialog's line", () => {
  const help = "Marks the task done for everyone.";
  const file = generate("finish", "{ on: Task, when: { status: open }, set: { status: done } }", {
    ...emptyContent(),
    actions: { finish: { help } },
  });
  expect(file("src/routes/tasks/$id.tsx")).toContain(`help="${help}"`);
  expect(
    generate("finish", "{ on: Task, set: { status: done } }")("src/routes/tasks/$id.tsx"),
  ).not.toContain("help=");
});

test("a copy run by Ask or through the API answers with the new record, read by the id the copy gives", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Tasks }\nmodels:\n  Task:\n    fields: { title: string!, status: open | done }\nactions:\n  duplicate: { on: Task, copy: { status: open } }\npages:\n  tasks: { crud: Task, actions: [duplicate] }\n  team: { users: manage }\n",
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nassistant: { for: signed-in, may: change }\napi: { models: [Task], actions: [duplicate] }\n",
    },
    ir,
  ).auth as AuthIR;
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  const file = (path: string) => files.find((f) => f.path === path)?.content ?? "";
  expect(file("src/generated/ask.server.ts")).toContain(
    "((row) => (row ? taskToApi(row) : { done: true, readable: false }))((await KINDS.Task.data.get(keyed(viewer), await runDuplicate(keyed(viewer), row.id))) as Record<string, any> | undefined)",
  );
  const route = file("src/routes/api/v1/tasks/$id.actions.$action.ts");
  expect(route).toContain(
    "((row) => (row ? taskToApi(row) : { done: true, readable: false }))((await taskData.get(viewer, await runDuplicate(viewer, id))) as Record<string, any> | undefined)",
  );
  expect(route).toContain('import { taskData } from "#/generated/task.server";');
});

test("a standard action writes only the fields it sets, and frees only those from their locks", () => {
  const close = generate("close", "{ on: Task, set: { status: done } }");
  const server = close("src/generated/actions/close.server.ts");
  expect(server).toContain(
    'values: taskSettable.partial().parse({\n      status: "done",\n    }),',
  );
  expect(server).not.toContain("...row,");
  expect(server).toContain(
    'return taskData.update(viewer, id, one.values, "close", ["status"], (tx) => {',
  );
});

test("an action and a copy refuse a record changed since they read it: the check and the plan were worked out on it", () => {
  const close = generate("close", "{ on: Task, set: { status: done } }");
  const server = close("src/generated/actions/close.server.ts");
  // Read as stored before the page's read, compared in the write's own transaction.
  expect(server).toContain("const seen = db.select()");
  expect(server.indexOf("const seen = db.select()")).toBeLessThan(
    server.indexOf("await taskData.get(viewer, id)"),
  );
  expect(server).toContain(
    "    guard?.(tx);\n    const now = tx.select().from(schema.tasks).where(eq(schema.tasks.id, id)).get();\n    if (now) unchanged(now, seen);",
  );
  // Changed and changed back is a change: its time of change is compared too.
  expect(server).toContain(
    "at(now) !== at(seen) || changedFields(now, seen, Object.keys(now)).length > 0",
  );
  // Run on several: each record against what was read of it.
  expect(server).toContain("plans.push({ ...plan(viewer, row), seen });");
  const copy = generate("again", "{ on: Task, copy: {} }")("src/generated/actions/again.server.ts");
  expect(copy).toContain("unchanged(now, seen);");
  expect(copy).toContain('import { eq } from "drizzle-orm";');
});

test("the fields freed from their locks are the set's columns, an asked one too (T2938)", () => {
  const assign = generate("assign", "{ on: Task, set: { status: done, title: } }");
  const server = assign("src/generated/actions/assign.server.ts");
  expect(server).toContain('"assign", ["status","title"], (tx) => {');
});

test("an action sets what a form cannot: a field the app fills", () => {
  const confirm = generate(
    "confirm",
    "{ on: Task, set: { status: done } }",
    undefined,
    "status: { type: open | done, by: app }",
  );
  const schema = confirm("src/generated/task.schema.ts");
  // The form's schema leaves the app's field out; the settable one keeps it for the action.
  expect(schema).toContain("export const taskSettable = createInsertSchema(schema.tasks, {");
  expect(schema).toContain(".partial({ status: true });");
  expect(schema).toContain("export const taskSchema = taskSettable.omit({ status: true });");
  expect(schema).toContain("export type TaskSettable = z.output<typeof taskSettable>;");
  const server = confirm("src/generated/actions/confirm.server.ts");
  expect(server).toContain(
    'values: taskSettable.partial().parse({\n      status: "done",\n    }),',
  );
  expect(confirm("src/generated/task.server.ts")).toContain(
    'values: Partial<TaskSettable> | ((before: typeof schema.tasks.$inferSelect) => Partial<TaskSettable>), what = "changed"',
  );
  // A record an action adds may get the app's fields too.
  const noted = generate(
    "addNote",
    "{ on: Task, add: { Note: { body: Noted, kind: system } } }",
    undefined,
    "status: open | done\n      notes: Note[]\n  Note:\n    fields:\n      body: text!\n      kind: { type: user | system, by: app }\n      task: Task!",
  );
  expect(noted("src/generated/actions/add-note.server.ts")).toContain(
    "added0: noteSettable.parse({",
  );
  // Without a field the app fills, the two schemas are one.
  expect(
    generate("close", "{ on: Task, set: { status: done } }")("src/generated/task.schema.ts"),
  ).toContain("export const taskSchema = taskSettable;");
});

test("a form's change needs write on the record; an action checked its own access", () => {
  const close = generate("close", "{ on: Task, set: { status: done } }");
  const data = close("src/generated/task.server.ts");
  expect(data).toContain('if (what === "changed") check(taskAccess.write, viewer, row.ownerId);');
});

test("a standard action asks for app-filled values with the same field validators", () => {
  const file = generate(
    "followUp",
    "{ on: Task, set: { dueOn: , status: , amount: , memo: , assignee: , title: } }",
    undefined,
    `dueOn: { type: date!, by: app }
      status: { type: open | done, by: app }
      amount: { type: int, min: 1, max: 9, by: app }
      memo: { type: text, min: 2, max: 10, by: app }
      assignee: { type: User, by: app }`,
  );
  const action = file("src/generated/actions/follow-up.ts");
  expect(action).toContain('import { taskSettable, taskSchema } from "#/generated/task.schema"');
  expect(action).toContain('"dueOn": taskSettable.shape.dueOn.nonoptional(),');
  expect(action).toContain('"status": taskSettable.shape.status.nonoptional(),');
  for (const field of ["amount", "memo", "assigneeId"]) {
    expect(action).toContain(`"${field}": taskSettable.shape.${field},`);
  }
  expect(action).toContain('"title": taskSchema.shape.title,');
  expect(action).toContain('byApp: false, text: "models.Task.fields.assignee.label"');
  // The people only for who may change everyone's tasks (T3261).
  expect(action).toContain('"assigneeId": await taskUserOptions()');
  expect(action).toContain('import { taskUserOptions } from "#/generated/task";');
  const schema = file("src/generated/task.schema.ts");
  expect(schema).toContain("amount: (s) => s.min(1).max(9),");
  expect(schema).toContain(
    ".omit({ dueOn: true, status: true, amount: true, memo: true, assigneeId: true })",
  );
});

test("an action that says who runs it is a person's: its rule says so, however it names them", () => {
  const rule = (action: string) =>
    /export const act_access: Rule = (.*);/.exec(
      generate("act", action, emptyContent(), "assignee: User")("src/generated/actions/act.ts"),
    )?.[1];
  for (const action of [
    "{ on: Task, when: { assignee: ME() }, set: { title: Mine } }",
    "{ on: Task, when: { assignee: not ME() }, set: { title: Theirs } }",
    "{ on: Task, set: { assignee: ME() } }",
    "{ on: Task, copy: { assignee: ME() } }",
  ])
    expect(rule(action), action).toContain("person: true");
  expect(rule("{ on: Task, when: { assignee: any }, set: { assignee: } }")).not.toContain("person");
});

test("an action's condition on a reference reads the stored key and the viewer: not ME() is anyone's but theirs, or nobody's", () => {
  const take = generate(
    "assignToMe",
    "{ on: Task, when: { assignee: not ME() }, set: { assignee: ME() } }",
    emptyContent(),
    "assignee: User",
  );
  const module = take("src/generated/actions/assign-to-me.ts");
  expect(module).toContain(
    "export function assignToMe_fits(row: { assigneeId?: unknown }, viewer: { id: string } | null): boolean {\n  return (viewer == null || row.assigneeId !== viewer.id);\n}",
  );
  expect(take("src/generated/actions/assign-to-me.server.ts")).toContain(
    "assignToMe_fits(row, viewer)",
  );
  expect(take("src/routes/tasks/$id.tsx")).toContain("assignToMe_fits(row, viewer)");
  // Ask proposing the action checks the condition with the viewer too.
  const asked = generate(
    "assignToMe",
    "{ on: Task, when: { assignee: not ME() }, set: { assignee: ME() } }",
    emptyContent(),
    "assignee: User",
    "assistant: { for: signed-in, may: change }\n",
  )("src/generated/ask.server.ts");
  expect(asked).toContain(
    "fits: assignToMe_fits as (row: never, viewer: { id: string } | null) => boolean",
  );
  expect(asked).toContain("run.fits(row as never, viewer)");
  const release = generate(
    "release",
    "{ on: Task, when: { assignee: ME() }, set: { assignee: } }",
    emptyContent(),
    "assignee: User",
  );
  expect(release("src/generated/actions/release.ts")).toContain(
    "return viewer != null && row.assigneeId === viewer.id;",
  );
  const plain = generate("finish", "{ on: Task, when: { status: open }, set: { status: done } }");
  expect(plain("src/generated/actions/finish.ts")).toContain(
    'finish_fits(row: { status?: unknown }, _viewer: { id: string } | null): boolean {\n  return row.status === "open";',
  );
});

test("an action's own writes pass the record's checks: its change, the records it adds, a copy (A 153)", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Classes }
models:
  Session:
    fields:
      title: string!
      places: int = 10
      status: open | closed
      bookings: Booking[]
  Booking:
    fields:
      session: Session!
    capacity: { per: session, max: session.places }
actions:
  close: { on: Session, set: { status: closed }, add: { Booking: {} } }
  again: { on: Session, copy: { status: open }, with: [bookings] }
pages:
  sessions: { crud: Session, actions: [close, again] }
`,
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\n",
    },
    ir,
  ).auth as AuthIR;
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  const file = (path: string) => files.find((f) => f.path === path)?.content ?? "";
  const close = file("src/generated/actions/close.server.ts");
  // The change is checked as update() checks one, the added booking as create() checks one (the
  // session's places, a capacity no action may overfill), each in the action's transaction.
  expect(close).toContain("const checked = sessionData.checkUpdate(tx, viewer, ");
  expect(close).toContain(".set(checked)");
  expect(close).toContain("...bookingData.checkCreate(tx, viewer, one.added0)");
  expect(close).toContain(
    'import { bookingAccess, bookingData } from "#/generated/booking.server";',
  );
  expect(file("src/generated/actions/again.server.ts")).toContain(
    "...sessionData.checkCreate(tx, viewer, values)",
  );
  // Each booking copied is checked as read: still there, still on this session, unchanged since.
  const again = file("src/generated/actions/again.server.ts");
  expect(again).toContain(
    "const seenbookings = db.select().from(schema.bookings).where(eq(schema.bookings.sessionId, id)).all();",
  );
  expect(again).toContain(
    "if (!was || !still || still.sessionId !== id) unchanged({}, undefined);",
  );
  expect(again).toContain("else unchanged(still, was);");
  // The checks are written once, in the data modules, and create() and update() call them.
  const session = file("src/generated/session.server.ts");
  expect(session).toContain(
    "const checked = sessionData.checkUpdate(tx, viewer, id, updated, before",
  );
  const booking = file("src/generated/booking.server.ts");
  expect(booking).toContain("values = bookingData.checkCreate(tx, viewer, values);");
  expect(booking.match(/throw new Conflict\("full"\)/g)).toHaveLength(2);
});

test("a form's change or delete is refused when the record changed since the page showed it", () => {
  const file = generate("finish", "{ on: Task, set: { status: done } }");
  const data = file("src/generated/task.server.ts");
  expect(data).toContain("guard?: (tx: Tx) => void, seen?: number)");
  expect(data).toContain("together = false, seen?: number)");
  expect(
    data.match(/updatedAt\.getTime\(\) !== seen\) throw new BadInput\(w\.changedSinceShown\)/g),
  ).toHaveLength(2);
  const fns = file("src/generated/task.ts");
  expect(fns).toContain("seen: z.number().optional()");
  const page = file("src/routes/tasks/$id.tsx");
  expect(page).toContain("values, seen: new Date(row.updatedAt).getTime() } })");
  expect(page).toContain("together, seen: new Date(row.updatedAt).getTime() } })");
});

test("a single record's form starts again from the record when the record is read again", () => {
  const file = generate("finish", "{ on: Task, set: { status: done } }");
  expect(file("src/routes/tasks/$id.tsx")).toContain(
    "key={`${row.id}-${new Date(row.updatedAt).getTime()}`}",
  );
});

test("a record page holds Save and Delete while its row is still being fetched (a copy loaded on hover can be older)", () => {
  const page = generate(
    "duplicate",
    "{ on: Task, copy: { status: open } }",
  )("src/routes/tasks/$id.tsx");
  expect(page).toContain("m.routeId === Route.id && Boolean(m.isFetching)");
  expect(page).toContain("hold={fetching}");
});

// A field an action asks for is free of the record's lock in that action (T2938): its dialog
// offers it and its write takes it; a locked field it does not name stays locked.
test("a locked field an action asks for is offered in its dialog and freed in its write, no other", () => {
  const postpone = generate(
    "postpone",
    "{ on: Task, when: { status: done }, set: { dueOn: } }",
    emptyContent(),
    "status: open | done\n      dueOn: { type: date, locked: { status: done } }\n      note: { type: text, locked: { status: done } }",
  );
  const server = postpone("src/generated/actions/postpone.server.ts");
  expect(server).toContain('"postpone", ["dueOn"]');
  expect(server).not.toContain('"note"]');
  const dialog = postpone("src/generated/actions/postpone.ts");
  expect(dialog).toMatch(/f\.name === "dueOn"\)\.map\(\(f\) => \(\{ \.\.\.f, locked: undefined, /);
  // The record's own write keeps the lock on what the action frees nothing for.
  expect(postpone("src/generated/task.server.ts")).toContain('!frees.includes("note")');
});

const app = (spec: string, roles = "") => {
  const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\n${roles}`,
    },
    ir,
  ).auth as AuthIR;
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  return (path: string) => files.find((f) => f.path === path)?.content ?? "";
};

test("an action's bulk run and its adds keep the record's owner as an update does: it never passes to the runner (T819)", () => {
  const files = app(`smithable: 0.1
app: { name: Tasks }
models:
  Task:
    ownedBy: member
    fields:
      title: string!
      member: User
      status: open | done
actions:
  close: { on: Task, set: { status: done } }
pages:
  tasks: { crud: Task, actions: [close] }
`);
  const data = files("src/generated/task.server.ts");
  expect(data).toContain(
    "ownedAfter(viewer: Viewer | null, given: Partial<TaskSettable>, current: typeof schema.tasks.$inferSelect): Partial<TaskSettable>",
  );
  expect(data).toContain("taskData.ownedAfter(viewer, given, current)");
  expect(files("src/generated/actions/close.server.ts")).toContain(
    "taskData.checkUpdate(tx, viewer, p.id, taskData.ownedAfter(viewer, p.values, before)",
  );
});

const sheets = (actions: string, owner = "worker: User", ownedBy = "worker", roles = "") =>
  app(
    `smithable: 0.1
app: { name: Shifts }
models:
  Sheet:
    ownedBy: ${ownedBy}
    fields:
      title: string!
      ${owner}
      second: email
      notes: Note[]
  Note:
    ownedBy: author
    fields:
      text: string!
      author: User
      sheet: Sheet!
actions:
  run: { on: Sheet, ${actions} }
pages:
  sheets: { crud: Sheet, actions: [run] }
`,
    roles,
  );

test("an action says how it names whose record it is, and its update and its bulk run hold to that (T5810)", () => {
  const says = (actions: string, owner?: string, ownedBy?: string) => {
    const files = sheets(actions, owner, ownedBy);
    const server = files("src/generated/actions/run.server.ts");
    return [
      /ownedAfter\(viewer, p\.values, before(.*?)\)/.exec(server)?.[1],
      /if \(now\) unchanged\(now, seen\);\n {2}\}(.*)\);/.exec(server)?.[1],
      files("src/generated/sheet.server.ts").includes('named?: "given" | "asked"'),
    ];
  };
  expect(says("set: { worker: ME() }")).toEqual([', "given"', ', undefined, "given"', true]);
  expect(says("set: { worker: }")).toEqual([', "asked"', ', undefined, "asked"', true]);
  const email = ["email: email", "email"] as const;
  expect(says("set: { email: a@example.com }", ...email)[0]).toBe(', "given"');
  // A formula reads what a person may have written.
  expect(says("set: { email: (second) }", ...email)[0]).toBe(', "asked"');
  // One that leaves the owner alone, and its data module, are as they were.
  expect(says('set: { title: "x" }')).toEqual(["", "", false]);
});

test("a record an action adds or copies is refused an owner it would not get (T5810)", () => {
  const server = (actions: string, owner?: string, ownedBy?: string) =>
    sheets(actions, owner, ownedBy)("src/generated/actions/run.server.ts");
  const check = (code: string) => /^ +ownerAsked\((.*)\);$/m.exec(code)?.[1];
  expect(check(server('add: { Note: { text: "n", author: } }'))).toBe(
    'one.added0.authorId, noteData.ownerFor(viewer, one.added0.authorId), "Author"',
  );
  expect(check(server("copy: { worker: }"))).toBe(
    'values.workerId, sheetData.ownerFor(viewer, values.workerId), "Worker"',
  );
  // ME() is what they get anyway, and an address written in the spec is what the copy gets.
  expect(server('add: { Note: { text: "n", author: ME() } }')).not.toContain("ownerAsked");
  const archived = server("copy: { email: Archive@example.com }", "email: email", "email");
  expect(archived).not.toContain("ownerAsked");
  expect(archived).toContain(', email: "archive@example.com"');
});

test("the app's access tests follow whose record it is after an action (T5810)", () => {
  const tests = (actions: string, owner?: string, ownedBy?: string) => {
    const roles =
      "defaultRole: member\nroles:\n  admin: all\n  member: { actions: all, pages: all }\n";
    const code = sheets(actions, owner, ownedBy, roles)("src/generated/access.test.ts");
    const from = code.indexOf('describe("the run action"');
    return [...code.slice(from).matchAll(/^ {2}test\("([^"]*)"/gm)].map((m) => m[1]);
  };
  expect(tests("set: { worker: ME() }")).toContain(
    "run by member, the record is theirs, as the action says",
  );
  const asked = tests("set: { worker: }");
  expect(asked).toContain("run by member, the record stays its owner's");
  expect(asked).toContain("run by member, whose record it is cannot be asked for");
  // Worked out by a formula, it is the formula that decides: only who may choose is tried.
  const worked = tests("set: { email: (second) }", "email: email", "email");
  expect(worked).toContain("admin");
  expect(worked).not.toContain("member");
  expect(tests("set: { email: a@example.com }", "email: email", "email")).toContain("member");
});

test("the owner an action asks for is chosen from the list the form chooses from (T5810)", () => {
  const files = sheets("set: { worker: }");
  const action = files("src/generated/actions/run.ts");
  expect(action).toContain('"workerId": await sheetOwnerOptions()');
  expect(files("src/generated/sheet.ts")).toContain("export const sheetOwnerOptions");
});

test("a split moves each record through that record's own change checks, and its undo too", () => {
  const files = app(`smithable: 0.1
app: { name: Shop }
models:
  Order:
    trash: true
    fields:
      customer: string!
      lines: Line[]
  Line:
    fields:
      item: string!
      order: Order
actions:
  splitOrder: { split: Order, move: lines, copy: [customer] }
pages:
  orders: { crud: Order, actions: [splitOrder] }
`);
  const server = files("src/generated/actions/split-order.server.ts");
  expect(server.match(/lineData\.checkUpdate\(tx, viewer, c\.id, \{ orderId: /g)).toHaveLength(2);
  expect(server).not.toMatch(/\.set\(\{ orderId: /);
});

test("a split loads each record first when a check of it reads a formula", () => {
  const files = app(`smithable: 0.1
app: { name: Shop }
models:
  Order:
    trash: true
    fields:
      customer: string!
      lines: Line[]
  Line:
    fields:
      quantity: int!
      price: money!
      big: { type: bool, formula: quantity > 10 }
      item: { type: string!, locked: { big: true } }
      order: Order
actions:
  splitOrder: { split: Order, move: lines, copy: [customer] }
pages:
  orders: { crud: Order, actions: [splitOrder] }
`);
  const server = files("src/generated/actions/split-order.server.ts");
  expect(
    server.match(/await lineData\.get\(viewer, c\); if \(!row\) throw new AccessDenied/g),
  ).toHaveLength(2);
  expect(server.match(/c, loaded\.get\(c\.id\)[,)]/g)).toHaveLength(2);
  expect(server).not.toContain("c as Record<string, unknown>");
});

test("a locked field an action asks for only because its change makes it required stays locked (T2938)", () => {
  const close = generate(
    "close",
    "{ on: Task, when: { status: open }, set: { status: done } }",
    emptyContent(),
    "status: open | done\n      note: { type: text, required: { status: done }, locked: { status: open } }",
  );
  const server = close("src/generated/actions/close.server.ts");
  expect(server).toContain('"close", ["status"]');
  expect(close("src/generated/actions/close.ts")).toContain('f.name === "note"');
  expect(close("src/generated/actions/close.ts")).not.toContain("locked: undefined");
});

test("an action neither audits nor unlocks an ignored sequence number", () => {
  const close = (set: string) =>
    generate(
      "close",
      `{ on: Task, set: { ${set} } }`,
      emptyContent(),
      "number: { type: int!, sequence: true }\n      status: open | done\n      note: { type: text, locked: { status: done } }",
    )("src/generated/actions/close.server.ts");
  const mixed = close("number: 5, status: done");
  expect(mixed).toContain('record: changed.id, fields: ["status"]');
  expect(mixed).toContain('one.values, "close", ["status"]');
  expect(mixed).toContain('before, "close", ["status"]');
  const only = close("number: 5");
  expect(only).toContain("record: changed.id, fields: []");
  expect(only).toContain('one.values, "close", []');
  expect(only).toContain("{ updatedAt: new Date(), ...taskData.checkUpdate(");
});

test("an action that only adds a record still has something to save on its own", () => {
  const change = (spec: string) =>
    /const checked = (.*)/.exec(
      generate(
        "finish",
        spec,
        emptyContent(),
        "status: open | done\n      note: text\n  Remark:\n    fields:\n      task: Task!",
      )("src/generated/actions/finish.server.ts"),
    )?.[1];
  const added = "{ updatedAt: new Date(), ...taskData.checkUpdate(";
  expect(change("{ on: Task, add: { Remark: {} } }")).toContain(added);
  expect(change("{ on: Task, set: { note: }, add: { Remark: {} } }")).toContain(added);
  expect(change("{ on: Task, set: { status: done }, add: { Remark: {} } }")).toMatch(
    /^taskData\.checkUpdate\(/,
  );
});

// T3261: the people a User field can hold go only to a role that may change everyone's records;
// a customer gets none from the server, as page, filter, form or action input.
test("a role that may not change everyone's records gets no names for a User field", () => {
  const file = generate(
    "assign",
    "{ on: Task, set: { assignee: } }",
    undefined,
    "assignee: User",
    `roles:\n  staff: { pages: all, create: all, write: all, actions: all }\n  customer: { pages: all, create: [Task], actions: [assign] }\ndefaultRole: customer\n`,
  );
  const data = file("src/generated/task.server.ts");
  expect(data).toContain(
    "return allows(taskAccess.write, viewer) && !!(viewer?.system || viewer?.proven) ? userChoices(viewer) : null;",
  );
  expect(file("src/generated/task.ts")).toContain(
    "export const taskUserOptions = createServerFn().handler(async () => taskData.people(await currentViewer()));",
  );
  expect(file("src/generated/actions/assign.ts")).toContain(
    '"assigneeId": await taskUserOptions()',
  );
  const test = file("src/generated/access.test.ts");
  expect(test).toContain('expect(taskData.people(signedIn("customer"))).toBeNull();');
  expect(test).toContain(
    'expect(taskData.people(signedIn("staff"))?.map((p) => p.value)).toContain(stranger.id);',
  );
  expect(test).toContain("expect(taskData.people(null)).toBeNull();");
  expect(file("src/generated/users.ts")).toBe("");
});

// T5675: the save goes by that rule too; the test app custom-code runs it (whose.test.ts).
test("a person is saved by the rule that says who is given the people", () => {
  const app = (fields: string, action = "{ on: Task, set: { assignee: } }") =>
    generate(
      "assign",
      action,
      undefined,
      fields,
      `roles:\n  staff: { pages: all, create: all, write: all, actions: all }\n  customer: { pages: all, create: [Task], actions: [assign] }\ndefaultRole: customer\n`,
    );
  const file = app("assignee: User\n      by: { type: User, default: ME() }");
  const data = file("src/generated/task.server.ts");
  expect(data).toContain("personKept(values, PEOPLE, before, { byId: personOf(viewer) });");
  // A new record's before it is made, a form's change against the record as it is then.
  expect(data).toContain("if (viewer) taskData.checkPeople(viewer, values);");
  expect(data).toContain('if (what === "changed") taskData.checkPeople(viewer, given, before);');
  const asked = 'taskData.checkPeople(viewer, { assigneeId: asked["assigneeId"] }, row);';
  expect(file("src/generated/actions/assign.server.ts").split(asked)).toHaveLength(3);
  // The app's own choice asks nothing, and a model that names nobody has no check.
  const own = app("assignee: User", "{ on: Task, set: { assignee: ME() } }");
  expect(own("src/generated/actions/assign.server.ts")).not.toContain("checkPeople");
  const none = app("size: int", "{ on: Task, set: { size: 1 } }");
  expect(none("src/generated/task.server.ts")).not.toContain("checkPeople");
});

// A form's own model may give both a reference's choices and the people: one import holds both.
test("a form that refers to its own model and to a person imports both choices", () => {
  const file = generate(
    "close",
    "{ on: Task, set: { status: done } }",
    undefined,
    "status: open | done\n      parent: Task\n      assignee: User",
  );
  const form = file("src/routes/tasks/new.tsx");
  expect(form).toContain('import { taskFormOptions, taskUserOptions } from "#/generated/task";');
  expect(form).toContain("parentId: await taskFormOptions(), assigneeId: await taskUserOptions()");
});

test("a copy has what it names of the fields the app fills, and starts the others afresh", () => {
  const copy = (copies: string, by = ", by: app") =>
    generate(
      "again",
      `{ on: Task, copy: ${copies} }`,
      emptyContent(),
      `status: { type: open | done${by} }\n      doneAt: { type: datetime${by} }`,
    )("src/generated/actions/again.server.ts");
  // The form's schema would drop the status without a word; doneAt is the original's own.
  const named = copy("{ status: done }");
  expect(named).toMatch(/taskSettable\.parse\(\{\s*title: row\.title,\s*status: "done",\s*\}\)/);
  expect(named).not.toContain("taskSchema");
  // Nothing of the app's named: as the form's schema has it.
  expect(copy("{}")).toContain("taskSchema.parse({");
  expect(copy("{}")).not.toContain("taskSettable");
  expect(copy("{ status: done }", "")).toMatch(/taskSchema\.parse\(\{\s*title: row\.title, doneAt/);
});

test("a copy starts without every kind of uploaded file, and so do its lists' records", () => {
  const { ir, diagnostics } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Jobs }
models:
  Job:
    fields: { title: string!, cover: picture, photos: pictures, drawing: file, papers: files, memo: sound, parts: "Part[]" }
  Part:
    fields: { job: Job!, name: string!, picture: picture, sheet: file, sheets: files, note: sound }
actions:
  again: { on: Job, copy: {}, with: [parts] }
pages:
  jobs: { crud: Job, actions: [again] }
`,
  });
  expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const { auth } = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\n",
    },
    ir as SpecIR,
  );
  const code = generateApp(ir as SpecIR, {
    smithableVersion: "0.0.0",
    auth: auth as AuthIR,
    content: emptyContent(),
  }).find((f) => f.path === "src/generated/actions/again.server.ts")?.content;
  expect(code).toMatch(/jobSchema\.parse\(\{\s*title: row\.title,\s*\}\)/);
  expect(code).toMatch(/partSchema\.parse\(\{ name: item\.name, jobId: 0 \}\)/);
});

test("a date or a choice a formula leaves empty is stored as none; one that is never empty, or required, is as it was (T6143)", () => {
  const files = app(`smithable: 0.1
app: { name: Cards }
models:
  Card:
    fields:
      name: string!
      due: datetime
      start: datetime!
      day: date
      first: date!
      a: datetime
      b: datetime
      c: datetime
      d: datetime
      e: date
      f: date
      g: date
      h: datetime!
      i: datetime
      j: date
      tone: { type: warm | plain, default: none }
      k: { type: warm | plain, default: none }
      l: warm | plain
      m: url
      notes: Note[]
  Note:
    fields: { card: Card!, at: datetime, on: date }
actions:
  fill:
    on: Card
    set:
      a: (due)
      b: (start)
      c: (day)
      d: NOW()
      e: 'DATEADD((day), 1, "month")'
      f: 'DATEADD(TODAY(), 14, "day")'
      g: 'IF(name = "x", (first), (day))'
      h: (due)
      i: LAST(notes.at)
      j: FIRST(notes.on)
      k: (tone)
      l: 'IF(name = "x", "warm", "plain")'
      m: 'IF(name = "x", "https://x.example", "https://y.example")'
pages:
  cards: { crud: Card, actions: [fill] }
`);
  const code = files("src/generated/actions/fill.server.ts");
  const given = (field: string) => code.match(new RegExp(`^ +${field}: (.*),$`, "m"))?.[1];
  expect(given("a")).toBe("F.t(row.due) ? new Date(F.t(row.due)) : null");
  expect(given("b")).toBe("new Date(row.start)");
  expect(given("c")).toBe("F.d(row.day) ? new Date(F.d(row.day)) : null");
  expect(given("d")).toBe("new Date(F.NOW())");
  // A day may be moved past the calendar, which gives no value; today by a few days may not.
  expect(given("e")).toBe('F.t(F.value(() => F.DATEADD(F.d(row.day), 1, "month"))) || null');
  expect(given("f")).toBe('F.DATEADD(F.TODAY(), 14, "day")');
  expect(given("g")).toMatch(/^F\.t\(\(.* \? F\.d\(row\.first\) : F\.d\(row\.day\)\)\) \|\| null$/);
  // Required: an empty text is no date, so the field's check refuses it.
  expect(given("h")).toBe("new Date(F.t(row.due))");
  expect(given("i")).toMatch(/^F\.t\(.*F\.LAST.*\) \? new Date\(.*\) : null$/);
  expect(given("k")).toBe("F.t(row.tone) || null");
  // Never empty: as it was.
  expect(given("l")).toMatch(/ \? "warm" : "plain"\)$/);
  expect(given("m")).toMatch(/ \? "https:\/\/x\.example" : "https:\/\/y\.example"\)$/);
  expect(given("j")).toMatch(/^F\.t\(.*F\.FIRST.*\) \|\| null$/);
});

test("an address a formula leaves empty is stored as none, in a change, an added record and a copy; a required one is still checked (T5811)", () => {
  const files = app(`smithable: 0.1
app: { name: Cards }
models:
  Card:
    fields:
      name: string!
      second: email
      reply: email
      main: email!
      site: url
      tel: phone
      note: string
      notes: Note[]
  Note:
    fields: { card: Card!, to: email, text: string }
actions:
  useSecond:
    on: Card
    set: { reply: (second), site: 'IF(name = "x", "https://x.example", "")', tel: (tel), note: (note) }
    add: { Note: { to: (second), text: (note) } }
  toSecond: { on: Card, set: { main: (second) } }
  again: { on: Card, copy: { reply: (second) } }
pages:
  cards: { crud: Card, actions: [useSecond, toSecond, again] }
`);
  const change = files("src/generated/actions/use-second.server.ts");
  expect(change).toContain("reply: F.t(row.second) || null,");
  // A call around the choice: TypeScript refuses an `||` after a text it can see is never empty.
  expect(change).toMatch(/site: F\.t\(\(.* \? "https:\/\/x\.example" : ""\)\) \|\| null,/);
  expect(change).toContain("tel: F.t(row.tel) || null,");
  expect(change).toContain("to: F.t(row.second) || null,");
  // Required, or no address: as it was.
  expect(files("src/generated/actions/to-second.server.ts")).toContain("main: F.t(row.second),");
  expect(change).toContain("note: F.t(row.note),");
  expect(files("src/generated/actions/again.server.ts")).toContain(
    "reply: F.t(row.second) || null,",
  );
});
