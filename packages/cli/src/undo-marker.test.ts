// Undoing the newest change never leaves the database apart from the files: what a kill cuts off is
// put back by the next command, and a way back that failed is tried again. No migration here
// (undo-forward.test.ts has those).
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, test, vi } from "vitest";
import type * as database from "./database.js";
import { databasePath, restoreDatabase, snapshotDatabase } from "./database.js";
import { ensureRepository, git } from "./git.js";
import { runOperation } from "./op.js";
import { beginOp, markWrite, stillCutOff } from "./op-recovery.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { undoChange, undoLatest } from "./undo.js";

vi.mock("./generate.js", async (actual) => ({
  ...(await actual<typeof import("./generate.js")>()),
  generate: vi.fn(async () => 0),
}));
vi.mock("./database.js", async (actual) => {
  const real = await actual<typeof import("./database.js")>();
  return { ...real, restoreDatabase: vi.fn(real.restoreDatabase) };
});
const real = await vi.importActual<typeof database>("./database.js");
afterEach(() => void vi.mocked(restoreDatabase).mockImplementation(real.restoreDatabase));

const spec = (name: string) =>
  `smithable: 0.1\napp: { name: ${name} }\nmodels:\n  Customer:\n    fields: { name: string! }\npages:\n  customers: { crud: Customer }\n`;
const read = (dir: string) => readFileSync(join(dir, "smithable.yml"), "utf8");
function sql(dir: string, text: string) {
  const db = new DatabaseSync(databasePath(dir));
  try {
    return db.prepare(text).all();
  } finally {
    db.close();
  }
}
const names = (dir: string) =>
  sql(dir, "SELECT name FROM customers ORDER BY id").map((r) => r.name);
const head = (dir: string) => git(dir, ["rev-parse", "HEAD"]).out;

const IMPORT =
  'Smithable-Op: {"op":"importRecords","args":{"model":"Customer"}}\nSmithable-Imported: {"table":"customers","at":5}';

/** An app with one customer, and a change that renamed the app and brought another. */
function project(recorded = 'Smithable-Op: {"op":"editSpec","args":{}}'): string {
  const dir = tempDir("smithable-undo-marker-");
  writeFileSync(join(dir, "smithable.yml"), spec("Shop"));
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  ensureRepository(dir);
  mkdirSync(dirname(databasePath(dir)), { recursive: true });
  sql(dir, "CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, created_at, updated_at)");
  sql(dir, "INSERT INTO customers VALUES (1, 'Ada', 1, 1)");
  expect(snapshotDatabase(dir, "before")).toBe(true);
  writeFileSync(join(dir, "smithable.yml"), spec("Store"));
  sql(dir, "INSERT INTO customers VALUES (2, 'Bo', 5, 5)");
  git(dir, ["add", "-A"]);
  git(dir, [
    "commit",
    "-q",
    "-m",
    `smithable: The change\n\n${recorded}\nSmithable-Snapshot: before`,
  ]);
  return dir;
}

test("the newest change goes back with its records, in one commit, and leaves no marker", async () => {
  const dir = project();
  const io = captureIo();
  expect(await undoLatest(dir, io, { yes: true }), io.stderr).toBe(0);
  expect(io.stdout).toContain("The dev database is back as it was before.");
  expect(read(dir)).toBe(spec("Shop"));
  expect(names(dir)).toEqual(["Ada"]);
  expect(git(dir, ["log", "-1", "--format=%s%n%b"]).out).toMatch(
    /^Revert "smithable: The change"\nThis reverts commit [0-9a-f]{40}\.\n\nSmithable-Change: \d+$/,
  );
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");
  expect(stillCutOff(dir)).toBe(false);
});

test("an undo killed after its files and its database went back is put back by the next command", async () => {
  const dir = project();
  const at = head(dir);
  // As the undo is when it is killed right before its commit.
  expect(snapshotDatabase(dir, "undo-1")).toBe(true);
  expect(beginOp(dir, { id: "undo-1", snapshot: true, importing: false })).toBe(true);
  markWrite(dir);
  expect(git(dir, ["revert", "--no-commit", at]).ok).toBe(true);
  real.restoreDatabase(dir, "before");
  expect([read(dir), names(dir)]).toEqual([spec("Shop"), ["Ada"]]);

  const io = captureIo();
  expect(await undoLatest(dir, io, { check: true }), io.stderr).toBe(0);
  expect(io.stderr).toContain("A change was cut off before it finished (undo-1).");
  expect([read(dir), names(dir), head(dir)]).toEqual([spec("Store"), ["Ada", "Bo"], at]);
  expect(existsSync(join(dir, ".git/REVERT_HEAD"))).toBe(false);
  expect(await undoLatest(dir, io, { yes: true }), io.stderr).toBe(0);
  expect([read(dir), names(dir)]).toEqual([spec("Shop"), ["Ada"]]);
});

