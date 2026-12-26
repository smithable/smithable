import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, test } from "vitest";
import { databasePath, snapshotDatabase } from "./database.js";
import { git } from "./git.js";
import type { Outcome } from "./op.js";
import { projectRevision } from "./project-revision.js";
import { captureIo } from "./test-io.js";
import { type UndoPreview, undo, undoLatest } from "./undo.js";

// The tables the app makes for sign-in and its log, as migrated (adapter-tanstack's auth.test.ts
// holds the names undo goes by to the generator's), and one of a model's.
const SIGN_IN = `
  CREATE TABLE user (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, email_verified INTEGER NOT NULL, image TEXT, role TEXT NOT NULL, timezone TEXT, clock TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE TABLE session (id TEXT PRIMARY KEY, expires_at INTEGER NOT NULL, token TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, ip_address TEXT, user_agent TEXT, user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE);
  CREATE TABLE account (id TEXT PRIMARY KEY, account_id TEXT NOT NULL, provider_id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE, password TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE TABLE verification (id TEXT PRIMARY KEY, identifier TEXT NOT NULL, value TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE TABLE invitation (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, role TEXT NOT NULL, token TEXT NOT NULL UNIQUE, invited_by_id TEXT, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);`;
const LOG = `
  CREATE TABLE audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, who TEXT NOT NULL, role TEXT, action TEXT NOT NULL, model TEXT, record_id INTEGER);
  CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT);
  INSERT INTO customers VALUES (1, 'kept');`;
const LATER = Date.now() + 86_400_000;
const PAST = Date.now() - 86_400_000;

const user = (id: string, role = "sales") =>
  `INSERT INTO user VALUES ('${id}', '${id}', '${id}@example.test', 0, NULL, '${role}', NULL, NULL, 1, 1);
   INSERT INTO account VALUES ('a-${id}', '${id}', 'email', '${id}', NULL, 1, 1);`;
const session = (id: string, of: string, until = LATER) =>
  `INSERT INTO session VALUES ('${id}', ${until}, 't-${id}', 1, 1, NULL, NULL, '${of}');`;
const line = (who: string, action: string, model = "NULL") =>
  `INSERT INTO audit_log (at, who, action, model) VALUES (2, '${who}', '${action}', ${model});`;
/** What the app writes when somebody who has an account signs in again. */
const signIn = (id: string, of: string) =>
  `${session(id, of)} ${line(of, "signed in")}
   UPDATE user SET name = 'New name', image = 'p.png', email_verified = 1, updated_at = 2 WHERE id = '${of}';
   UPDATE account SET password = 'x', updated_at = 2 WHERE user_id = '${of}';`;

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A project whose newest change was made with the database as `before` leaves it. */
function project(before = SIGN_IN + LOG + user("ada") + session("s-old", "ada")) {
  const dir = mkdtempSync(join(tmpdir(), "smithable-undo-sign-in-"));
  dirs.push(dir);
  git(dir, ["init", "-q"]);
  git(dir, ["config", "user.email", "test@example.com"]);
  git(dir, ["config", "user.name", "Test"]);
  const commit = (spec: string, message: string) => {
    writeFileSync(join(dir, "smithable.yml"), spec);
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-qm", message]);
  };
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  commit("smithable: 0.1\napp: { name: Shop }\n", "smithable: start of history");
  const path = databasePath(dir);
  mkdirSync(dirname(path), { recursive: true });
  const sql = (text: string) => {
    const db = new DatabaseSync(path);
    try {
      db.exec(text);
    } finally {
      db.close();
    }
  };
  const all = (query: string) => {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      return db
        .prepare(query)
        .all()
        .map((row) => Object.values(row)[0]);
    } finally {
      db.close();
    }
  };
  sql(before);
  snapshotDatabase(dir, "before");
  commit(
    "smithable: 0.1\napp: { name: Store }\n",
    "smithable: Rename\n\nSmithable-Snapshot: before",
  );
  return { dir, sql, all, head: git(dir, ["rev-parse", "HEAD"]).out };
}

/** An undo without a yes: what it asked, or what it said once done. */
async function undone({ dir }: { dir: string }, onPreview?: (preview: UndoPreview) => void) {
  const [io, outcome] = [captureIo(), {} as Outcome];
  const code = await undoLatest(dir, io, { outcome, ...(onPreview ? { onPreview } : {}) });
  return {
    code,
    said: io.stdout,
    asked: outcome.needsConfirm ? outcome.summary : undefined,
    outcome,
  };
}

