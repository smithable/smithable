import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

const spec = `smithable: 0.1
app: { name: Acme }
models:
  Customer:
    fields: { name: string!, manager: User }
pages:
  customers: { crud: Customer }
  team: { users: manage }
`;
const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
const authOf = (text: string) =>
  validateAuth({ path: "smithable.auth.yml", text }, ir).auth as AuthIR;
const OPEN =
  "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nroles: { admin: {}, sales: {} }\n";
const CLOSED = OPEN.replace("[google] }", "[google], selfSignUp: false }");
const files = (auth: AuthIR) =>
  generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
const file = (list: ReturnType<typeof files>, path: string) =>
  list.find((f) => f.path === path)?.content ?? "";

test("a users page brings the invitation table, the server module, the kit, a test and a README section", () => {
  const app = files(authOf(OPEN));
  const paths = app.map((f) => f.path);
  expect(paths).toEqual(
    expect.arrayContaining([
      "src/kit/Users.tsx",
      "src/generated/users.server.ts",
      "src/generated/users.test.ts",
      "src/routes/team/index.tsx",
    ]),
  );
  expect(file(app, "src/db/schema.ts")).toContain(
    'export const invitation = sqliteTable("invitation"',
  );
  expect(file(app, "src/generated/pages.ts")).toMatch(
    /team: \{\s*public: false,\s*roles: \["admin"\]/,
  );
  expect(file(app, "README.md")).toContain("## Users and invitations");
  const server = file(app, "src/generated/users.server.ts");
  expect(server).toContain('const RULE = pageAccess["team"];');
  expect(server).toContain('export const ROLES = ["admin", "sales"] as const;');
  expect(file(app, "src/routes/team/index.tsx")).toContain("origin()");
  // Open sign-up: an invitation gives its role, everyone else the default one.
  const auth = file(app, "src/lib/auth.ts");
  expect(auth).toContain(
    'role: proven && ADMINS.includes(email) ? "admin" : proven ? openInvitation(email)?.role ?? "sales" : "sales"',
  );
  expect(auth).not.toContain("w.notLetIn.notInvited");
  expect(auth).toContain("after: async (created, ctx) =>");
  expect(file(app, "src/routes/sign-in.tsx")).toContain("invitation={invitation}");
  expect(file(app, "src/generated/users.test.ts")).toContain("gets the default role");
});

test("closed sign-up refuses uninvited addresses at sign-in, but not the admins or the development users", () => {
  const app = files(authOf(CLOSED));
  const auth = file(app, "src/lib/auth.ts");
  expect(auth).toContain('import { APIError } from "better-auth/api";');
  expect(auth).toContain('!(demoSignIn && email.startsWith("demo-"))');
  expect(auth).toContain("w.notLetIn.notInvited(app.name)");
  expect(file(app, "src/generated/users.test.ts")).toContain("is refused");
  expect(file(app, "README.md")).toContain("Sign-up is closed");
});

test("without a users page nothing of it is generated", () => {
  const plain = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Acme }\nmodels:\n  Customer:\n    fields: { name: string! }\npages:\n  customers: { crud: Customer }\n",
  }).ir as SpecIR;
  const app = generateApp(plain, {
    smithableVersion: "0.0.0",
    auth: validateAuth({ path: "smithable.auth.yml", text: OPEN }).auth as AuthIR,
    content: emptyContent(),
  });
  const paths = app.map((f) => f.path);
  expect(paths).not.toContain("src/kit/Users.tsx");
  expect(paths).not.toContain("src/generated/users.server.ts");
  expect(file(app, "src/db/schema.ts")).not.toContain("invitation");
  expect(file(app, "src/lib/auth.ts")).not.toContain("invitation");
});

test("a member who takes over what each may have only one of is refused in words", () => {
  const said = "w.teamRefused.twice(called(heir), giving)";
  const usersOf = (text: string) => {
    const other = validateSpec({ path: "smithable.yml", text }).ir as SpecIR;
    const auth = validateAuth({ path: "smithable.auth.yml", text: OPEN }, other).auth as AuthIR;
    const app = generateApp(other, { smithableVersion: "0.0.0", auth, content: emptyContent() });
    return file(app, "src/generated/users.server.ts");
  };
  expect(usersOf(spec)).not.toContain(said);
  expect(usersOf(spec.replace("manager: User", "manager: { type: User, unique: app }"))).toContain(
    said,
  );
});

