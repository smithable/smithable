import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

/** An app where the office has the users page, and staff read only the shifts they made. */
function app(roles: string, shift = "", more = "") {
  const { ir, diagnostics } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Works }
models:
  Shift:
    ${shift}
    fields: { title: string!, hours: decimal!, worker: User }
  Notice:
    fields: { title: string! }
pages:
  overview:
    dashboard:
      shifts: { count: Shift }
      hours: { sum: Shift.hours }
      latest: { list: Shift }
      notices: { count: Notice }
  shifts: { crud: Shift }
  notices: { crud: Notice }
  team: { users: manage }
  records: { data: [Shift] }
navigation: { main: [overview, shifts, notices, team] }
`,
  });
  if (!ir) throw new Error(diagnostics.map((d) => d.message).join());
  const checked = validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1
signIn: { providers: [google] }
defaultAccess: private
defaultRole: staff
roles:
  admin: all
${roles}${more}`,
    },
    ir as SpecIR,
  );
  if (!checked.auth) throw new Error(checked.diagnostics.map((d) => d.message).join());
  const files = generateApp(ir as SpecIR, {
    smithableVersion: "0.0.0",
    auth: checked.auth as AuthIR,
    content: emptyContent(),
  });
  return (path: string) => {
    const file = files.find((f) => f.path === path);
    if (!file)
      throw new Error(
        `no ${path}: ${files.map((f) => f.path).filter((p) => p.startsWith("src/routes/"))}`,
      );
    return file.content;
  };
}

const OFFICE = "  office: { pages: [overview, team], read: [Shift, Notice], create: [Shift] }\n";
const STAFF = "  staff: { pages: [overview], create: [Notice] }\n";

test("the menu, the links to Activity and its page ask one rule: who opens the page beside it, administrators only", () => {
  const file = app(OFFICE + STAFF);
  const rule = (id: string) => `{ ...pageAccess["${id}"], among: ["admin"] }`;
  const root = file("src/routes/__root.tsx");
  expect(root).toMatch(
    /to: "\/team\/activity",[^}]*access: \{ \.\.\.pageAccess\["team"\], among: \["admin"\] \}/,
  );
  // Team keeps the page's own rule.
  expect(root).toMatch(/to: "\/team",[^}]*access: pageAccess\["team"\],/);
  expect(file("src/routes/team/activity.tsx")).toContain(`guardPage(${rule("team")}, `);
  expect(file("src/routes/records/activity.tsx")).toContain(`guardPage(${rule("records")}, `);
  const records = file("src/routes/records/index.tsx");
  expect(records).toContain('admin: viewer?.role === "admin",');
  expect(records).toContain('{admin && <Link to="/records/activity"');
});

test("whether a role may be given is asked before whether the person's address is confirmed", () => {
  const server = app(OFFICE + STAFF)("src/generated/users.server.ts");
  const set = server.slice(server.indexOf("export async function setRole("));
  // The role they have, which may be one the app no longer has, and the one they get.
  for (const asked of ["mayTake(by, target.role)", "mayGrant(by, role)"]) {
    expect(set.indexOf(asked), asked).toBeGreaterThan(0);
    expect(set.indexOf(asked), asked).toBeLessThan(set.indexOf("target.verified"));
  }
});

test("a tile over records a role reads only when it made them, and may not make, is left out while it has none", () => {
  const page = app(OFFICE + STAFF)("src/routes/overview/index.tsx");
  expect(page).toContain(
    'const noShifts = ["staff"].includes(viewer?.role ?? "") && shifts[0]?.records === 0;',
  );
  for (const name of ["shifts", "hours", "latest"]) {
    expect(page).toContain(`${name}: noShifts ? undefined : (`);
    expect(page).toContain(`{data.${name} !== undefined && (`);
  }
  // A notice staff may make: none yet is a true 0.
  expect(page).not.toContain("noNotices");
  expect(page).not.toContain("data.notices !== undefined");
});

test("every role that may have a record keeps the tile, also one another person makes theirs", () => {
  const seen = (...args: Parameters<typeof app>) => app(...args)("src/routes/overview/index.tsx");
  // The owner is a field, which others fill in.
  expect(seen(OFFICE + STAFF, "ownedBy: worker")).not.toContain("noShifts");
  // They read every shift, or may make one.
  expect(
    seen(`${OFFICE}  staff: { pages: [overview], read: [Shift], create: [Notice] }\n`),
  ).not.toContain("noShifts");
  expect(seen(`${OFFICE}  staff: { pages: [overview], create: all }\n`)).not.toContain("noShifts");
});
