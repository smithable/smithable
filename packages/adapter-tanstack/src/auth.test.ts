import { type AuthIR, validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";
import { KEY_TABLE } from "./keys.js";
import { OWN_TIMES, SIGN_IN_LINES, SIGN_IN_ROWS } from "./sign-in-rows.js";
import { TIMER_RUNS_TABLE } from "./timers.js";

const spec = import.meta.glob("../../../examples/crm/smithable.yml", {
  query: "?raw",
  import: "default",
  eager: true,
});
const authYml = import.meta.glob("../../../examples/crm/smithable.auth.yml", {
  query: "?raw",
  import: "default",
  eager: true,
});

function crm() {
  const ir = validateSpec({ path: "smithable.yml", text: Object.values(spec)[0] as string }).ir;
  const auth = validateAuth({
    path: "smithable.auth.yml",
    text: Object.values(authYml)[0] as string,
  }).auth as AuthIR;
  if (!ir) throw new Error("the CRM example is invalid");
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth });
  return (path: string) => files.find((f) => f.path === path)?.content ?? "";
}

// The hosted service's export scrubs these by name (smithable-cloud, the one-file download), so a
// rename here must fail here first. Columns are snake_case in SQLite (the db's casing).
test("the sign-in tables and their credential columns keep their names", () => {
  const schema = crm()("src/db/schema.ts");
  for (const table of ["user", "session", "account", "verification"])
    expect(schema).toMatch(new RegExp(`sqliteTable\\(\\s*"${table}",`));

  expect(schema).toMatch(/"session",[\s\S]*?token: text\(\)\.notNull\(\)\.unique\(\)/);
  expect(schema).toMatch(/"verification",[\s\S]*?value: text\(\)\.notNull\(\)/);
  for (const column of ["accessToken", "refreshToken", "idToken", "password"])
    expect(schema).toMatch(new RegExp(`"account",[\\s\\S]*?${column}: text\\(\\)`));
});

// Undo tells a sign-in's own rows by these (docs/design/undo-sign-in.md §2): one that is not in the
// app any more would make it ask again, or leave an ended session in.
test("what an undo knows of a sign-in's rows is what the app makes and writes", () => {
  const file = crm();
  const schema = file("src/db/schema.ts");
  const camel = (column: string) => column.replace(/_(.)/g, (_, c: string) => c.toUpperCase());
  for (const [table, row] of Object.entries(SIGN_IN_ROWS)) {
    const made = new RegExp(`sqliteTable\\(\\s*"${table}",[\\s\\S]*?\\n(?=export |$)`).exec(
      schema,
    )?.[0];
    expect(made, table).toBeDefined();
    for (const column of [...row.columns, ...("told" in row ? row.told : [])])
      expect(made, `${table}.${column}`).toMatch(new RegExp(`\\b${camel(column)}: `));
  }
  // Every line the sign-in code writes is one of them, but for a role it changes: that is asked about.
  const lines = [...file("src/lib/auth.ts").matchAll(/audit\(.*?action: "([^"]+)"/g)].map(
    (m) => m[1],
  );
  expect([...new Set(lines)].sort()).toEqual(
    [...Object.values(SIGN_IN_LINES), "role changed"].sort(),
  );
});

test("a provider's tokens are never stored: the account hooks null them on create and update", () => {
  const auth = crm()("src/lib/auth.ts");
  expect(auth).toContain(
    "create: { before: async (account) => ({ data: { ...account, ...NO_TOKENS } }) }",
  );
  expect(auth).toContain(
    "update: { before: async (account) => ({ data: { ...account, ...NO_TOKENS } }) }",
  );
  expect(auth).toMatch(
    /const NO_TOKENS = \{\n {2}accessToken: null,\n {2}refreshToken: null,\n {2}idToken: null,/,
  );
});

// A demo (DEMO_SIGN_IN=1) offers the role buttons in production too; nothing else changes.
test("the demo sign-in is gated by DEMO_SIGN_IN at run time, beside the development gate", () => {
  const files = crm();
  const lib = files("src/lib/auth.ts");
  expect(lib).toContain('export const demoSignIn = process.env.DEMO_SIGN_IN === "1";');
  // Nobody signs up with a password; the role buttons make their users with a new one each time.
  expect(lib).toContain(
    "emailAndPassword: { enabled: import.meta.env.DEV || demoSignIn, disableSignUp: true }",
  );
  expect(lib).toContain('!(demoSignIn && email.startsWith("demo-"))');
  expect(lib).toContain(
    'current?.verified && current.role !== "admin" && ADMINS.includes(current.email.toLowerCase())',
  );
  expect(lib).toContain(
    '"session_token", "session_data", "dont_remember", "state", "account_data"',
  );
  const route = files("src/routes/sign-in.tsx");
  expect(route).toContain("if (!import.meta.env.DEV && !demoSignIn)");
  expect(route).toContain(
    "const password = devPasswords.get(email) ?? crypto.randomUUID() + crypto.randomUUID();",
  );
  expect(route).not.toContain("-password");
  expect(route).toContain("devRoles={import.meta.env.DEV || demo ? [...ROLES] : undefined}");
  expect(files("src/routes/__root.tsx")).toContain('demo: process.env.DEMO_SIGN_IN === "1"');
});

test("email sign-in sets only the two per-minute limits and retains five tries per code", () => {
  const files = crm();
  const lib = files("src/lib/auth.ts");
  expect(lib).toContain(`customRules: {
      "/email-otp/send-verification-otp": { window: 60, max: 20 },
      "/sign-in/email-otp": { window: 60, max: 20 },
    }`);
  expect(lib).toContain("allowedAttempts: 5");
  expect(files("README.md")).toContain("20 times a minute");
});

// A yes to going back holds while only these move on (docs/design/undo-sign-in.md): a table or a
// column that has another name now would make every tick of the clock ask again.
test("the times an undo knows as the app's own are in the tables the app makes", () => {
  const made: Record<string, string> = { timer_runs: TIMER_RUNS_TABLE, api_key: KEY_TABLE };
  const camel = (column: string) => column.replace(/_(.)/g, (_, c: string) => c.toUpperCase());
  expect(Object.keys(OWN_TIMES).sort()).toEqual(Object.keys(made).sort());
  for (const [table, own] of Object.entries(OWN_TIMES)) {
    expect(made[table]).toContain(`"${table}"`);
    for (const column of [...own.columns, ...own.times])
      expect(made[table], `${table}.${column}`).toMatch(new RegExp(`\\b${camel(column)}: `));
  }
});
