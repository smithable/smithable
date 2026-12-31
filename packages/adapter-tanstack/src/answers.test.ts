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
}

const entries: Entry[] = JSON.parse(json).entries;
const named = (name: string) => entries.find((e) => e.name === name);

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
  const row = `'${id}': {
    functionName: '${functionName}',
    importer: () => import("/app/${entry.file}?tss-serverfn-split")
  }`;
  const compare = (body: string) => manifest.compare(`const manifest = {\n  ${body}\n}\n`, "/app");
  expect(compare(row)).toEqual([]);
  expect(compare("")).toHaveLength(1);
  expect(compare(`${row},\n${row}`)).toHaveLength(1);
  expect(compare(row.replace(id, "second"))).toHaveLength(2);
  expect(compare(row.replace("finish-all.ts", "other.ts"))).toHaveLength(2);
  expect(compare("unknown")).toEqual(["Cannot read a server function entry."]);
  expect(manifest.compare("unknown", "/app")).toEqual([
    "Cannot read the server function manifest.",
  ]);
  expect(() => functionManifest([entry, entry])).toThrow("Repeated");
});