const GONE = "1 sign-in since the change is gone. Sign in to the preview again.";

test("a sign-in since the change is not asked about, and the answer says to sign in again", async () => {
  const app = project();
  app.sql(signIn("s-new", "ada"));
  const { code, said, asked, outcome } = await undone(app);
  expect([code, asked]).toEqual([0, undefined]);
  expect(said).toContain(GONE);
  expect(outcome).toEqual({ summary: "Undid: Rename.", signInsGone: 1 });
  // Who was signed in before the change still is, and nothing of today's is written into the copy.
  expect(app.all("SELECT id FROM session")).toEqual(["s-old"]);
  expect(app.all("SELECT name FROM user")).toEqual(["ada"]);
  expect(app.all("SELECT action FROM audit_log")).toEqual([]);
});

test("a first sign-in, with an invitation or without, is not asked about either", async () => {
  const invite = (id: string) =>
    `INSERT INTO invitation VALUES ('i-${id}', '${id}@example.test', 'sales', 'k-${id}', NULL, 1, ${LATER});`;
  const app = project(SIGN_IN + LOG + invite("bo"));
  app.sql(`${user("bo")} DELETE FROM invitation; ${line("bo", "invitation accepted", "'User'")}
    ${user("cy")} ${line("cy", "account created", "'User'")} ${signIn("s-bo", "bo")} ${signIn("s-cy", "cy")}
    ${line("cy", "signed out")} ${line("visitor", "sign-in refused", "'User'")}`);
  const { code, said, asked } = await undone(app);
  expect([code, asked]).toEqual([0, undefined]);
  expect(said).toContain("2 sign-ins since the change are gone. Sign in to the preview again.");
  // The invitation is open again, for the same person.
  expect(app.all("SELECT email FROM invitation")).toEqual(["bo@example.test"]);
  expect(app.all("SELECT id FROM user")).toEqual([]);
});

test("without a sign-in since, the session from before the change stays and nothing is said of it", async () => {
  const app = project();
  const { code, said, outcome } = await undone(app);
  expect(code).toBe(0);
  expect(said).not.toContain("sign");
  expect(outcome).toEqual({ summary: "Undid: Rename." });
  expect(app.all("SELECT id FROM session")).toEqual(["s-old"]);
});

test("a session ended since, or of a person removed since, does not come back, and no code does", async () => {
  const code = `INSERT INTO verification VALUES ('v', 'ada@example.test', 'hash', ${LATER}, 1, 1);`;
  const app = project(
    SIGN_IN +
      LOG +
      user("ada") +
      user("bo") +
      user("cy") +
      session("s-ada", "ada") +
      session("s-bo", "bo") +
      session("s-cy", "cy") +
      session("s-late", "cy", PAST) +
      code,
  );
  // Ada signs out; Bo is removed, and the undo asks about that by its line in the log.
  app.sql(`PRAGMA foreign_keys = ON; DELETE FROM session WHERE id = 's-ada';
    ${line("ada", "signed out")} DELETE FROM user WHERE id = 'bo'; ${line("cy", "user removed", "'User'")}`);
  expect((await undone(app)).asked).toBe(
    "Undo also drops 1 record added since the snapshot (audit_log: 1).",
  );
  const io = captureIo();
  expect(await undoLatest(app.dir, io, { yes: true })).toBe(0);
  expect(io.stdout).not.toContain("Sign in to the preview");
  expect(app.all("SELECT id FROM user ORDER BY id")).toEqual(["ada", "bo", "cy"]);
  // One that had expired is as it was: expired.
  expect(app.all("SELECT id FROM session ORDER BY id")).toEqual(["s-cy", "s-late"]);
  expect(app.all("SELECT expires_at FROM session WHERE id = 's-late'")).toEqual([PAST]);
  expect(app.all("SELECT id FROM verification")).toEqual([]);
});

test("a session with a known id and another token is another session", async () => {
  const app = project();
  app.sql("UPDATE session SET token = 'another'");
  expect((await undone(app)).said).toContain(GONE);
  expect(app.all("SELECT id FROM session")).toEqual([]);
});

