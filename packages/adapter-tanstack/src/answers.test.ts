import {
  type Allowed,
  type AuthIR,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { explainAnswers } from "./generate/answers.js";
import { generateApp } from "./generate.js";

const spec = `smithable: 0.1
app: { name: Desk }
models:
  Task: { fields: { title: string!, done: bool, papers: files } }
pages:
  tasks: { crud: Task, actions: [finishAll] }
  team: { users: manage }
actions:
  finishAll: { custom: true, input: { prefix: string! }, intent: Finish all matching tasks. }
incoming:
  received: { custom: true, signed: sha256 }
`;
const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
const auth = validateAuth(
  {
    path: "smithable.auth.yml",
    text: `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: shared
roles:
  admin: {}
  staff: { pages: [tasks], create: [Task] }
defaultRole: staff
api: { models: [Task] }
public: { pages: [tasks], read: [Task] }
`,
  },
  ir,
).auth as AuthIR;
const files = generateApp(ir, { auth, smithableVersion: "0.0.0" });
const source = (path: string) => files.find((f) => f.path === path)?.content ?? "";
const json = source(".smithable/answers.json");
interface Entry {
  name: string;
  kind: string;
  methods: string[];
  path: string;
  access: Allowed;
  handler?: string;
  file?: string;
  route?: string;
}

const entries: Entry[] = JSON.parse(json).entries;
// A variable, so that the type check does not follow it into the templates.
const listedPath: string = "../templates/src/kit/listed-answers.ts";
const named = (name: string) => entries.find((e) => e.name === name);

test("an app with a page or a section in code lists its custom actions, shown on a page or not", () => {
  const listed = (pages: string, customPages: string[] = []) => {
    const more = `${spec.replace("incoming:", "  count: { custom: true, intent: Count them. }\n  finish: { on: Task, set: { done: true } }\nincoming:").replace("pages:\n", `pages:\n${pages}`)}`;
    const other = validateSpec({ path: "smithable.yml", text: more }).ir as SpecIR;
    const made = generateApp(other, { auth, smithableVersion: "0.0.0", customPages });
    const text = made.find((f) => f.path === ".smithable/answers.json")?.content ?? "";
    return (JSON.parse(text).entries as Entry[]).filter((e) =>
      e.name.startsWith("function:actions"),
    );
  };
  const names = (...args: Parameters<typeof listed>) => listed(...args).map((e) => e.name);
  // Only what the tasks page shows: nothing else of the app's answers for the others.
  expect(names("")).toEqual(["function:actions.finishAll"]);
  const both = ["function:actions.count", "function:actions.finishAll"];
  const board = "  board: { custom: Board }\n";
  expect(names(board)).toEqual(both);
  expect(names("  more: { crud: Task, sections: { more: { custom: More } } }\n")).toEqual(both);
  expect(names("", ["tasks"])).toEqual(both);
  // Listed is not open: the action's own rule stays.
  expect(listed(board)[0]?.access).toEqual({ public: false, roles: ["admin"], owner: false });
});

test("the two copies agree on pages, file fields, incoming calls and API methods", () => {
  const config = source("vite.config.ts");
  expect(config).toContain('"src/generated/app.answers.json"');
  expect(config).not.toMatch(/^import .*app\.answers|\.smithable\/answers/m);
  expect(source("src/generated/app.answers.json")).toBe(json);
  expect(new Set(entries.map((e) => e.name)).size).toBe(entries.length);
  expect(named("page:tasks")).toMatchObject({
    path: "/tasks",
    source: "pages.tasks",
    access: { public: true },
  });
  expect(named("page:team")).toMatchObject({ access: { public: false, roles: ["admin"] } });
  expect(named("incoming:received")).toMatchObject({
    methods: ["POST"],
    path: "/incoming/received",
    source: "incoming.received",
  });
  expect(named("sign-in:/api/auth/$")?.methods).toEqual(["GET", "POST"]);
  expect(named("file:/files/task/$id/papers/$n")?.access.public).toBe(true);
  expect(named("api:POST /api/v1/tasks")?.access.roles).toEqual(["admin", "staff"]);
  expect(named("api:DELETE /api/v1/tasks/$id")?.access.roles).toEqual(["admin"]);
  expect(
    entries
      .filter((e) => e.kind === "function")
      .every((e) => /^\/_serverFn\/[a-f0-9]{64}$/.test(e.path)),
  ).toBe(true);
});

test("a batch action takes a text input and has its own function and role rule", () => {
  const action = named("function:actions.finishAll");
  expect(action).toMatchObject({
    methods: ["POST"],
    handler: "finishAll_action",
    access: { roles: ["admin"], public: false },
  });
  expect(source("src/generated/actions/finish-all.ts")).toContain(".validator(finishAll_input)");
  expect(source("src/generated/actions/finish-all.server.ts")).toContain(
    "check(finishAll_access, viewer)",
  );
  const explanation = explainAnswers(files, auth);
  const [visitors, people] = explanation.split("Role admin\n");
  const [administrator, staff] = (people ?? "").split("Role staff\n");
  expect(visitors).toContain("page:tasks ");
  expect(visitors).not.toContain("page:team ");
  expect(administrator).toContain("function:actions.finishAll ");
  expect(staff).not.toContain("function:actions.finishAll ");
  expect(explanation).toContain("afterCreate, afterUpdate, afterDelete, daily");
});

test("a function keeps its address across page order and the resolver pairs each address with its own export once", async () => {
  const entry = named("function:actions.finishAll") as Entry;
  const other = generateApp(
    { ...ir, pages: [...ir.pages].reverse() },
    { auth, smithableVersion: "1.0.0" },
  );
  expect(other.find((f) => f.path === ".smithable/answers.json")?.content).toEqual(json);
  const path: string = "../templates/src/kit/function-manifest.ts";
  const { functionManifest } = await import(path);
  const manifest = functionManifest([entry]);
  const functionName = `${entry.handler}_createServerFn_handler`;
  const id = manifest.generateFunctionId({ filename: entry.file, functionName });
  expect(`/_serverFn/${id}`).toBe(entry.path);
  const { compareFunctions } = await import(listedPath);
  const row = `'${id}': {
    functionName: '${functionName}',
    importer: () => import("/app/${entry.file}?tss-serverfn-split")
  }`;
  const compare = (body: string) =>
    compareFunctions([entry], `const manifest = {\n  ${body}\n}\n`, "/app");
  const plain = `${entry.file}: ${entry.handler}`;
  const second = plain.replace("finish-all.ts", "other.ts");
  expect(compare(row)).toEqual({ unlisted: [], unbuilt: [] });
  // Listed and not built: nothing answers there, so it is only said.
  expect(compare("")).toEqual({ unlisted: [], unbuilt: [plain] });
  expect(compare(`${row},\n${row}`)).toEqual({ unlisted: [plain], unbuilt: [] });
  expect(compare(row.replace(id, "second"))).toEqual({ unlisted: [plain], unbuilt: [plain] });
  expect(compare(row.replace("finish-all.ts", "other.ts"))).toEqual({
    unlisted: [second],
    unbuilt: [plain],
  });
  expect(() => compare("unknown")).toThrow("Cannot read a server function entry.");
  expect(() => compareFunctions([entry], "unknown", "/app")).toThrow(
    "Cannot read the server function manifest.",
  );
  expect(() => functionManifest([entry, entry])).toThrow("Repeated");
});

const raw = import.meta.glob("../../../examples/*/smithable*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

test("every route file of every example app is on its list", () => {
  const specs = Object.keys(raw).filter((path) => path.endsWith("/smithable.yml"));
  expect(specs.length).toBeGreaterThan(10);
  for (const path of specs) {
    const text = raw[path] as string;
    const app = validateSpec({ path, text }).ir as SpecIR;
    const signIn = raw[path.replace("smithable.yml", "smithable.auth.yml")];
    const appAuth = validateAuth({ path: "a", text: signIn ?? "" }, app).auth as AuthIR;
    const made = generateApp(app, { auth: appAuth, smithableVersion: "0.0.0" });
    const list: Entry[] = JSON.parse(
      made.find((f) => f.path === ".smithable/answers.json")?.content ?? "",
    ).entries;
    const listed = new Set(list.map((e) => e.route));
    const routes = made.flatMap(
      (f) =>
        (f.path.startsWith("src/routes/") && /createFileRoute\("([^"]+)"\)/.exec(f.content)?.[1]) ||
        [],
    );
    expect(routes.length, path).toBeGreaterThan(5);
    expect(
      routes.filter((route) => !listed.has(route)),
      path,
    ).toEqual([]);
  }
});

test.each(["file", "files", "picture", "pictures", "sound"])(
  "an app whose only upload is of the kind %s has each of its file routes on its list",
  (kind) => {
    const text = `smithable: 0.1\napp: { name: Desk }\nmodels:\n  Task: { fields: { title: string!, held: ${kind} } }\npages:\n  tasks: { crud: Task }\n`;
    const app = validateSpec({ path: "smithable.yml", text }).ir as SpecIR;
    const made = generateApp(app, { auth, smithableVersion: "0.0.0" });
    const listed = JSON.parse(
      made.find((f) => f.path === ".smithable/answers.json")?.content ?? "",
    ).entries.map((e: Entry) => e.route);
    const routes = made.flatMap(
      (f) =>
        (f.path.startsWith("src/routes/files/") &&
          /createFileRoute\("([^"]+)"\)/.exec(f.content)?.[1]) ||
        [],
    );
    expect(routes).toHaveLength(kind.endsWith("s") ? 3 : 2);
    for (const route of routes) expect(listed).toContain(route);
  },
);

test("the build's route tree is compared with the list by each route's own name", async () => {
  const { compareRoutes } = await import(listedPath);
  const compare = (source: string) => compareRoutes(entries, source);
  const ids = [...new Set(entries.flatMap((e) => e.route ?? []))];
  expect(ids).toContain("/tasks/");
  const tree = (names: string[]) =>
    `export interface FileRoutesById {\n  __root__: typeof rootRouteImport\n${names
      .map((id) => `  '${id}': typeof SomeRoute\n`)
      .join("")}}\n`;
  expect(compare(tree(ids))).toEqual({ unlisted: [], unbuilt: [] });
  expect(compare(tree([...ids, "/tasks/$id/extra"]))).toEqual({
    unlisted: ["route /tasks/$id/extra"],
    unbuilt: [],
  });
  expect(compare(tree(ids.slice(1)))).toEqual({ unlisted: [], unbuilt: [`route ${ids[0]}`] });
  expect(() => compare("")).toThrow("Cannot read the route tree.");
  expect(() => compare(tree(ids).replace("typeof SomeRoute", "Other"))).toThrow(
    "Cannot read an entry of the route tree.",
  );
});