test("the marker says that the database goes back before it does: its tables would not show it", async () => {
  const dir = project();
  const wrote: unknown[] = [];
  vi.mocked(restoreDatabase).mockImplementation((...args) => {
    const marker = join(dir, ".git/smithable-op-in-progress.json");
    wrote.push(JSON.parse(readFileSync(marker, "utf8")).wrote);
    return real.restoreDatabase(...args);
  });
  const io = captureIo();
  expect(await undoLatest(dir, io, { yes: true }), io.stderr).toBe(0);
  expect(wrote).toEqual([true]);
});

test("a way back that fails is tried again before any other change", async () => {
  const dir = project();
  const at = head(dir);
  // The copy goes back, then the commit fails, and so does putting the database back.
  vi.mocked(restoreDatabase).mockImplementation((where, id) => {
    if (id !== "before") throw new Error("no space left");
    return real.restoreDatabase(where, id);
  });
  // Git makes no commit while another holds this.
  const lock = join(dir, ".git/HEAD.lock");
  writeFileSync(lock, "");
  const io = captureIo();
  expect(await undoLatest(dir, io, { yes: true })).toBe(1);
  rmSync(lock);
  expect(io.stderr).toContain(
    "The development database could not be put back (no space left). The next change tries again.",
  );
  expect([read(dir), names(dir), head(dir)]).toEqual([spec("Store"), ["Ada"], at]);

  // Still no space: neither an operation nor an undo goes on from there.
  const rename = { path: ["app", "name"], value: "Market" };
  const again = captureIo();
  expect(await runOperation(dir, again, "editSpec", rename, { yes: true })).toBe(1);
  expect(await undoChange(dir, again, at, { yes: true })).toBe(1);
  expect(again.stderr).toContain("could not be put back (no space left)");
  expect(head(dir)).toBe(at);

  vi.mocked(restoreDatabase).mockImplementation(real.restoreDatabase);
  const io2 = captureIo();
  expect(await runOperation(dir, io2, "editSpec", rename, { yes: true }), io2.stderr).toBe(0);
  expect(io2.stderr).toContain("The development database went back to the snapshot");
  expect([read(dir), names(dir)]).toEqual([spec("Market"), ["Ada", "Bo"]]);
});

test("an operation whose rollback fails keeps its marker", async () => {
  const dir = project();
  const { generate } = await import("./generate.js");
  // A migration is in: without one the database is as people left it, and stays (T5824).
  vi.mocked(generate).mockImplementationOnce(async () => {
    sql(dir, "ALTER TABLE customers ADD COLUMN note TEXT");
    return 1;
  });
  vi.mocked(restoreDatabase).mockImplementation(() => {
    throw new Error("no space left");
  });
  const io = captureIo();
  const rename = { path: ["app", "name"], value: "Market" };
  expect(await runOperation(dir, io, "editSpec", rename, { yes: true })).not.toBe(0);
  expect(io.stderr).toContain("The development database could not be put back (no space left)");
  expect(io.stderr).not.toContain("Nothing was changed.");
  expect(read(dir)).toBe(spec("Store"));
  expect(stillCutOff(dir)).toBe(true);
});

test("the newest import whose copy is gone is refused while its records are there", async () => {
  const dir = project(IMPORT);
  const at = head(dir);
  rmSync(join(dir, "data/.smithable/snapshots/before.db"));
  const io = captureIo();
  for (const check of [true, false])
    expect(await undoLatest(dir, io, { check, yes: true })).toBe(1);
  expect(io.stderr).toContain(
    'Cannot undo "The change": the records it added stay. Delete them in the app, in its list of customers.',
  );
  expect([head(dir), names(dir)]).toEqual([at, ["Ada", "Bo"]]);

  // Deleted there, or in a clone whose database never had them, nothing stands in the way.
  sql(dir, "DELETE FROM customers WHERE id = 2");
  expect(await undoLatest(dir, io, { yes: true }), io.stderr).toBe(0);
  expect([read(dir), names(dir)]).toEqual([spec("Shop"), ["Ada"]]);
});