test("a model named Item with the API on: find() never shadows its table, items", () => {
  const itemIr = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Acme }\nmodels:\n  Item:\n    fields: { price: money, twice: { type: money, formula: price * 2 } }\npages:\n  items: { crud: Item }\n  team: { users: manage }\n",
  }).ir as SpecIR;
  const auth = validateAuth(
    { path: "smithable.auth.yml", text: `${OPEN}api: { models: all }\n` },
    itemIr,
  ).auth as AuthIR;
  const server = file(
    generateApp(itemIr, { smithableVersion: "0.0.0", auth, content: emptyContent() }),
    "src/generated/item.server.ts",
  );
  const page = server.slice(server.indexOf("async find("));
  expect(page).toContain(".from(schema.items)");
  expect(page).toMatch(/return \{ items: rows\.map\(\w+\), total \};/);
  expect(page.slice(0, page.indexOf("\n  },"))).not.toMatch(/const items\b/);
});

test("an app with nothing public describes nothing to a stranger: no model or field names", () => {
  const closed = authOf(`${OPEN}api: { models: all }\n`);
  const files = generateApp(ir, {
    smithableVersion: "0.0.0",
    auth: closed,
    content: emptyContent(),
  });
  const api = file(files, "src/generated/api.server.ts");
  const visitor = api.slice(
    api.indexOf("export const VISITOR_OPENAPI"),
    api.indexOf("export const OPENAPI_BY_ROLE"),
  );
  expect(visitor).toContain('"paths": {}');
  expect(visitor).not.toContain("Customer");
  // A key or a person signed in reads as its role (T821 #4); anyone else as a stranger.
  const route = file(files, "src/routes/api/v1/openapi[.]json.ts");
  expect(route).toContain("const viewer = callerOf(request).viewer || (await currentViewer());");
  expect(route).toContain("return Response.json(own ?? VISITOR_OPENAPI);");
  expect(route).not.toMatch(/\bOPENAPI\b(?!_)/);
});

test("a role's description holds only what the role may use, and a key sees its role's (T821 #4)", () => {
  const auth = authOf(
    "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: private\nroles: { admin: {}, reader: { pages: all, read: [Customer] } }\napi: { models: all }\n",
  );
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  const api = file(files, "src/generated/api.server.ts");
  const marker = "export const OPENAPI_BY_ROLE: ReadonlyMap<string, unknown> = new Map(";
  const byRole = Object.fromEntries(
    JSON.parse(api.slice(api.indexOf(marker) + marker.length).replace(/\);\s*$/, "")),
  ) as Record<string, { paths: Record<string, Record<string, unknown>> }>;
  const reader = byRole.reader?.paths["/api/v1/customers"] ?? {};
  const one = byRole.reader?.paths["/api/v1/customers/{id}"] ?? {};
  // Private access: every role adds, reads and changes its own, so the paths are there for both;
  // what a role may not run at all (an action, a kind with no grant) is left out.
  expect(Object.keys(byRole).sort()).toEqual(["admin", "reader"]);
  expect(Object.keys(reader)).toContain("get");
  expect(Object.keys(byRole.admin?.paths["/api/v1/customers/{id}"] ?? {})).toEqual(
    expect.arrayContaining(["get", "patch", "delete"]),
  );
  expect(Object.keys(one)).toContain("get");
});

test("an unconfirmed address is shown so, gets no role above the first, and makes no key", () => {
  const app = files(authOf(OPEN));
  const server = file(app, "src/generated/users.server.ts");
  expect(server).toContain(
    ".map(({ verified, ...u }) => (verified ? u : { ...u, unproven: true }))",
  );
  expect(server).toMatch(/if \(!target\.verified && role !== "\w+"\)/);
  expect(file(app, "src/kit/Users.tsx")).toContain("{w.addressUnconfirmed}");
});

