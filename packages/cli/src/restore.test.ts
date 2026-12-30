// Apply this version (docs/design/apply-old-version.md §8): a history made through the
// operation layer, a version applied as a new change, and each refusal leaving the project as it
// was. Generation is the adapter's property; here it is stubbed, so the database is made by hand.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isConfirmed, type KeptRule, keptFingerprint, validateKept } from "@smithable/core";
import { afterEach, expect, test, vi } from "vitest";
import { databasePath } from "./database.js";
import { generate } from "./generate.js";
import { ensureRepository, git } from "./git.js";
import { managedOnDisk } from "./managed.js";
import { runOperation } from "./op.js";
import { projectRevision } from "./project-revision.js";
import { redo } from "./redo.js";
import { keepAccessKeys, planDigest, planText, restore, restorePlan, versions } from "./restore.js";
import { captureIo } from "./test-io.js";
import { undoChange, undoLatest } from "./undo.js";

vi.mock("./generate.js", () => ({ generate: vi.fn(async () => 0) }));

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const SPEC =
  "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Customer:\n    fields:\n      name: string!\n      email: email\n      notes: text\npages:\n  customers: { crud: Customer }\n";

const auth = (extra = "") => `smithableAuth: 0.1
admins: [owner@example.com]
signIn:
  providers: [email]
defaultAccess: shared
defaultRole: sales
roles:
  admin: all
  sales:
    pages: [customers]
${extra}`;

function project(): string {
  const dir = mkdtempSync(join(tmpdir(), "smithable-restore-"));
  roots.push(dir);
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  writeFileSync(join(dir, "smithable.yml"), SPEC);
  writeFileSync(join(dir, "smithable.auth.yml"), auth());
  mkdirSync(join(dir, ".smithable"), { recursive: true });
  writeFileSync(join(dir, ".smithable/files.json"), '{"files":{}}\n');
  ensureRepository(dir);
  return dir;
}

async function op(dir: string, name: string, args: Record<string, unknown>): Promise<string> {
  const io = captureIo();
  const code = await runOperation(dir, io, name, args as never, { yes: true });
  expect(io.stderr, name).toBe("");
  expect(code).toBe(0);
  return head(dir);
}

/** Applies a version and expects it to go through, its words shown when it does not. */
async function applied(dir: string, change: string, flags: { yes?: boolean } = {}): Promise<void> {
  const io = captureIo();
  const code = await restore(dir, io, change, flags);
  expect(io.stderr).toBe("");
  expect(code).toBe(0);
}

const head = (dir: string) => git(dir, ["rev-parse", "HEAD"]).out;
const read = (dir: string, file: string) => readFileSync(join(dir, file), "utf8");

/** A commit of a hand edit, as a change (Studio's editor commits one so). */
function commitEdit(dir: string, file: string, text: string): string {
  mkdirSync(join(dir, file, ".."), { recursive: true });
  writeFileSync(join(dir, file), text);
  git(dir, ["add", "-A"]);
  git(dir, [
    "commit",
    "-q",
    "-m",
    `smithable: Edited ${file}\n\nSmithable-Op: {"op":"editSpec","args":{}}\nSmithable-Snapshot: none\n`,
  ]);
  return head(dir);
}

/** The development database with the tables the tests count in. */
function database(dir: string, sql: string): void {
  mkdirSync(join(dir, "data", "db"), { recursive: true });
  const db = new DatabaseSync(databasePath(dir));
  db.exec(sql);
  db.close();
}

/** The database's tables and rows, which a copy of it keeps (its bytes it need not). */
function dump(dir: string): string {
  const db = new DatabaseSync(databasePath(dir), { readOnly: true });
  try {
    const tables = db
      .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all() as { name: string; sql: string }[];
    return JSON.stringify(
      tables.map((t) => [t.sql, db.prepare(`SELECT * FROM "${t.name}" ORDER BY 1`).all()]),
    );
  } finally {
    db.close();
  }
}

/** Everything a refusal must leave as it was: the head, the folder's state and the files. */
function state(dir: string) {
  return {
    head: head(dir),
    status: git(dir, ["status", "--porcelain"]).out,
    files: managedOnDisk(dir),
    branch: git(dir, ["rev-parse", "--abbrev-ref", "HEAD"]).out,
  };
}

