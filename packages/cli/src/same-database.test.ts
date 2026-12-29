// The dev database put back while an app has it open: the app reads it at once, and what it writes
// from then on is in the file that its next start opens.
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, expect, onTestFinished, test, vi } from "vitest";
import { databasePath, restoreDatabase, snapshotDatabase } from "./database.js";
import type { GenerateFlags } from "./generate.js";
import { ensureRepository, git } from "./git.js";
import { runOperation } from "./op.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { type StudioUndoWords, undoLatest } from "./undo.js";

const during = vi.hoisted(() => ({ run: (_flags: GenerateFlags): number => 0 }));
vi.mock("./generate.js", async (actual) => ({
  ...(await actual<typeof import("./generate.js")>()),
  generate: vi.fn(async (_dir: string, _io: unknown, flags: GenerateFlags) => during.run(flags)),
}));
const inserting = vi.hoisted(() => ({ before: () => {} }));
const reopen = vi.hoisted(() => ({ fails: false, calls: 0 }));
vi.mock("./tree-files.js", async (actual) => {
  const real = await actual<typeof import("./tree-files.js")>();
  return {
    ...real,
    markChanged: (path: string) => {
      reopen.calls++;
      if (reopen.fails) throw new Error("fixture cannot touch the database module");
      real.markChanged(path);
    },
  };
});
vi.mock("./import.js", async (actual) => {
  const real = await actual<typeof import("./import.js")>();
  return {
    ...real,
    insertImport: (...args: Parameters<typeof real.insertImport>) => {
      inserting.before();
      return real.insertImport(...args);
    },
  };
});

let dir = "";
/** The running app's connection, and its file as it was at the start. */
let app: DatabaseSync;
let file = 0;
const enter = (reference: string) =>
  app.prepare("INSERT INTO gifts (reference, payer) VALUES (?, 'Ada')").run(reference);
const references = (db: DatabaseSync) =>
  db
    .prepare("SELECT reference FROM gifts ORDER BY id")
    .all()
    .map((row) => row.reference);