test("somebody's work beside a sign-in is asked about, and only it", async () => {
  const records = project();
  records.sql(`${signIn("s-new", "ada")} INSERT INTO customers VALUES (2, 'new');`);
  expect((await undone(records)).asked).toBe(
    "Undo also drops 1 record added since the snapshot (customers: 1).",
  );
  const people = project();
  people.sql(`${signIn("s-new", "ada")} UPDATE user SET role = 'admin' WHERE id = 'ada';
    ${line("ada", "role changed", "'User'")}
    INSERT INTO invitation VALUES ('i', 'bo@example.test', 'sales', 'k', NULL, 1, ${LATER});`);
  let terminal: UndoPreview | undefined;
  expect((await undone(people, (next) => (terminal = next))).asked).toBe(
    "Undo also drops 2 records added since the snapshot (audit_log: 1, invitation: 1). It puts back the earlier values of 1 record edited since (user: 1).",
  );
  const outcome: Outcome = {};
  let preview: UndoPreview | undefined;
  const cli = captureIo();
  expect(
    await undoLatest(people.dir, cli, {
      studio: {},
      outcome,
      onPreview: (next) => (preview = next),
    }),
  ).toBe(1);
  expect(cli.stderr).toContain("audit_log: 1");
  expect(preview?.warning).toContain("audit log: 1");
  expect(preview?.warning).not.toContain("audit_log");
  expect(preview?.confirmation).toBe(terminal?.confirmation);
  expect(outcome.summary).toBe(preview?.warning);
  // The time zone somebody chose is their own, not what a provider told.
  const zone = project();
  zone.sql("UPDATE user SET timezone = 'Europe/Mariehamn' WHERE id = 'ada'");
  expect((await undone(zone)).asked).toContain("(user: 1)");
});

test("an undo of the change that turned sign-in on says nothing of signing in", async () => {
  const app = project(LOG);
  app.sql(SIGN_IN + user("ada") + signIn("s-new", "ada"));
  const { code, said, asked } = await undone(app);
  expect([code, asked]).toEqual([0, undefined]);
  expect(said).not.toContain("Sign in");
});

test("a table with a sign-in's name and other columns is counted as any other", async () => {
  const app = project("CREATE TABLE session (id TEXT PRIMARY KEY, topic TEXT);");
  app.sql("INSERT INTO session VALUES ('one', 'Opening')");
  expect((await undone(app)).asked).toBe(
    "Undo also drops 1 record added since the snapshot (session: 1).",
  );
});

test("without today's sessions to compare with, none is left", async () => {
  // Sign-in turned off since: today's database has no such table.
  const off = project();
  off.sql("DROP TABLE session");
  expect((await undone(off)).code).toBe(0);
  expect(off.all("SELECT id FROM session")).toEqual([]);
  // No database at all.
  const none = project();
  rmSync(databasePath(none.dir));
  expect((await undone(none)).code).toBe(0);
  expect(none.all("SELECT id FROM session")).toEqual([]);
});

test("when the sessions cannot be taken out, nothing is undone", async () => {
  // A table that refuses the delete, in the copy.
  const app = project(
    `${SIGN_IN}${LOG}${user("ada")}${session("s-old", "ada")}
     CREATE TRIGGER held BEFORE DELETE ON session BEGIN SELECT RAISE(ABORT, 'held'); END;`,
  );
  app.sql(`DROP TRIGGER held; DELETE FROM session; ${signIn("s-new", "ada")}`);
  const io = captureIo();
  expect(await undoLatest(app.dir, io)).toBe(1);
  expect(io.stderr).toContain("The undo stopped (held). Nothing was undone.");
  expect(git(app.dir, ["rev-parse", "HEAD"]).out).toBe(app.head);
  expect(git(app.dir, ["status", "--porcelain"]).out).toBe("");
  expect(app.all("SELECT id FROM session")).toEqual(["s-new"]);
});

test("Look's own undo goes through after a sign-in alone", async () => {
  const app = project();
  app.sql(signIn("s-new", "ada"));
  const io = captureIo();
  const guard = { change: app.head, revision: projectRevision(app.dir) };
  expect(await undo(app.dir, io, guard, { requirePreview: true }), io.stderr).toBe(0);
  expect(io.stdout).toContain(GONE);
});
