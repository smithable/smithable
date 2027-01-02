// People's names in an app with sign-in: the one place that writes them (docs/design/users.md §6).
import type { AuthIR } from "@smithable/core";
import { HEADER } from "./shared.js";

/** What the audit log calls a change of somebody's name. */
export const NAME_CHANGED = "name changed";

/** Whether people change their own name, as the auth file says (people do, unsaid). */
export const changesOwnName = (auth: AuthIR) =>
  auth.signIn !== "none" && auth.signIn.changeOwnName !== false;

/** src/generated/names.server.ts: who may change a name, the change, and its line in the log. */
export function namesModule(auth: AuthIR): string {
  const own = changesOwnName(auth);
  return `${HEADER}// People's names, the one others see in the app. The only place that changes one: the sign-in
// library's own route for it is closed (src/lib/auth.ts). Server-only.
import { and, eq, sql } from "drizzle-orm";
import { db } from "#/db";
import { auditLog, user } from "#/db/schema";
import { AccessDenied, personOf, type Viewer } from "#/kit/access";
import { audit } from "#/kit/audit.server";
import { w } from "#/kit/words";

/**
 * Changes a person's name: ${own ? "their own, or anyone's by an administrator" : "an administrator, anyone's (people do not change their own in this app)"}. A key
 * never does, whatever its role. The log keeps the name before and after, by the keys it blanks when
 * their time has passed or the person is forgotten (src/kit/audit.server.ts).
 */
export function nameUser(viewer: Viewer | null, userId: string, name: string): void {
  const by = personOf(viewer);
  if (!by || !(viewer?.role === "admin"${own ? " || by === userId" : ""})) throw new AccessDenied(viewer !== null);
  const next = name.trim();
  if (!next || next.length > 100) throw new Error("A name has 1 to 100 characters.");
  db.transaction((tx) => {
    const was = tx.select({ name: user.name }).from(user).where(eq(user.id, userId)).get();
    if (!was) throw new Error(w.teamRefused.userGone);
    if (was.name === next) return;
    tx.update(user).set({ name: next }).where(eq(user.id, userId)).run();
    // Someone who had given none yet has no name before.
    const before = was.name ? { before: was.name } : {};
    audit(tx, viewer, { action: ${JSON.stringify(NAME_CHANGED)}, model: "User", details: { user: userId, ...before, after: next } });
  });
}

/**
 * Takes the names out of a person's name changes in the log, when they are removed: only the line
 * that removes them still says who they were. That a name changed, when and by whom stays.
 */
export function forgetNames(tx: Pick<typeof db, "update">, userId: string): void {
  tx.update(auditLog)
    .set({ details: sql\`json_remove(\${auditLog.details}, '$.before', '$.after')\` })
    .where(and(eq(auditLog.action, ${JSON.stringify(NAME_CHANGED)}), sql\`json_extract(\${auditLog.details}, '$.user') = \${userId}\`))
    .run();
}
`;
}

