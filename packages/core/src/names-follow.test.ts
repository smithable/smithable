// What names something in another place follows it when it is renamed or removed (operation.ts,
// Effect): over the example apps, and each place on its own.
import { expect, test } from "vitest";
import { applyOperation, type ProjectFiles } from "./apply.js";
import { validateAuth } from "./auth.js";
import { validateSpec } from "./spec.js";

const raw = import.meta.glob("../../../examples/*/smithable*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const apps = Object.keys(raw)
  .filter((path) => path.endsWith("/smithable.yml"))
  .map((path) => path.replace(/yml$/, ""));
const project = (app: string): ProjectFiles => {
  const files: ProjectFiles = { spec: raw[`${app}yml`] as string };
  for (const key of ["ux", "content", "auth", "context"] as const) {
    const text = raw[`${app}${key}.yml`];
    if (text) files[key] = text;
  }
  return files;
};
const irOf = (spec: string) => {
  const { ir } = validateSpec({ path: "smithable.yml", text: spec });
  if (!ir) throw new Error("not valid");
  return ir;
};
/** The files after the operation, which must be taken; every operation checks them whole. */
const after = (files: ProjectFiles, op: string, args: Record<string, unknown>) => {
  const result = applyOperation(files, op, args);
  if (!result.ok)
    throw new Error([result.message, ...result.diagnostics.map((d) => d.message)].join("\n"));
  return result.files;
};

test("every message of the example apps can be removed, and takes its texts with it", () => {
  let removed = 0;
  for (const app of apps) {
    const files = project(app);
    for (const { name } of irOf(files.spec).outgoing) {
      const { content = "" } = after(files, "removeOutgoing", { outgoing: name });
      removed++;
      expect(content, `${app} ${name}`).not.toMatch(new RegExp(`^  ${name}:`, "m"));
    }
  }
  expect(removed).toBeGreaterThan(15);
}, 120_000);

test("a field of the example apps that something names elsewhere is renamed there too", () => {
  // The fields named where a rename used to stop: a landing section's filters, a question, a
  // default worked out from another date, an order page's parts, a list filter's way of picking.
  const named = [
    ["marketplace", "Item", "category"],
    ["painter", "Job", "surface"],
    ["painter", "Job", "setting"],
    ["ultra", "Session", "topic"],
    ["invoicing", "Client", "email"],
    ["invoicing", "Invoice", "number"],
    ["invoicing", "Invoice", "client"],
    ["invoicing", "Invoice", "total"],
    ["invoicing", "Invoice", "issuedOn"],
    ["ultra", "RepairKit", "price"],
    ["ultra", "RepairKit", "available"],
    ["ultra", "KitLine", "quantity"],
    ["ultra", "Appointment", "bench"],
  ] as const;
  for (const [name, model, from] of named) {
    const files = project(`../../../examples/${name}/smithable.`);
    const there = after(files, "renameField", { model, from, to: `${from}Two` });
    // And back: the same files, so nothing was left under the other name.
    const back = after(there, "renameField", { model, from: `${from}Two`, to: from });
    expect(irOf(back.spec), `${name} ${model}.${from}`).toEqual(irOf(files.spec));
  }
}, 120_000);

const small: ProjectFiles = {
  spec: `smithable: 0.1
app: { name: Small }
models:
  Client:
    fields: { name: string!, kind: private | company }
  Job:
    fields:
      title: string!
      client: Client
      start: date
      due: date = DATEADD(start, 7, "day")
      status: open | closed
actions:
  close: { on: Job, set: { status: closed }, confirm: true }
outgoing:
  jobMade: { when: Job created, to: mail, recipient: admin }
  jobChanged: { when: Job changed, to: mail, recipient: admin }
pages:
  jobs: { crud: Job, filters: [client, status, client.kind] }
  clients: { crud: Client }
`,
  auth: `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: shared
roles: { admin: all, member: { pages: all, create: all } }
defaultRole: member
admins: [ann@example.invalid]
`,
  content: `smithableContent: 0.1
actions:
  close: { confirm: "Close {title} for {client.name}?" }
outgoing:
  jobMade: { subject: "{client.name} asks", text: "Due { due }" }
  jobChanged: { subject: "It was {before.status}" }
`,
  ux: `smithableUx: 0.1
pages:
  jobs: { filters: { shown: [client.kind, status], pick: { client: search } } }
`,
  translations: {
    sv: `smithableContent: 0.1
outgoing:
  jobMade: { subject: "{client.name} frågar" }
`,
  },
};

test("a renamed reference and its record's field follow in texts, a language's too, and in the filters", () => {
  const files = after(small, "renameField", { model: "Job", from: "client", to: "customer" });
  expect(files.content).toContain("Close {title} for {customer.name}?");
  expect(files.content).toContain("{customer.name} asks");
  expect(files.translations?.sv).toContain("{customer.name} frågar");
  expect(files.ux).toContain("shown: [customer.kind, status], pick: { customer: search }");
  const far = after(small, "renameField", { model: "Client", from: "name", to: "called" });
  expect(far.content).toContain("Close {title} for {client.called}?");
  const kind = after(small, "renameField", { model: "Client", from: "kind", to: "sort" });
  expect(kind.spec).toContain("client.sort");
  expect(kind.ux).toContain("client.sort");
  const was = after(small, "renameField", { model: "Job", from: "status", to: "state" });
  expect(was.content).toContain("It was {before.state}");
  // {title} in a question is the record's name, whatever field gives it.
  const titled = after(small, "renameField", { model: "Job", from: "title", to: "what" });
  expect(titled.content).toContain("Close {title} for");
});

test("a default worked out after = in the type follows, and one with its own key", () => {
  const files = after(small, "renameField", { model: "Job", from: "start", to: "begins" });
  expect(files.spec).toContain('due: date = DATEADD(begins, 7, "day")');
  const long = {
    ...small,
    spec: small.spec.replace(
      'due: date = DATEADD(start, 7, "day")',
      "due: { type: date, default: 'DATEADD(start, 7, \"day\")' }",
    ),
  };
  const { spec } = after(long, "renameField", { model: "Job", from: "start", to: "begins" });
  expect(spec).toContain("DATEADD(begins, 7,");
});

test("a field a question names is not removed, in words that say where it is named", () => {
  const removed = applyOperation(small, "removeField", { model: "Client", field: "name" });
  expect(removed).toMatchObject({
    ok: false,
    message: expect.stringContaining(
      'the subject of "jobMade" under outgoing in smithable.content.yml uses {client.name}; change it first.',
    ),
  });
  const quiet = {
    ...small,
    content: `smithableContent: 0.1\nactions:\n  close: { confirm: "Close for {client.name}?" }\n`,
  };
  expect(applyOperation(quiet, "removeField", { model: "Client", field: "name" })).toMatchObject({
    ok: false,
    message: expect.stringContaining('the question of the action "close"'),
  });
});

test("a removed message takes its texts in every language, by its operation and by an edit", () => {
  const own = applyOperation(small, "removeOutgoing", { outgoing: "jobMade" });
  const text = small.spec.replace(/^ {2}jobMade: .*\n/m, "");
  const edited = applyOperation(small, "editSpec", { text });
  for (const result of [own, edited]) {
    if (!result.ok) throw new Error(result.message);
    // It asks nothing: no record goes.
    expect(result).toMatchObject({
      destructive: false,
      effects: [{ kind: "remove-outgoing", outgoing: "jobMade" }],
    });
    expect(result.files.content).not.toContain("jobMade");
    expect(result.files.content).toContain("jobChanged");
    expect(result.files.translations?.sv).not.toContain("jobMade");
  }
});

/** What each role may open and run, by the auth file. */
const grantsOf = (auth: string) =>
  Object.fromEntries(
    (validateAuth({ path: "smithable.auth.yml", text: auth }).auth?.roles ?? []).map((r) => [
      r.name,
      r.grants,
    ]),
  );

test("a page or an action of the example apps goes out of the roles that name it, and out of no more", () => {
  let told = 0;
  for (const app of apps) {
    const files = project(app);
    if (!files.auth) continue;
    const before = grantsOf(files.auth);
    for (const [op, key] of [
      ["removePage", "pages"],
      ["removeAction", "actions"],
    ] as const) {
      const lists = Object.entries(before).flatMap(([role, grants]) => {
        const names = grants === "all" ? undefined : grants[key];
        return Array.isArray(names) ? [{ role, names }] : [];
      });
      for (const name of new Set(lists.flatMap((l) => l.names))) {
        const at = `${app} ${op} ${name}`;
        const result = applyOperation(files, op, { [key.slice(0, -1)]: name });
        if (!result.ok) {
          // Something else may still need it (the page people are invited on), never a role's list.
          for (const d of result.diagnostics)
            expect(d.code, at).not.toBe(`unknown-${key.slice(0, -1)}`);
          continue;
        }
        told++;
        // Each role has what it had but the name that went: nothing is widened.
        const had = lists.filter((l) => l.names.includes(name)).map((l) => l.role);
        const wanted = Object.fromEntries(
          Object.entries(before).map(([role, grants]) => [
            role,
            grants !== "all" && had.includes(role)
              ? { ...grants, [key]: (grants[key] as string[]).filter((x) => x !== name) }
              : grants,
          ]),
        );
        expect(grantsOf(result.files.auth ?? ""), at).toEqual(wanted);
        expect(result.description, at).toContain(`${had.join(", ")} no longer ha`);
      }
    }
  }
  expect(told).toBeGreaterThan(20);
}, 120_000);

test("a removal says which roles lost the page or the action, and when one is left with no page", () => {
  const files: ProjectFiles = {
    spec: small.spec,
    auth: `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: shared
roles:
  admin: all
  office: { pages: [jobs, clients], read: all, actions: [close] }
  desk: { pages: [clients], read: all }
  boss: { pages: all, read: all }
defaultRole: desk
admins: [ann@example.invalid]
`,
  };
  const page = applyOperation(files, "removePage", { page: "clients" });
  if (!page.ok) throw new Error(page.message);
  expect(page.description).toBe(
    "Remove page clients; the roles office, desk no longer have it; the role desk can open no page now",
  );
  // An empty list opens nothing; the key left out would say the same, and "all" is untouched.
  expect(page.files.auth).toContain("desk: { pages: [], read: all }");
  expect(page.files.auth).toContain("office: { pages: [jobs], read: all, actions: [close] }");
  expect(page.files.auth).toContain("boss: { pages: all, read: all }");
  const action = applyOperation(files, "removeAction", { action: "close" });
  if (!action.ok) throw new Error(action.message);
  expect(action.description).toContain("; the role office no longer has it");
  expect(grantsOf(action.files.auth ?? "")).toMatchObject({ office: { actions: [] } });
  // A page of the same name made later is not theirs: a role gets it by being given it.
  const again = after(page.files, "addPage", { page: "clients", model: "Client" });
  expect(again.auth).toContain("desk: { pages: [], read: all }");
});

test("a text whose placeholders are other fields' is left as it is written", () => {
  const files = after(small, "renameField", { model: "Job", from: "title", to: "what" });
  expect(files.content).toContain('text: "Due { due }"');
});
