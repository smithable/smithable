import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

const ir = validateSpec({
  path: "smithable.yml",
  text: "smithable: 0.1\napp: { name: Acme }\nmodels:\n  Customer:\n    fields: { name: string! }\npages:\n  customers: { crud: Customer }\n  team: { users: manage }\n",
}).ir as SpecIR;
const generated = (signIn: string, roles = "{ admin: {}, sales: {} }") => {
  const text = `smithableAuth: 0.1\nsignIn: ${signIn}\ndefaultAccess: shared\nroles: ${roles}\n`;
  const auth = validateAuth({ path: "smithable.auth.yml", text }, ir).auth as AuthIR;
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  return {
    all: files,
    file: (path: string) => files.find((f) => f.path === path)?.content ?? "",
  };
};
const OWN = generated("{ providers: [email, google] }");
const ADMINS = generated("{ providers: [email, google], changeOwnName: false }");

test("one function changes a person's name, and the sign-in library's route for it is closed", () => {
  for (const app of [OWN, ADMINS]) {
    const writes = app.all.filter(
      (f) =>
        /\.tsx?$/.test(f.path) &&
        !/\.test\.tsx?$/.test(f.path) &&
        /update\(user\)\s*\.set\(\{[^}]*\bname\b|updateUser\(/.test(f.content),
    );
    expect(writes.map((f) => f.path)).toEqual(["src/generated/names.server.ts"]);
    expect(app.file("src/lib/auth.ts")).toContain('disabledPaths: ["/update-user"]');
    // The menu and the users page both go through it.
    for (const path of ["src/routes/__root.tsx", "src/routes/team/index.tsx"])
      expect(app.file(path)).toContain('import { nameUser } from "#/generated/names.server";');
  }
});

test("people change their own name unless the auth file leaves names to administrators", () => {
  const allowed = '!(viewer?.role === "admin" || by === userId)';
  expect(OWN.file("src/generated/names.server.ts")).toContain(allowed);
  expect(OWN.file("src/routes/__root.tsx")).toContain("onRename={rename}");
  expect(OWN.file("src/routes/team/index.tsx")).not.toContain("namesByAdmins");

  const server = ADMINS.file("src/generated/names.server.ts");
  expect(server).toContain('!(viewer?.role === "admin")');
  expect(server).not.toContain("by === userId");
  expect(ADMINS.file("src/routes/__root.tsx")).toContain(
    'onRename={viewer?.role === "admin" ? rename : undefined}',
  );
  expect(ADMINS.file("src/routes/team/index.tsx")).toContain("namesByAdmins");
});

test("the list of what an app answers says who the two ways to a name are for", () => {
  const who = (app: typeof OWN, name: string) =>
    JSON.parse(app.file(".smithable/answers.json")).entries.find(
      (e: { name: string }) => e.name === `function:${name}`,
    )?.access;
  const admin = { public: false, roles: ["admin"], owner: false };
  expect(who(OWN, "routes/__root.saveMyName")).toEqual({ ...admin, roles: ["admin", "sales"] });
  expect(who(ADMINS, "routes/__root.saveMyName")).toEqual(admin);
  // Also where another role has the users page: it invites and removes, and corrects no name.
  const shared = generated("{ providers: [email] }", "{ admin: {}, sales: { pages: [team] } }");
  expect(who(shared, "pages.team.remove").roles).toContain("sales");
  for (const app of [OWN, ADMINS, shared]) expect(who(app, "pages.team.rename")).toEqual(admin);
});

test("with names left to administrators, a name typed at a sign-in is dropped and a provider's kept", () => {
  const drops = 'const name = ctx && !throughProvider(ctx.path) ? "" : newUser.name;';
  expect(ADMINS.file("src/lib/auth.ts")).toContain(drops);
  expect(ADMINS.file("src/lib/auth.ts")).toContain("data: { ...newUser, name, role:");
  expect(OWN.file("src/lib/auth.ts")).not.toContain("const name =");
  expect(ADMINS.file("src/generated/names.test.ts")).toContain("sent along with a first sign-in");
});

test("removing a person takes their earlier names out of the log, before they are gone", () => {
  const server = OWN.file("src/generated/users.server.ts");
  const remove = server.slice(server.indexOf("export async function removeUser"));
  expect(remove.indexOf("forgetNames(tx, userId)")).toBeGreaterThan(0);
  expect(remove.indexOf("forgetNames(tx, userId)")).toBeLessThan(remove.indexOf("tx.delete(user)"));
});

test("an app without sign-in has no names to change", () => {
  const auth = validateAuth({
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: none\n",
  }).auth as AuthIR;
  const plain = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Acme }\nmodels:\n  Customer:\n    fields: { name: string! }\npages:\n  customers: { crud: Customer }\n",
  }).ir as SpecIR;
  const files = generateApp(plain, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  expect(files.map((f) => f.path).filter((p) => p.includes("names"))).toEqual([]);
  expect(files.find((f) => f.path === "src/routes/__root.tsx")?.content).not.toContain("nameUser");
});