/** src/generated/names.test.ts: who may change a name, what the log keeps, and the closed ways round it. */
export function namesTestSource(auth: AuthIR): string {
  if (auth.signIn === "none") throw new Error("No sign-in");
  const own = changesOwnName(auth);
  const role = auth.roles.map((r) => r.name).find((r) => r !== "admin") ?? "admin";
  const domain = auth.signIn.allowedDomains?.[0] ?? "example.com";
  const codes = auth.signIn.providers.includes("email");
  return `${HEADER}// People's names: who may change one, and what the log keeps of it. Against the test database, like
// access.test.ts.
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { db } from "#/db";
import { auditLog, user } from "#/db/schema";
import { AccessDenied } from "#/kit/access";
import { auth } from "#/lib/auth";
import { forgetNames, nameUser } from "./names.server";

const person = (id: string, name: string, role: string) => {
  const made = { id: \`names-test-\${id}\`, name, email: \`names-test-\${id}@${domain}\`, role };
  db.insert(user).values({ ...made, emailVerified: true }).run();
  return made;
};
const admin = person("admin", "Names test admin", "admin");
const someone = person("someone", "", ${JSON.stringify(role)});
const other = person("other", "Other", ${JSON.stringify(role)});
const nameOf = (id: string) => db.select({ name: user.name }).from(user).where(eq(user.id, id)).get()?.name;
/** The log's lines about a person's name, oldest first. */
const lines = (id: string) =>
  db.select().from(auditLog).where(eq(auditLog.action, ${JSON.stringify(NAME_CHANGED)})).all().filter((l) => l.details?.user === id);

test("${own ? "people change their own name and no one else's; administrators anyone's" : "only administrators change a name, a person's own included"}", () => {
${
  own
    ? `  nameUser(someone, someone.id, " First ");
  expect(nameOf(someone.id)).toBe("First");
  expect(lines(someone.id).at(-1)).toMatchObject({ who: someone.id, details: { after: "First" } });
  expect(lines(someone.id).at(-1)?.details).not.toHaveProperty("before");`
    : `  expect(() => nameUser(someone, someone.id, "First")).toThrow(AccessDenied);
  expect(nameOf(someone.id)).toBe("");
  expect(lines(someone.id)).toEqual([]);`
}${
  role === "admin"
    ? ""
    : `
  expect(() => nameUser(someone, other.id, "Mine")).toThrow(AccessDenied);`
}
  expect(() => nameUser(null, other.id, "Mine")).toThrow(AccessDenied);
  // A key is no person, whatever its role.
  expect(() => nameUser({ ...admin, id: "key:names-test" }, other.id, "Mine")).toThrow(AccessDenied);
  expect(nameOf(other.id)).toBe("Other");
  nameUser(admin, other.id, "Married");
  expect(nameOf(other.id)).toBe("Married");
  expect(lines(other.id).at(-1)).toMatchObject({ who: admin.id, details: { before: "Other", after: "Married" } });
  nameUser(admin, admin.id, "Names test boss");
  expect(nameOf(admin.id)).toBe("Names test boss");
});

test("the same name again writes no line; no name, or one too long, is refused", () => {
  const before = lines(other.id).length;
  nameUser(admin, other.id, nameOf(other.id) ?? "");
  for (const wrong of ["  ", "x".repeat(101)]) expect(() => nameUser(admin, other.id, wrong)).toThrow();
  expect(lines(other.id)).toHaveLength(before);
});

test("a removed person's names go from the log's lines, and the lines stay", () => {
  nameUser(admin, other.id, "Again");
  const before = lines(other.id).length;
  db.transaction((tx) => forgetNames(tx, other.id));
  expect(lines(other.id)).toHaveLength(before);
  for (const line of lines(other.id)) expect(line.details).toEqual({ user: other.id });
  // Another person's keep theirs.
  expect(lines(admin.id).at(-1)?.details).toMatchObject({ after: "Names test boss" });
});

test("the sign-in library's own route changes no name", async () => {
  const base = (await auth.$context).baseURL;
  const answer = await auth.handler(
    new Request(\`\${base}/update-user\`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: new URL(base).origin },
      body: JSON.stringify({ name: "Round it" }),
    }),
  );
  // Not there, whoever asks: a refusal for want of a session would be 401.
  expect(answer.status).toBe(404);
});
${
  codes && !own
    ? `
test("a name sent along with a first sign-in by code is not taken", async () => {
  const email = ${JSON.stringify(auth.admins[0]?.toLowerCase() ?? `names-test-new@${domain}`)};
  const hook = auth.options.databaseHooks?.user?.create?.before;
  const made = (name: string, path: string) =>
    hook?.({ id: "names-test-new", email, name, emailVerified: true } as never, { path } as never) as Promise<{ data: { name: string } }>;
  expect((await made("The boss", "/sign-in/email-otp")).data.name).toBe("");
  // The one a sign-in provider tells is where an administrator starts from.
  expect((await made("Ada", "/callback/google")).data.name).toBe("Ada");
});
`
    : ""
}`;
}
