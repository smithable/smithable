// A change that takes away a role people hold asks first, with how many, whichever change it is.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test, vi } from "vitest";
import { databasePath } from "./database.js";
import { ensureRepository, git } from "./git.js";
import { runOperation } from "./op.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { undoChange } from "./undo.js";

vi.mock("./generate.js", async (actual) => ({
  ...(await actual<typeof import("./generate.js")>()),
  generate: vi.fn(async () => 0),
}));

const TWO = "roles:\n  sales: { pages: all }\n  support: { pages: all }\ndefaultRole: sales\n";

/** An app with these roles, and people who hold them in its development database. */
function project(roles: string, people: string[]): string {
  const dir = tempDir("smithable-role-held-");
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Customer:\n    fields: { name: string! }\npages:\n  customers: { crud: Customer }\n",
  );
  writeFileSync(
    join(dir, "smithable.auth.yml"),
    `smithableAuth: 0.1\nsignIn: { providers: [email] }\nadmins: [ada@example.com]\ndefaultAccess: shared\n${roles}`,
  );
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  mkdirSync(dirname(databasePath(dir)), { recursive: true });
  const db = new DatabaseSync(databasePath(dir));
  db.exec('CREATE TABLE "user" (id integer primary key, role text)');
  for (const role of people) db.prepare('INSERT INTO "user" (role) VALUES (?)').run(role);
  db.close();
  ensureRepository(dir);
  return dir;
}
const head = (dir: string) => git(dir, ["rev-parse", "HEAD"]).out;
const auth = (dir: string) => readFileSync(join(dir, "smithable.auth.yml"), "utf8");
async function op(dir: string, name: string, args: Record<string, unknown>, yes = false) {
  const io = captureIo();
  return { code: await runOperation(dir, io, name, args, { yes }), said: io.stderr };
}
const only = (...names: string[]) => ({
  roles: Object.fromEntries(names.map((name) => [name, ""])),
  defaultRole: names[0],
});

const HELD =
  "2 people have the role support, which goes: they keep signing in, without what it let them do, until given another role.";

test.each([
  ["setRoles", only("sales")],
  ["batch", { operations: [{ op: "setRoles", args: only("sales") }] }],
  ["editSpec", { file: "smithable.auth.yml", path: ["roles", "support"], value: null }],
])("%s without a role two people have asks, and goes with the answer", async (name, args) => {
  const dir = project(TWO, ["admin", "sales", "support", "support"]);
  const at = head(dir);
  const asked = await op(dir, name, args);
  expect(asked.code).toBe(1);
  expect(asked.said).toContain(`${HELD}\nRun again with --yes to apply it.`);
  // Nothing else is lost, and nothing else is said to be.
  expect(asked.said).not.toContain("what it takes away is lost");
  expect(head(dir)).toBe(at);
  const done = await op(dir, name, args, true);
  expect(done.code, done.said).toBe(0);
  expect(auth(dir)).not.toContain("support");
});

test("a role nobody has goes without a question, and so does a role more", async () => {
  const dir = project(TWO, ["admin", "sales"]);
  const fewer = await op(dir, "setRoles", only("sales"));
  expect(fewer.code, fewer.said).toBe(0);
  const more = await op(dir, "setRoles", only("sales", "teacher"));
  expect(more.code, more.said).toBe(0);
});

test("the first role of one's own takes the place of member, which is said for who has it", async () => {
  const dir = project("", ["admin", "member"]);
  const asked = await op(dir, "setRoles", only("sales"));
  expect(asked.code).toBe(1);
  expect(asked.said).toContain("1 person has the role member, which goes: that person keeps");
});

test("undoing an earlier change that brought a role asks when people have it by now", async () => {
  const dir = project("roles:\n  sales: { pages: all }\n", ["sales", "support", "support"]);
  expect((await op(dir, "setRoles", only("sales", "support"))).code).toBe(0);
  const change = head(dir);
  expect((await op(dir, "editSpec", { path: ["app", "name"], value: "Store" })).code).toBe(0);
  const io = captureIo();
  expect(await undoChange(dir, io, change)).toBe(1);
  expect(io.stderr).toContain(HELD);
  expect(await undoChange(dir, captureIo(), change, { yes: true })).toBe(0);
  expect(auth(dir)).not.toContain("support");
});

test("people that cannot be read are never taken for nobody", async () => {
  const dir = project(TWO, []);
  const db = new DatabaseSync(databasePath(dir));
  db.exec('ALTER TABLE "user" RENAME COLUMN role TO unknown_role');
  db.close();
  const at = head(dir);
  const asked = await op(dir, "setRoles", only("sales"));
  expect(asked.code).toBe(1);
  expect(asked.said).toContain(
    "this takes away the role support, and who has it could not be read just now.",
  );
  expect(head(dir)).toBe(at);
});