test("§8.1 A → B → undo B → C → apply B: B's files, and B's and C's changes stay in the history", async () => {
  const dir = project();
  const b = await op(dir, "addField", { model: "Customer", field: "phone", type: "string" });
  const bFiles = managedOnDisk(dir);
  expect(await undoLatest(dir, captureIo())).toBe(0);
  const c = await op(dir, "addField", { model: "Customer", field: "level", type: "low | high" });
  // The undone version is listed too.
  expect(versions(dir).find((v) => v.sha === b)?.undone).toBe(true);
  const io = captureIo();
  expect(await restore(dir, io, b.slice(0, 9))).toBe(0);
  expect(io.stderr).toBe("");
  expect(managedOnDisk(dir)).toEqual(bFiles);
  const log = git(dir, ["log", "--format=%H"]).out.split("\n");
  expect(log).toContain(b);
  expect(log).toContain(c);
  const subject = git(dir, ["log", "-1", "--format=%s"]).out;
  expect(subject).toMatch(/^smithable: Applied the version from \d+ \w+, \d\d:\d\d \(after "/);
  const recorded = JSON.parse(
    /^Smithable-Op: (.+)$/m.exec(git(dir, ["log", "-1", "--format=%b"]).out)?.[1] ?? "{}",
  );
  expect(recorded).toMatchObject({ op: "restoreVersion", args: { version: b } });
  // Reopened, the project reads the same files from disk.
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");
  // Applying it again changes nothing, and says so.
  const again = captureIo();
  expect(await restore(dir, again, b)).toBe(1);
  expect(again.stderr).toContain("changes nothing");
});

test("§8.2 a field renamed since the version is renamed back, its values kept", async () => {
  const dir = project();
  const b = await op(dir, "addField", { model: "Customer", field: "phone", type: "string" });
  await op(dir, "renameField", { model: "Customer", from: "phone", to: "mobile" });
  await op(dir, "addField", { model: "Customer", field: "level", type: "int" });
  const plan = restorePlan(dir, b);
  if (typeof plan === "string") throw new Error(plan);
  expect(plan.effects).toContainEqual({
    kind: "rename-field",
    model: "Customer",
    from: "mobile",
    to: "phone",
    storage: "value",
  });
  expect(plan.goes).toEqual(["Customer · level"]);
  expect(plan.comesBack).toEqual([]);
  expect(plan.lost).toEqual([]);
});

test("§8.2 a model renamed since comes back under its old name; a newer model on that name goes", async () => {
  const dir = project();
  const b = await op(dir, "addModel", { model: "Errand", fields: { title: "string!" } });
  await op(dir, "renameModel", { from: "Errand", to: "Chore" });
  await op(dir, "addModel", { model: "Errand", fields: { body: "text" } });
  const plan = restorePlan(dir, b);
  if (typeof plan === "string") throw new Error(plan);
  expect(plan.effects).toContainEqual({ kind: "rename-model", from: "Chore", to: "Errand" });
  expect(plan.goes).toContain("Errand");
  expect(plan.goes).not.toContain("Chore");
});

test("§8.2 a rename undone just before the version and taken back by hand since is renamed back", async () => {
  const dir = project();
  await op(dir, "addField", { model: "Customer", field: "phone", type: "string" });
  await op(dir, "renameField", { model: "Customer", from: "phone", to: "mobile" });
  expect(await undoLatest(dir, captureIo())).toBe(0);
  const b = git(dir, ["rev-parse", "HEAD"]).out.trim();
  git(dir, ["revert", "--no-edit", b]);
  const plan = restorePlan(dir, b);
  if (typeof plan === "string") throw new Error(plan);
  expect(plan.effects).toContainEqual({
    kind: "rename-field",
    model: "Customer",
    from: "mobile",
    to: "phone",
    storage: "value",
  });
  expect(plan.goes).toEqual([]);
});

test("§8.2 a rename from before the version, undone since, is renamed back the other way", async () => {
  const dir = project();
  await op(dir, "addField", { model: "Customer", field: "phone", type: "string" });
  const b = await op(dir, "renameField", { model: "Customer", from: "phone", to: "mobile" });
  expect(await undoLatest(dir, captureIo())).toBe(0);
  const plan = restorePlan(dir, b);
  if (typeof plan === "string") throw new Error(plan);
  expect(plan.effects).toContainEqual({
    kind: "rename-field",
    model: "Customer",
    from: "phone",
    to: "mobile",
    storage: "value",
  });
  expect(plan.goes).toEqual([]);
  expect(plan.comesBack).toEqual([]);
});

test("§8.3 admins, allowed domains and the API stay as today; a rule that widens is in the access block", async () => {
  const dir = project();
  const wide = auth("public:\n  read: [Customer]\n").replace(
    "admins: [owner@example.com]",
    "admins: [owner@example.com, gone@example.com]",
  );
  const b = commitEdit(
    dir,
    "smithable.auth.yml",
    wide.replace(
      "providers: [email]",
      "providers: [email]\n  allowedDomains: [example.com, old.example]",
    ),
  );
  const today = auth().replace(
    "providers: [email]",
    "providers: [email]\n  allowedDomains: [example.com]",
  );
  commitEdit(dir, "smithable.auth.yml", today);
  const plan = restorePlan(dir, b);
  if (typeof plan === "string") throw new Error(plan);
  const text = plan.files["smithable.auth.yml"] ?? "";
  expect(text).toContain("admins: [owner@example.com]\n");
  expect(text).not.toContain("gone@example.com");
  expect(text).not.toContain("old.example");
  expect(text).toContain("read: [Customer]");
  expect(plan.access).toEqual(["Anyone can read Customer again."]);
  // Access that widens asks first, as a loss does.
  const asked = captureIo();
  expect(await restore(dir, asked, b)).toBe(1);
  expect(asked.stderr).toContain("This version lets more in:\n  Anyone can read Customer again.");
  expect(asked.stderr).toContain("--yes");
  expect(await restore(dir, captureIo(), b, { yes: true })).toBe(0);
  expect(read(dir, "smithable.auth.yml")).toContain("read: [Customer]");
  // A key today lacks is taken out of the version's file.
  expect(
    keepAccessKeys(
      "smithableAuth: 0.1\napi: { offer: [Customer] }\nroles: {}\n",
      "smithableAuth: 0.1\nroles: {}\n",
    ),
  ).not.toContain("api");
});

test("a version that opens records to visitors, or brings back a required field, says so and asks", async () => {
  const dir = project();
  const only = (level: string) =>
    auth(`public:\n  read:\n    - Customer: { where: { level: ${level} } }\n`);
  await op(dir, "addField", { model: "Customer", field: "level", type: "gold | silver" });
  const wide = commitEdit(dir, "smithable.auth.yml", only("[gold, silver]"));
  commitEdit(dir, "smithable.auth.yml", only("gold"));
  const opens =
    "Visitors now read Customer records where level is gold or silver, no longer where level is gold.";
  const checked = captureIo();
  expect(await restore(dir, checked, wide, { check: true })).toBe(0);
  expect(checked.stdout).toContain(`Access:\n  ${opens}`);
  const asked = captureIo();
  expect(await restore(dir, asked, wide)).toBe(1);
  expect(asked.stderr).toContain(`This version lets more in:\n  ${opens}`);
  // An agent's yes without the plan is none, and the question names the plan.
  const agent = captureIo();
  expect(await restore(dir, agent, wide, { yes: true, mcp: true })).toBe(1);
  expect(agent.stderr).toContain(opens);
  expect(read(dir, "smithable.auth.yml")).toBe(only("gold"));
  const plan = /confirm: true and plan: "([0-9a-f]{12})"/.exec(agent.stderr)?.[1];
  expect(plan).toBeDefined();
  expect(await restore(dir, captureIo(), wide, { yes: true, mcp: true, plan })).toBe(0);
  expect(read(dir, "smithable.auth.yml")).toBe(only("[gold, silver]"));

  const required = await op(dir, "addField", { model: "Customer", field: "code", type: "string!" });
  await op(dir, "removeField", { model: "Customer", field: "code" });
  const back = captureIo();
  expect(await restore(dir, back, required, { yes: true, mcp: true })).toBe(1);
  expect(back.stderr).toContain("Customer.code is required and has no default.");
  expect(back.stderr).toContain("confirm: true and plan:");
  expect(read(dir, "smithable.yml")).not.toContain("code");
});

test("§8.4 undo right after the apply gives the files and database of before; redo asks again", async () => {
  const dir = project();
  // As the migrations leave it (generate is mocked here): level is there, empty.
  database(
    dir,
    "CREATE TABLE customers (id integer primary key, name text, email text, notes text, level integer);",
  );
  const b = await op(dir, "addField", { model: "Customer", field: "phone", type: "string" });
  await op(dir, "removeField", { model: "Customer", field: "phone" });
  await op(dir, "addField", { model: "Customer", field: "level", type: "int" });
  const before = managedOnDisk(dir);
  const dbBefore = dump(dir);
  await applied(dir, b);
  expect(await undoLatest(dir, captureIo())).toBe(0);
  expect(managedOnDisk(dir)).toEqual(before);
  expect(dump(dir)).toEqual(dbBefore);
  // Now a value in level would be lost: Redo plans again and asks.
  database(dir, "INSERT INTO customers (name, level) VALUES ('Ann', 3);");
  const asked = captureIo();
  expect(await redo(dir, asked)).toBe(1);
  expect(asked.stderr).toContain("This version has no place for: Customer · level (1 value).");
  expect(asked.stderr).toContain("--yes");
  const told = captureIo();
  expect(await redo(dir, told, { yes: true })).toBe(0);
  // Answered beforehand, what goes is still said.
  expect(told.stdout).toContain("This version has no place for: Customer · level (1 value).");
  expect(read(dir, "smithable.yml")).toContain("phone");
});

test("§4.5 a yes is bound to the plan seen: a plan that changed since is refused, MCP needs the plan", async () => {
  const dir = project();
  database(
    dir,
    "CREATE TABLE customers (id integer primary key, name text, email text, notes text, level integer); INSERT INTO customers (name, level) VALUES ('Ann', 3);",
  );
  const b = await op(dir, "addField", { model: "Customer", field: "phone", type: "string" });
  await op(dir, "removeField", { model: "Customer", field: "phone" });
  await op(dir, "addField", { model: "Customer", field: "level", type: "int" });
  const checked = captureIo();
  expect(await restore(dir, checked, b, { check: true })).toBe(0);
  const seen = /Plan ([0-9a-f]{12}): to apply this plan, run again with --yes --plan \1\./.exec(
    checked.stdout,
  )?.[1];
  expect(seen).toBeDefined();
  // Through MCP, confirm without the plan asks again and names it, with all the plan binds.
  const agent = captureIo();
  expect(await restore(dir, agent, b, { yes: true, mcp: true })).toBe(1);
  expect(agent.stderr).toContain(`confirm: true and plan: "${seen}"`);
  expect(agent.stderr).toContain("Comes back:");
  // An empty plan is a plan that does not match, never no plan.
  expect(await restore(dir, captureIo(), b, { yes: true, plan: "" })).toBe(1);
  // The app changes after the plan was seen: applying the version now also brings notes back.
  await op(dir, "removeField", { model: "Customer", field: "notes" });
  const late = captureIo();
  expect(await restore(dir, late, b, { yes: true, plan: seen })).toBe(1);
  expect(late.stderr).toContain(`changed since plan ${seen} was seen; nothing was changed`);
  const now = /--yes --plan ([0-9a-f]{12}) to apply this/.exec(late.stderr)?.[1];
  expect(now).toBeDefined();
  expect(now).not.toBe(seen);
  expect(read(dir, "smithable.yml")).not.toContain("phone");
  expect(await restore(dir, captureIo(), b, { yes: true, plan: now, mcp: true })).toBe(0);
  expect(read(dir, "smithable.yml")).toContain("phone");
});

test("Studio binds Apply to the revision and plan it showed and never agrees to a loss", async () => {
  const dir = project();
  const older = commitEdit(dir, "smithable.auth.yml", auth("  support:\n    pages: [customers]\n"));
  commitEdit(dir, "smithable.auth.yml", auth());
  await op(dir, "addField", { model: "Customer", field: "level", type: "int" });
  database(
    dir,
    `CREATE TABLE customers (id integer primary key, name text, email text, notes text, level integer);
    INSERT INTO customers (name) VALUES ('Ann');
    CREATE TABLE "user" (id text primary key, role text);`,
  );
  const revision = projectRevision(dir);
  const io = captureIo();
  const reviews: { output: string; plan?: string }[] = [];
  const studio = (review: (typeof reviews)[number]) => reviews.push(review);
  const was = state(dir);
  expect(
    await restore(dir, io, older, { check: true, expectedRevision: "0".repeat(64), studio }),
  ).toBe(1);
  expect(io.stderr).toContain("The app changed while you were looking");
  expect(reviews).toHaveLength(0);
  expect(await restore(dir, io, older, { check: true, expectedRevision: revision, studio })).toBe(
    0,
  );
  const first = reviews.at(-1);
  expect(first?.output).toContain("The role support comes back; nobody has it now.");
  expect(first?.plan).toMatch(/^[0-9a-f]{12}$/);

  database(dir, `INSERT INTO "user" VALUES ('u1', 'support');`);
  expect(
    await restore(dir, io, older, {
      yes: true,
      expectedRevision: revision,
      plan: first?.plan,
      studio,
    }),
  ).toBe(1);
  expect(state(dir)).toEqual(was);
  const changed = reviews.at(-1);
  expect(changed?.output).toContain("The role support comes back; 1 person has it.");
  expect(changed?.plan).toMatch(/^[0-9a-f]{12}$/);
  expect(changed?.plan).not.toBe(first?.plan);

  database(dir, "UPDATE customers SET level = 3;");
  const lossy = restorePlan(dir, older);
  if (typeof lossy === "string") throw new Error(lossy);
  expect(
    await restore(dir, io, older, {
      yes: true,
      expectedRevision: revision,
      plan: planDigest(lossy),
      studio,
    }),
  ).toBe(1);
  expect(reviews.at(-1)).toEqual({
    output: expect.stringContaining(
      "This version was not applied because it would delete saved values.",
    ),
  });
  expect(reviews.at(-1)?.output).toContain(
    "This version has no place for: Customer · level (1 value).",
  );
  expect(state(dir)).toEqual(was);

  database(dir, "UPDATE customers SET level = NULL;");
  expect(
    await restore(dir, io, older, {
      yes: true,
      expectedRevision: revision,
      plan: changed?.plan,
      studio,
    }),
  ).toBe(0);
  expect(head(dir)).not.toBe(was.head);
});

test("§6 undo of an apply whose database copy is gone goes forward, and says the values stay lost", async () => {
  const dir = project();
  database(
    dir,
    "CREATE TABLE customers (id integer primary key, name text, email text, notes text, level integer); INSERT INTO customers (name, level) VALUES ('Ann', 3);",
  );
  const b = await op(dir, "addField", { model: "Customer", field: "phone", type: "string" });
  await op(dir, "removeField", { model: "Customer", field: "phone" });
  await op(dir, "addField", { model: "Customer", field: "level", type: "int" });
  const before = read(dir, "smithable.yml");
  await applied(dir, b, { yes: true });
  const snapshot = /^Smithable-Snapshot: (.+)$/m.exec(
    git(dir, ["log", "-1", "--format=%b"]).out,
  )?.[1];
  expect(snapshot).toBeTruthy();
  rmSync(join(dir, "data", ".smithable", "snapshots", `${snapshot}.db`));
  const io = captureIo();
  expect(await undoLatest(dir, io, { yes: true })).toBe(0);
  expect(io.stdout).toContain("do not come back");
  expect(git(dir, ["log", "-1", "--format=%s"]).out).toMatch(
    /^Revert "smithable: Applied the version/,
  );
  expect(read(dir, "smithable.yml")).toBe(before);
});

test("§8.5 undo of the apply after a later change takes its sample files back too", async () => {
  const dir = project();
  const b = commitEdit(dir, "samples/Customer.yml", "- name: Ann\n");
  rmSync(join(dir, "samples"), { recursive: true });
  git(dir, ["add", "-A"]);
  git(dir, [
    "commit",
    "-q",
    "-m",
    'smithable: Removed the samples\n\nSmithable-Op: {"op":"editSpec","args":{}}\nSmithable-Snapshot: none\n',
  ]);
  await applied(dir, b);
  const apply = head(dir);
  expect(read(dir, "samples/Customer.yml")).toBe("- name: Ann\n");
  await op(dir, "addField", { model: "Customer", field: "level", type: "int" });
  const io = captureIo();
  expect(await undoChange(dir, io, apply)).toBe(0);
  expect(io.stderr).toBe("");
  expect(managedOnDisk(dir)["samples/Customer.yml"]).toBeUndefined();
  expect(read(dir, "smithable.yml")).toContain("level");
});

// Its own time: about 20 steps (ten refusals), each git and database work, none over 200 ms; 1.3 s
// alone (2026-11-24), 5.3 s in CI's full run under load (run 45436871000), past the 5 s default.
// 23 s in a loaded gate while pnpm installed beside it (2026-12-11, T3006): 60 s is for a hang only.
test("§8.6 each refusal leaves the folder, the database and the history as they were", {
  timeout: 60_000,
}, async () => {
  const dir = project();
  database(
    dir,
    `CREATE TABLE customers (id integer primary key, name text, email text, notes text, level integer);
    INSERT INTO customers (name, level) VALUES ('Ann', 3);
    CREATE TABLE "user" (id text primary key, role text); INSERT INTO "user" VALUES ('u1', 'support'), ('u2', 'support');`,
  );
  const b = await op(dir, "addField", { model: "Customer", field: "phone", type: "string" });
  await op(dir, "addField", { model: "Customer", field: "level", type: "int" });
  commitEdit(dir, "smithable.auth.yml", auth("  support:\n    pages: [customers]\n"));
  const dbBefore = dump(dir);
  const refused = async (
    why: string,
    change: string,
    flags: Parameters<typeof restore>[3] = {},
  ) => {
    const was = state(dir);
    const io = captureIo();
    expect(await restore(dir, io, change, flags)).toBe(1);
    expect(io.stderr).toContain(why);
    expect(state(dir)).toEqual(was);
    expect(dump(dir)).toEqual(dbBefore);
  };
  // A loss and a role people hold ask first.
  const io = captureIo();
  expect(await restore(dir, io, b)).toBe(1);
  expect(io.stderr).toContain("This version has no place for: Customer · level (1 value).");
  expect(io.stderr).toContain("The role support is not in this version; 2 people have it.");
  await refused("no place", b);
  const lossy = restorePlan(dir, b);
  if (typeof lossy === "string") throw new Error(lossy);
  await refused("The role support is not in this version; 2 people have it.", b, {
    yes: true,
    expectedRevision: projectRevision(dir),
    plan: planDigest(lossy),
    studio: (review) => expect(review.plan).toBeUndefined(),
  });
  // No such version.
  await refused("No version #999", "#999");
  // Uncommitted work.
  writeFileSync(join(dir, "smithable.ux.yml"), "smithableUx: 0.1\n");
  const dirty = captureIo();
  expect(await restore(dir, dirty, b)).toBe(1);
  expect(dirty.stderr).toContain("Commit or discard these changes first");
  rmSync(join(dir, "smithable.ux.yml"));
  // A version that does not validate with today's files.
  const broken = commitEdit(dir, "smithable.yml", `${SPEC}  ghosts: { crud: Ghost }\n`);
  git(dir, ["revert", "--no-edit", broken]);
  await refused("does not fit the app as it is today", broken.slice(0, 8));
  // Without today's sign-in settings there is nothing to keep them from.
  const noAuth = captureIo();
  rmSync(join(dir, "smithable.auth.yml"));
  git(dir, ["commit", "-qam", "no auth"]);
  expect(await restore(dir, noAuth, b, { yes: true })).toBe(1);
  expect(noAuth.stderr).toContain("has no smithable.auth.yml");
  git(dir, ["revert", "--no-edit", "HEAD"]);
  // A stale revision.
  await refused("The app changed while you were looking", b, {
    yes: true,
    expectedRevision: "0".repeat(40),
  });
  // A failure forced at a later step (the generator) rolls the change back whole.
  const { generate } = await import("./generate.js");
  vi.mocked(generate).mockResolvedValueOnce(1);
  await refused("", b, { yes: true });
  // Records that cannot be counted are never taken as none to lose.
  database(dir, "ALTER TABLE customers RENAME TO customers_away;");
  const unread = captureIo();
  expect(await restore(dir, unread, b, { yes: true })).toBe(1);
  expect(unread.stderr).toContain("could not be read");
});

test("§8.8 a fix branch is refused; two requests at once make one change", async () => {
  const dir = project();
  const b = await op(dir, "addField", { model: "Customer", field: "phone", type: "string" });
  await op(dir, "addField", { model: "Customer", field: "level", type: "int" });
  git(dir, ["checkout", "-q", "-b", "fix/broken"]);
  const io = captureIo();
  expect(await restore(dir, io, b, { yes: true })).toBe(1);
  expect(io.stderr).toContain("fix broken");
  git(dir, ["checkout", "-q", "-"]);
  const count = () => git(dir, ["rev-list", "--count", "HEAD"]).out;
  const was = Number(count());
  const results = await Promise.all([
    restore(dir, captureIo(), b, { yes: true }),
    restore(dir, captureIo(), b, { yes: true }),
  ]);
  expect(results.filter((r) => r === 0)).toHaveLength(1);
  expect(Number(count())).toBe(was + 1);
});

test("§8.2 a renamed model removed since is not the one a newer model on its name is", async () => {
  const dir = project();
  const b = await op(dir, "addModel", { model: "Errand", fields: { title: "string!" } });
  await op(dir, "renameModel", { from: "Errand", to: "Chore" });
  commitEdit(dir, "smithable.yml", SPEC);
  await op(dir, "addModel", { model: "Errand", fields: { body: "text" } });
  await op(dir, "addModel", { model: "Chore", fields: { due: "date" } });
  const plan = restorePlan(dir, b);
  if (typeof plan === "string") throw new Error(plan);
  expect(plan.effects.filter((e) => e.kind === "rename-model")).toEqual([]);
  expect(plan.goes).toContain("Chore");
});

test("§8.2 a renamed field removed since is not the one a newer field on its name is", async () => {
  const dir = project();
  const b = await op(dir, "addField", { model: "Customer", field: "phone", type: "string" });
  await op(dir, "renameField", { model: "Customer", from: "phone", to: "mobile" });
  await op(dir, "removeField", { model: "Customer", field: "mobile" });
  await op(dir, "addField", { model: "Customer", field: "phone", type: "string" });
  await op(dir, "addField", { model: "Customer", field: "mobile", type: "string" });
  const plan = restorePlan(dir, b);
  if (typeof plan === "string") throw new Error(plan);
  expect(plan.effects.filter((e) => e.kind === "rename-field")).toEqual([]);
});

test("§8.2 an undo whose change Git cannot find refuses: what was renamed is not known", async () => {
  const dir = project();
  const b = await op(dir, "addField", { model: "Customer", field: "phone", type: "string" });
  git(dir, [
    "commit",
    "-q",
    "--allow-empty",
    "-m",
    `Revert "gone"\n\nThis reverts commit ${"0".repeat(40)}.\n`,
  ]);
  const plan = restorePlan(dir, b);
  expect(plan).toMatch(/could not be followed/);
});

test("§8.2 a renamed field removed and added again in one batch is a newer one, not renamed back", async () => {
  const dir = project();
  const b = await op(dir, "addField", { model: "Customer", field: "phone", type: "string" });
  await op(dir, "renameField", { model: "Customer", from: "phone", to: "mobile" });
  await op(dir, "batch", {
    operations: [
      { op: "removeField", args: { model: "Customer", field: "mobile" } },
      { op: "addField", args: { model: "Customer", field: "mobile", type: "string" } },
    ],
  });
  const plan = restorePlan(dir, b);
  if (typeof plan === "string") throw new Error(plan);
  expect(plan.effects.filter((e) => e.kind === "rename-field")).toEqual([]);
});

test("§8.2 a change since the version whose models cannot be read refuses", async () => {
  const dir = project();
  const b = await op(dir, "addField", { model: "Customer", field: "phone", type: "string" });
  const now = read(dir, "smithable.yml");
  commitEdit(dir, "smithable.yml", "smithable: 0.1\napp: { name: Shop }\nmodels: []\n");
  commitEdit(dir, "smithable.yml", now);
  expect(restorePlan(dir, b)).toMatch(/could not be followed/);
});

/** An app with a deadline for cancelling, `until` its line in the capacity. */
const booking = (until: string) => `smithable: 0.1
app: { name: Studio }
models:
  Lesson:
    fields:
      title: string!
      startsAt: datetime!
      seats: int!
  Booking:
    fields:
      lesson: Lesson!
    capacity:
      per: lesson
      max: lesson.seats
${until}pages:
  customers: { crud: Booking }
`;
const until = (dir: string, value: string | null) =>
  op(dir, "editSpec", { path: ["models", "Booking", "capacity", "cancelUntil"], value });
const keptRule = (dir: string) =>
  validateKept({ path: "smithable.kept.yml", text: read(dir, "smithable.kept.yml") })
    .rules[0] as KeptRule;
/** Keeps and confirms a rule about the date a deadline counts from. */
async function keep(dir: string, date = "lesson.startsAt"): Promise<void> {
  await op(dir, "keepRule", {
    name: "late",
    about: "Booking.capacity.cancelUntil",
    as: "sales",
    says: "Until the lesson starts.",
    examples: [
      [`1 hour before ${date}`, "allowed"],
      [date, "refused"],
    ].map(([at, answer]) => ({
      at,
      // biome-ignore lint/suspicious/noThenProperty: the file's own word, a text and never called.
      then: answer,
    })),
  });
  await op(dir, "confirmRule", {
    name: "late",
    of: keptFingerprint(keptRule(dir)),
    on: "2026-12-22",
  });
}

test("the rules the owner keeps are today's in any version, followed to its names", async () => {
  const dir = project();
  const open = commitEdit(dir, "smithable.yml", booking(""));
  commitEdit(dir, "smithable.yml", booking("      cancelUntil: lesson.startsAt\n"));
  await keep(dir);
  await op(dir, "renameModel", { from: "Booking", to: "Place" });
  await op(dir, "renameField", { model: "Lesson", from: "startsAt", to: "begins" });
  expect(keptRule(dir).about).toBe("Place.capacity.cancelUntil");
  // A version from before the rule was kept, and before its names: today's rule, on those names.
  // What it turns is said before anything is applied, and is part of what is agreed to.
  const plan = restorePlan(dir, open);
  if (typeof plan === "string") throw new Error(plan);
  expect(plan.kept).toEqual([
    "You asked to keep: “Until the lesson starts.” As the lesson starts: you said a sales may not cancel. After this change they may.",
  ]);
  expect(planText(plan)).toContain("Rules you keep:\n  You asked to keep:");
  expect(planDigest(plan)).not.toBe(planDigest({ ...plan, kept: [] }));
  await applied(dir, open);
  expect(keptRule(dir).about).toBe("Booking.capacity.cancelUntil");
  expect(keptRule(dir).examples.map((e) => e.at)).toEqual([
    "1 hour before lesson.startsAt",
    "lesson.startsAt",
  ]);
  expect(isConfirmed(keptRule(dir))).toBe(true);
  expect(read(dir, "smithable.yml")).not.toContain("cancelUntil");
  // Undone, it is as it was; and a rule dropped since is not brought back by a version that had it.
  const io = captureIo();
  expect(await undoLatest(dir, io)).toBe(0);
  expect(keptRule(dir).about).toBe("Place.capacity.cancelUntil");
  const had = head(dir);
  await op(dir, "dropRule", { name: "late" });
  await op(dir, "addField", { model: "Lesson", field: "room", type: "string" });
  await applied(dir, had);
  expect(read(dir, "smithable.kept.yml")).not.toContain("late");
});

test("a yes does not pass to a field or a role made again since the version", async () => {
  const dir = project();
  const old = commitEdit(dir, "smithable.yml", booking("      cancelUntil: lesson.startsAt\n"));
  await until(dir, null);
  await op(dir, "removeField", { model: "Lesson", field: "startsAt" });
  await op(dir, "addField", { model: "Lesson", field: "startsAt", type: "datetime" });
  await until(dir, "lesson.startsAt");
  await keep(dir);
  expect(isConfirmed(keptRule(dir))).toBe(true);
  const plan = restorePlan(dir, old);
  if (typeof plan === "string") throw new Error(plan);
  expect(plan.kept[0]).toContain("It must be confirmed again.");
  await applied(dir, old, { yes: true });
  expect(keptRule(dir).confirmed).toBeUndefined();

  const roles = project();
  const before = commitEdit(
    roles,
    "smithable.yml",
    booking("      cancelUntil: lesson.startsAt\n"),
  );
  const bare = auth()
    .replace("defaultRole: sales\n", "")
    .replace(/ {2}sales:[\s\S]*/, "");
  commitEdit(roles, "smithable.auth.yml", bare);
  commitEdit(roles, "smithable.auth.yml", auth());
  await keep(roles);
  await op(roles, "addField", { model: "Lesson", field: "room", type: "string" });
  await applied(roles, before, { yes: true });
  expect(keptRule(roles).confirmed).toBeUndefined();
});

test("undoing an earlier change takes the yes with what it takes away, and brings no old yes back", async () => {
  const dir = project();
  commitEdit(dir, "smithable.yml", booking("      cancelUntil: lesson.startsAt\n"));
  const added = await op(dir, "addField", { model: "Lesson", field: "opensAt", type: "datetime" });
  await until(dir, "lesson.opensAt");
  await keep(dir, "lesson.opensAt");
  await until(dir, "lesson.startsAt");
  const io = captureIo();
  expect(await undoChange(dir, io, added, { yes: true })).toBe(0);
  expect(keptRule(dir).examples[1]?.at).toBe("lesson.opensAt");
  expect(keptRule(dir).confirmed).toBeUndefined();

  const other = project();
  commitEdit(other, "smithable.yml", booking("      cancelUntil: lesson.startsAt\n"));
  await keep(other);
  const dropped = await op(other, "dropRule", { name: "late" });
  await op(other, "addField", { model: "Lesson", field: "room", type: "string" });
  expect(await undoChange(other, captureIo(), dropped, { yes: true })).toBe(0);
  expect(keptRule(other).says).toBe("Until the lesson starts.");
  expect(keptRule(other).confirmed).toBeUndefined();
});

test("a yes does not pass to what one batch took away and made again", async () => {
  const roles = { sales: "Works with customers." };
  const field = ["models", "Lesson", "fields", "startsAt"];
  const batches = [
    [
      { op: "setRoles", args: { roles: { other: "Someone else." } } },
      { op: "setRoles", args: { roles } },
    ],
    [
      {
        op: "editSpec",
        args: { path: ["models", "Booking", "capacity", "cancelUntil"], value: null },
      },
      { op: "editSpec", args: { path: field, value: null } },
      { op: "editSpec", args: { path: field, value: "datetime!" } },
      {
        op: "editSpec",
        args: { path: ["models", "Booking", "capacity", "cancelUntil"], value: "lesson.startsAt" },
      },
    ],
  ];
  for (const operations of batches) {
    const dir = project();
    const old = commitEdit(dir, "smithable.yml", booking("      cancelUntil: lesson.startsAt\n"));
    await op(dir, "batch", { operations });
    await keep(dir);
    expect(isConfirmed(keptRule(dir))).toBe(true);
    await op(dir, "addField", { model: "Lesson", field: "room", type: "string" });
    const plan = restorePlan(dir, old);
    if (typeof plan === "string") throw new Error(plan);
    expect(plan.kept[0]).toContain("It must be confirmed again.");
    const io = captureIo();
    expect(await restore(dir, io, old, { yes: true })).toBe(0);
    expect(io.stdout).toContain("Rules you keep:\n  You asked to keep:");
    expect(keptRule(dir).confirmed).toBeUndefined();
  }
});

test("what a version does to a kept rule is said before the answer is asked for", async () => {
  const dir = project();
  const wide = `public:\n  read: [Lesson]\n`;
  commitEdit(dir, "smithable.yml", booking(""));
  const old = commitEdit(dir, "smithable.auth.yml", auth(wide));
  commitEdit(dir, "smithable.auth.yml", auth());
  await until(dir, "lesson.startsAt");
  await keep(dir);
  const asked = captureIo();
  expect(await restore(dir, asked, old)).toBe(1);
  expect(asked.stderr).toContain("This version lets more in:");
  expect(asked.stderr).toContain("Rules you keep:\n  You asked to keep:");
});

test("a version follows the live date when the other answers' date is gone", async () => {
  const dir = project();
  const old = commitEdit(dir, "smithable.yml", booking("      cancelUntil: lesson.startsAt\n"));
  await op(dir, "renameField", { model: "Lesson", from: "startsAt", to: "endsAt" });
  await op(dir, "addField", { model: "Lesson", field: "startsAt", type: "datetime" });
  await keep(dir, "lesson.endsAt");
  await op(dir, "keepRule", {
    name: "late",
    about: "Booking.capacity.cancelUntil",
    as: "sales",
    says: "Until the lesson starts.",
    // biome-ignore lint/suspicious/noThenProperty: the file's own word, a text and never called.
    examples: [{ at: "lesson.startsAt", then: "allowed" }],
  });
  await op(dir, "removeField", { model: "Lesson", field: "startsAt" });
  await applied(dir, old, { yes: true });
  expect(keptRule(dir).examples).toEqual([
    { at: "1 hour before lesson.startsAt", answer: "allowed" },
    { at: "lesson.startsAt", answer: "refused" },
  ]);
  expect(keptRule(dir).confirmed).toBeUndefined();
});

test("undoing an earlier rename keeps the yes, under the name it goes back to", async () => {
  for (const since of [false, true]) {
    const dir = project();
    commitEdit(dir, "smithable.yml", booking("      cancelUntil: lesson.startsAt\n"));
    if (!since) await keep(dir);
    const operations = [
      { op: "renameModel", args: { from: "Lesson", to: "Class" } },
      { op: "renameField", args: { model: "Class", from: "startsAt", to: "beginsAt" } },
    ];
    const renamed = await op(dir, "batch", { operations });
    // A rule made since the rename is in no commit the undo takes back, and follows all the same.
    if (since) await keep(dir, "lesson.beginsAt");
    expect(keptRule(dir).examples[1]?.at).toBe("lesson.beginsAt");
    await op(dir, "editSpec", { path: ["app", "name"], value: "Classes" });
    const io = captureIo();
    expect(await undoChange(dir, io, renamed, { yes: true }), io.stderr).toBe(0);
    expect(keptRule(dir).examples[1]?.at).toBe("lesson.startsAt");
    expect(isConfirmed(keptRule(dir))).toBe(true);
  }
});

test("undoing a batch that gave an old name to a new field asks again", async () => {
  const away = { op: "renameField", args: { model: "Lesson", from: "startsAt", to: "beginsAt" } };
  const gone = [
    {
      op: "editSpec",
      args: { path: ["models", "Booking", "capacity", "cancelUntil"], value: null },
    },
    { op: "removeField", args: { model: "Lesson", field: "startsAt" } },
  ];
  const made = {
    op: "addField",
    args: { model: "Lesson", field: "startsAt", type: "datetime" },
  };
  const deadline = {
    op: "editSpec",
    args: { path: ["models", "Booking", "capacity", "cancelUntil"], value: "lesson.startsAt" },
  };
  for (const first of [[away], gone]) {
    const dir = project();
    commitEdit(dir, "smithable.yml", booking("      cancelUntil: lesson.startsAt\n"));
    const batch = await op(dir, "batch", { operations: [...first, made, deadline] });
    await keep(dir);
    expect(isConfirmed(keptRule(dir))).toBe(true);
    await op(dir, "editSpec", { path: ["app", "name"], value: "Classes" });
    const io = captureIo();
    expect(await undoChange(dir, io, batch, { yes: true }), io.stderr).toBe(0);
    expect(keptRule(dir).confirmed).toBeUndefined();
  }
});

test("a version applied may have changed what a name means: undoing or crossing it asks again", async () => {
  const line = booking("      cancelUntil: lesson.startsAt\n");
  for (const how of ["undo", "version"]) {
    const dir = project();
    const old = commitEdit(dir, "smithable.yml", line);
    await until(dir, null);
    await op(dir, "removeField", { model: "Lesson", field: "startsAt" });
    await op(dir, "addField", { model: "Lesson", field: "startsAt", type: "datetime" });
    const second = await until(dir, "lesson.startsAt");
    await applied(dir, old, { yes: true });
    const version = head(dir);
    await keep(dir);
    expect(isConfirmed(keptRule(dir))).toBe(true);
    await op(dir, "editSpec", { path: ["app", "name"], value: "Classes" });
    const io = captureIo();
    if (how === "undo")
      expect(await undoChange(dir, io, version, { yes: true }), io.stderr).toBe(0);
    else await applied(dir, second, { yes: true });
    expect(keptRule(dir).confirmed).toBeUndefined();
  }
});

test("a version with another type for a field names the values that do not fit, and converts the others (T5411)", async () => {
  const dir = project();
  const type = (to: string) =>
    op(dir, "changeField", { model: "Customer", field: "notes", type: to });
  const numbers = await type("int");
  await type("text");
  mkdirSync(join(databasePath(dir), ".."), { recursive: true });
  const run = (sql: string) => {
    const db = new DatabaseSync(databasePath(dir));
    db.exec(sql);
    db.close();
  };
  run(
    "CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, email TEXT, notes TEXT); INSERT INTO customers VALUES (1, 'Ada', NULL, '8'), (2, 'Bo', NULL, 'many')",
  );
  const lost = () => {
    const plan = restorePlan(dir, numbers);
    return typeof plan === "string" ? plan : plan.lost.map((l) => l.says);
  };
  expect(lost()).toEqual(["Customer · notes (1 value that does not fit the type it has there)"]);
  const io = captureIo();
  expect(await restore(dir, io, numbers, {})).toBe(1);
  expect(io.stderr).toContain("1 value that does not fit");
  // With none to lose here a published app may have one all the same; its migration converts.
  run("UPDATE customers SET notes = '9' WHERE id = 2");
  expect(lost()).toEqual([]);
  const asked = captureIo();
  expect(await restore(dir, asked, numbers, {})).toBe(1);
  expect(asked.stderr).toContain(
    "Customer.notes gets a different type. The records of an app that is already published are not counted here: a value there that does not fit is cleared or changed.",
  );
  const plan = restorePlan(dir, numbers);
  expect(typeof plan === "string" ? plan : planText(plan)).toContain(
    "No record here loses a value.",
  );
  await applied(dir, numbers, { yes: true });
  const { migration } = vi.mocked(generate).mock.lastCall?.[2] ?? {};
  expect(migration?.converts?.map((c) => [c.table, c.column])).toEqual([["customers", "notes"]]);
});