/** What the app's next start reads, once the app has read and written on. */
function next(): unknown[] {
  expect(statSync(databasePath(dir)).ino).toBe(file);
  enter("later");
  const db = new DatabaseSync(databasePath(dir));
  try {
    expect(db.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
    return references(db);
  } finally {
    db.close();
  }
}
const importing = (io: ReturnType<typeof captureIo>, text: string) =>
  runOperation(dir, io, "importRecords", { model: "Gift", text }, { yes: true });

beforeEach(() => {
  during.run = () => 0;
  inserting.before = () => {};
  reopen.fails = false;
  reopen.calls = 0;
  dir = tempDir("smithable-same-database-");
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Gifts }\nmodels:\n  Gift: { fields: { reference: { type: string!, unique: app }, payer: string! } }\npages:\n  gifts: { crud: Gift }\n",
  );
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  ensureRepository(dir);
  mkdirSync(join(dir, "data/db"), { recursive: true });
  app = new DatabaseSync(databasePath(dir));
  onTestFinished(() => app.close());
  // As the app opens it (src/db/index.ts).
  app.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE gifts (id INTEGER PRIMARY KEY, reference TEXT NOT NULL UNIQUE, payer TEXT NOT NULL,
      created_at INTEGER, updated_at INTEGER);`);
  enter("first");
  file = statSync(databasePath(dir)).ino;
});

test("an import that is refused leaves the database as it is, with what was entered meanwhile", async () => {
  during.run = () => {
    enter("meanwhile");
    return 0;
  };
  const io = captureIo();
  // The value is available for preview and taken while the change is prepared.
  expect(await importing(io, "reference,payer\nnew,Bo\nmeanwhile,Bo\n")).not.toBe(0);
  expect(io.stderr).toContain("Nothing was changed.");
  expect(io.stderr).not.toContain("snapshot");
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");
  expect(next()).toEqual(["first", "meanwhile", "later"]);
});

test("an import says in its marker that it writes in the database, before it does", async () => {
  const marker = () =>
    JSON.parse(readFileSync(join(dir, ".git/smithable-op-in-progress.json"), "utf8")).wrote;
  const wrote: unknown[] = [];
  during.run = () => {
    wrote.push(marker());
    return 0;
  };
  inserting.before = () => void wrote.push(marker());
  const io = captureIo();
  expect(await importing(io, "reference,payer\nnew,Bo\n"), io.stderr).toBe(0);
  expect(wrote).toEqual([false, true]);
});

test("an import whose commit fails takes its rows out again", async () => {
  const branch = git(dir, ["symbolic-ref", "HEAD"]).out;
  during.run = () => {
    writeFileSync(join(dir, ".git", `${branch}.lock`), "");
    return 0;
  };
  const io = captureIo();
  expect(await importing(io, "reference,payer\nnew,Bo\n")).not.toBe(0);
  expect(io.stderr).toContain("Could not commit the change");
  expect(io.stderr).not.toContain("gone");
  expect(next()).toEqual(["first", "later"]);
});

test("a change whose migration fails puts the database back into the file the app has open", async () => {
  during.run = ({ migration }) => {
    const db = new DatabaseSync(databasePath(dir));
    db.exec("ALTER TABLE gifts ADD COLUMN phone TEXT; DELETE FROM gifts");
    db.close();
    if (migration) migration.outcome = "failed";
    return 1;
  };
  const io = captureIo();
  const args = { model: "Gift", field: "phone", type: "phone" };
  expect(await runOperation(dir, io, "addField", args, { yes: true })).not.toBe(0);
  expect(io.stderr).toContain("Migrating the development database failed. Nothing was changed.");
  expect(Object.keys(app.prepare("SELECT * FROM gifts").get() ?? {})).not.toContain("phone");
  expect(next()).toEqual(["first", "later"]);
});

test("what is entered while a change runs stays when it fails before its migration is in", async () => {
  during.run = ({ migration }) => {
    enter("meanwhile");
    // A migration that fails takes itself back.
    const db = new DatabaseSync(databasePath(dir));
    db.exec("BEGIN; ALTER TABLE gifts ADD COLUMN phone TEXT; ROLLBACK");
    db.close();
    if (migration) migration.outcome = "failed";
    return 1;
  };
  const io = captureIo();
  const args = { model: "Gift", field: "phone", type: "phone" };
  expect(await runOperation(dir, io, "addField", args, { yes: true })).not.toBe(0);
  expect(io.stderr).not.toContain("gone");
  expect(next()).toEqual(["first", "meanwhile", "later"]);
});

test("what goes back with the database is counted when a change fails after its migration", async () => {
  const branch = git(dir, ["symbolic-ref", "HEAD"]).out;
  during.run = ({ migration }) => {
    enter("meanwhile");
    app.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY)");
    if (migration) migration.outcome = "applied";
    writeFileSync(join(dir, ".git", `${branch}.lock`), "");
    return 0;
  };
  const io = captureIo();
  const args = { model: "Gift", field: "phone", type: "phone" };
  expect(await runOperation(dir, io, "addField", args, { yes: true })).not.toBe(0);
  expect(io.stderr).toMatch(
    /\n1 record added or changed in the running app while the change ran is gone: the development database is as it was before the change\.\nCould not commit the change/,
  );
  expect(io.stderr).not.toContain("Nothing was changed.");
  expect(next()).toEqual(["first", "later"]);
});

test("an undo that Git refuses leaves the database as it is", async () => {
  const io = captureIo();
  expect(await importing(io, "reference,payer\nnew,Bo\n"), io.stderr).toBe(0);
  const spec = join(dir, "smithable.yml");
  const args = { model: "Gift", field: "phone", type: "phone" };
  expect(await runOperation(dir, io, "addField", args, { yes: true }), io.stderr).toBe(0);
  // A later edit of the same line, by hand.
  writeFileSync(spec, readFileSync(spec, "utf8").replace("phone: phone", "phone: string"));
  git(dir, ["commit", "-qam", "by hand"]);
  enter("meanwhile");
  expect(await undoLatest(dir, io, { yes: true })).toBe(1);
  expect(io.stderr).toContain("Cannot undo");
  expect(io.stderr).toContain("Nothing was undone.");
  expect(next()).toEqual(["first", "new", "meanwhile", "later"]);
});

test("an undo puts the database back into the file the app has open", async () => {
  const io = captureIo();
  expect(await importing(io, "reference,payer\nnew,Bo\n"), io.stderr).toBe(0);
  expect(references(app)).toEqual(["first", "new"]);
  expect(await undoLatest(dir, io, { yes: true }), io.stderr).toBe(0);
  expect(next()).toEqual(["first", "later"]);
});

test("an unsuccessful preview notification leaves the undo complete and adds a restart warning", async () => {
  const io = captureIo();
  expect(await importing(io, "reference,payer\nnew,Bo\n"), io.stderr).toBe(0);
  const studio: StudioUndoWords = {};
  reopen.fails = true;
  expect(await undoLatest(dir, io, { yes: true, studio }), io.stderr).toBe(0);
  expect(reopen.calls).toBe(1);
  expect(studio.warning).toContain("Restart the dev server");
  expect(io.stderr).toContain(studio.warning);
  expect(next()).toEqual(["first", "later"]);
});

test("a write that is not finished is waited for", async () => {
  expect(snapshotDatabase(dir, "before")).toBe(true);
  const writer = spawn(process.execPath, [
    "-e",
    `const db = new (require("node:sqlite").DatabaseSync)(process.argv[1]);
     db.exec("BEGIN IMMEDIATE; INSERT INTO gifts (reference, payer) VALUES ('held', 'Bo')");
     console.log("held");
     setTimeout(() => db.exec("COMMIT"), 600);`,
    databasePath(dir),
  ]);
  await new Promise((resolve) => writer.stdout.once("data", resolve));
  expect(restoreDatabase(dir, "before")).toBe(true);
  expect(next()).toEqual(["first", "later"]);
});

test("replacing a file that is no database tells the running preview to open it again", () => {
  expect(snapshotDatabase(dir, "before")).toBe(true);
  const module = join(dir, "src/db/index.ts");
  mkdirSync(join(dir, "src/db"), { recursive: true });
  writeFileSync(module, "export {};\n");
  utimesSync(module, 1, 1);
  app.close();
  writeFileSync(databasePath(dir), "not a database, and longer than its header is".repeat(100));
  expect(restoreDatabase(dir, "before")).toBe(true);
  app = new DatabaseSync(databasePath(dir));
  expect(references(app)).toEqual(["first"]);
  expect(statSync(module).mtimeMs).toBeGreaterThan(1000);
  expect(readFileSync(module, "utf8")).toBe("export {};\n");
});
