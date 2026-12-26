// What the server refuses on the team page and in a split, in the words the person reads (T5701):
// the generated modules themselves are run, over a database that answers as each case needs.
// biome-ignore lint/correctness/noNodejsModules: the test runs on Node and strips the types of generated code
import { stripTypeScriptTypes } from "node:module";
import { type AuthIR, emptyContent, validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

const spec = validateSpec({
  path: "smithable.yml",
  text: `smithable: 0.1
app: { name: Acme }
models:
  Customer:
    fields:
      name: string!
      status: open | closed
      manager: { type: User, unique: app }
      keeper: { type: User, required: { status: [closed] } }
  Order:
    fields: { name: string!, lines: "Line[]" }
  Line:
    fields: { order: Order!, item: string! }
actions:
  splitOrder: { split: Order, move: lines }
pages:
  customers: { crud: Customer }
  orders: { crud: Order, actions: [splitOrder] }
  team: { users: manage }
`,
});
const access = `smithableAuth: 0.1
signIn: { providers: [google] }
defaultAccess: shared
roles: { admin: all, member: { pages: all, create: all, write: [Order], actions: all } }
`;
const auth = spec.ir && validateAuth({ path: "smithable.auth.yml", text: access }, spec.ir).auth;
const files =
  spec.ir &&
  generateApp(spec.ir, {
    smithableVersion: "0.0.0",
    auth: auth as AuthIR,
    content: emptyContent(),
  });

// The kit's own access rules and conditions (paths the build does not follow).
const [accessPath, modelPath, wordsPath] = ["access", "model", "words"].map(
  (name) => `../templates/src/kit/${name}.ts`,
) as [string, string, string];
const kit = {
  ...((await import(accessPath)) as object),
  ...((await import(modelPath)) as object),
  ...((await import(wordsPath)) as object),
};

/** A generated module's functions, run with stand-ins for what it imports. */
function load(path: string, exported: string[], given: Record<string, unknown>) {
  const code = files?.find((f) => f.path === path)?.content;
  if (!code) throw new Error(`No generated file ${path}.`);
  const body = stripTypeScriptTypes(code)
    .replace(/^import [^;]*;$/gm, "")
    .replace(/^export /gm, "");
  const names = { ...kit, ...given };
  return new Function(...Object.keys(names), `${body}\nreturn { ${exported} };`)(
    ...Object.values(names),
  ) as Record<string, (...args: unknown[]) => Promise<unknown>>;
}

/** A database that answers each read with the next of `answers`; an error among them is thrown. */
function database(answers: unknown[]) {
  const db: unknown = new Proxy(() => {}, {
    get: (_, key) => {
      if (key === "transaction") return (run: (tx: unknown) => unknown) => run(db);
      if (key !== "get" && key !== "all" && key !== "sync") return db;
      return () => {
        const answer = answers.shift();
        if (answer instanceof Error) throw answer;
        return answer;
      };
    },
    apply: () => db,
  });
  return db;
}

const none = () => undefined;
const admin = { id: "u1", name: "Ada", email: "ada@example.com", role: "admin" };
const member = { role: "member", name: "Bea", email: "bea@example.com", verified: true };
const boss = { ...member, role: "admin" };
const taken = new Error("UNIQUE constraint failed: customers.manager_id");
const pointed = new Error("FOREIGN KEY constraint failed");
const still = "Bea is still named in records: choose someone to give them to.";

test.each<[string, string, unknown[], unknown[], string]>([
  [
    "an address that is in already",
    "invite",
    ["Bea@Example.com", "member", "http://localhost"],
    [{ id: "u2" }],
    "bea@example.com already has access.",
  ],
  [
    "an invitation withdrawn meanwhile",
    "resendInvitation",
    ["gone", "http://localhost"],
    [undefined, undefined],
    "This invitation no longer exists.",
  ],
  [
    "a user removed meanwhile",
    "setRole",
    ["u2", "member"],
    [undefined],
    "This user no longer exists.",
  ],
  [
    "a role changed meanwhile",
    "setRole",
    ["u2", "admin"],
    [member, { role: "admin" }],
    "Their role changed meanwhile: look again and choose.",
  ],
  // The last two administrators at once: the one asking is no longer one when the count is taken.
  [
    "lowering the last administrator",
    "setRole",
    ["u2", "member"],
    [boss, { role: "admin" }, { n: 1 }],
    "The last administrator stays an administrator.",
  ],
  [
    "removing the last administrator",
    "removeUser",
    ["u2"],
    [boss, { n: 1 }],
    "The last administrator cannot be removed.",
  ],
  [
    "giving their records to themselves",
    "removeUser",
    ["u2", "u2"],
    [{ id: "u2" }],
    "Choose someone on the team to give them to.",
  ],
  [
    "a record that must name them as it is now",
    "removeUser",
    ["u2"],
    [member, [{ status: "closed" }]],
    still,
  ],
  ["a record the database holds to them", "removeUser", ["u2"], [member, [], pointed], still],
  [
    "an heir who has what each may have only one of",
    "removeUser",
    ["u2", "u3"],
    [{ id: "u3", name: "Cia" }, member, taken],
    "Cia cannot take over the customers: a value that must be unique would be there twice. Choose someone else, or change it first.",
  ],
])("the team page refuses %s", async (_, run, args, reads, said) => {
  const answers = [...reads];
  const users = load("src/generated/users.server.ts", [run], {
    db: database(answers),
    schema: { customers: {}, orders: {}, lines: {} },
    user: {},
    invitation: {},
    pageAccess: { team: { public: false, roles: ["admin"] } },
    eq: none,
    count: none,
    audit: none,
  });
  await expect(users[run]?.(admin, ...args)).rejects.toThrow(new Error(said));
  expect(answers).toEqual([]);
});

test("a split that would move lines that are not the viewer's to change splits nothing", async () => {
  const answers: unknown[] = [
    [
      { id: 2, owner: "u9" },
      { id: 3, owner: "u9" },
    ],
  ];
  const { runSplitOrder } = load("src/generated/actions/split-order.server.ts", ["runSplitOrder"], {
    db: database(answers),
    schema: { lines: {} },
    splitOrder_access: { roles: ["member"] },
    lineAccess: { write: { roles: ["admin"], owner: true } },
    lineUi: { label: "Line", pluralLabel: "Lines" },
    lineData: { readable: none },
    orderData: { get: async () => ({ id: 1, name: "One" }) },
    and: none,
    eq: none,
  });
  await expect(runSplitOrder?.({ id: "u2", role: "member" }, 1, [2])).rejects.toThrow(
    new Error("Some of the lines picked are not yours to change, so nothing was split."),
  );
  expect(answers).toEqual([]);
});