test("a removed or demoted manager's invitations are withdrawn with them", () => {
  const server = file(files(authOf(CLOSED)), "src/generated/users.server.ts");
  const withdrawn =
    server.split("tx.delete(invitation).where(eq(invitation.invitedById, userId))").length - 1;
  // Once in setRole (on a new role), once in removeUser (before the user goes), each audited.
  expect(withdrawn).toBe(2);
  // The role compared is read in the transaction that changes it.
  expect(server).toContain("if (was.role !== target.role) throw new Error(");
  expect(server).toContain('if (was.role === "admin" && role !== "admin" && admins(tx) === 1)');
  expect(server).toContain('why: "its sender\'s role changed"');
  expect(server).toContain('why: "its sender was removed"');
  const remove = server.slice(server.indexOf("export async function removeUser"));
  expect(remove.indexOf("invitation.invitedById")).toBeLessThan(remove.indexOf("tx.delete(user)"));
});

test("a person whom records must name as they are now is not removed without someone to give them to", () => {
  const server = (fields: string) => {
    const read = validateSpec({
      path: "smithable.yml",
      text: spec
        .replace("fields: { name: string!, manager: User }", `fields: { name: string!, ${fields} }`)
        .replace(
          "pages:\n",
          "  Line:\n    fields: { customer: Customer!, amount: int! }\npages:\n",
        ),
    });
    expect(read.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const auth = validateAuth({ path: "smithable.auth.yml", text: OPEN }, read.ir as SpecIR)
      .auth as AuthIR;
    const app = generateApp(read.ir as SpecIR, {
      smithableVersion: "0.0.0",
      auth,
      content: emptyContent(),
    });
    return file(app, "src/generated/users.server.ts");
  };
  const held = server(
    "status: open | closed, manager: { type: User, required: { status: [closed] } }",
  );
  const rows = (q: string) =>
    `${q}.query.customers.findMany({ where: (t, { eq }) => eq(t.managerId, userId) }).sync().some((r) => fits({ status: ["closed"] }, r))`;
  // The dialog waits for the choice, and the removal checks again in its own transaction, before it clears.
  expect(held).toContain(`required: ${rows("db")}, count:`);
  const remove = held.slice(held.indexOf("export async function removeUser"));
  expect(remove).toContain(`if (!heir && ${rows("tx")})`);
  expect(remove.indexOf("if (!heir &&")).toBeLessThan(
    remove.indexOf("managerId: heir?.id ?? null"),
  );
  // A condition on a computed field is read with its formula and the lists that one reads.
  const computed = server(
    'lines: "Line[]", big: { type: bool, formula: SUM(lines.amount) > 100 }, manager: { type: User, required: { big: true } }',
  );
  expect(computed).toContain("with: { lines: true } }).sync().some((r) => fits(");
  expect(computed).toContain("{ ...r, big: customerFormulas.big(r) }");
  expect(computed).toContain('import { customerFormulas } from "./customer.formulas";');
  // An app without such a field has none of it.
  expect(server("manager: User")).not.toMatch(/fits|if \(!heir &&/);
});

test("the page says whether someone removed can come back by themselves", () => {
  const page = (text: string) => file(files(authOf(text)), "src/routes/team/index.tsx");
  expect(page(OPEN)).toContain("\n        openSignUp\n");
  expect(page(CLOSED)).not.toContain("openSignUp");
});

test("the app's own test tries a role that is gone, and a choice of someone without a name", () => {
  const own = file(files(authOf(OPEN)), "src/generated/users.test.ts");
  expect(own).toContain("a role the app no longer has is an administrator's to take away");
  expect(own).toContain(
    'import { userChoices, withAddresses } from "#/generated/user-choices.server";',
  );
  expect(own).toContain("One accepted after its role went gives the default role");
});

test("an invitation follows the roles the app has now, also in what the sign-in page says", () => {
  const app = files(authOf(OPEN));
  const auth = file(app, "src/lib/auth.ts");
  expect(auth).toContain('import { ROLE_LABELS } from "#/generated/roles";');
  expect(auth).toMatch(
    /return Object\.hasOwn\(ROLE_LABELS, invited\.role\) \? invited : \{ \.\.\.invited, role: "\w+" \};/,
  );
  expect(file(app, "src/routes/sign-in.tsx")).toMatch(
    /ROLE_LABELS\[open\.role\] \?\? ROLE_LABELS\["\w+"\]/,
  );
});
