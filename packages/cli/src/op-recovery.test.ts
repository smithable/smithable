import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { databasePath, snapshotDatabase } from "./database.js";
import { discardChanges } from "./git.js";
import { beginOp, endOp, markWrite, recoverCutOff } from "./op-recovery.js";

let dir = "";
const run = (...args: string[]) =>
  execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: "pipe" }).trim();
const rows = () => {
  const db = new DatabaseSync(databasePath(dir), { readOnly: true });
  try {
    return (db.prepare("select count(*) as n from item").get() as { n: number }).n;
  } finally {
    db.close();
  }
};
const write = (sql: string) => {
  const db = new DatabaseSync(databasePath(dir));
  db.exec(sql);
  db.close();
};
const marker = () => join(dir, ".git", "smithable-op-in-progress.json");

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "smithable-op-recovery-"));
  run("init", "-q");
  run("config", "user.email", "t@example.invalid");
  run("config", "user.name", "T");
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  writeFileSync(join(dir, "smithable.yml"), "before\n");
  run("add", "-A");
  run("commit", "-qm", "base");
  mkdirSync(join(dir, "data", "db"), { recursive: true });
  const db = new DatabaseSync(databasePath(dir));
  db.exec("create table item (name text); insert into item values ('a')");
  db.close();
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

/** A change as op.ts begins one: its snapshot, then the marker, before the first write. */
function begin(id = "20261130-150000") {
  const snapshot = snapshotDatabase(dir, id);
  expect(beginOp(dir, { id, snapshot, importing: false })).toBe(true);
  return id;
}

test("the marker is inside .git: it never makes the tree dirty", () => {
  begin();
  expect(existsSync(marker())).toBe(true);
  expect(run("status", "--porcelain")).toBe("");
  endOp(dir);
  expect(existsSync(marker())).toBe(false);
});

test("killed between the first write and add: files and database go back, the files are kept on a ref", () => {
  const id = begin();
  writeFileSync(join(dir, "smithable.yml"), "half\n");
  writeFileSync(join(dir, "new.txt"), "new\n");
  const said = recoverCutOff(dir) ?? "";
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe("before\n");
  expect(existsSync(join(dir, "new.txt"))).toBe(false);
  expect(run("status", "--porcelain")).toBe("");
  expect(said).toContain("smithable.yml");
  expect(said).toContain(`refs/smithable/cut-off/${id}`);
  expect(run("show", `refs/smithable/cut-off/${id}:new.txt`)).toBe("new");
  expect(existsSync(marker())).toBe(false);
});

test("killed between add and commit: staged writes go back too", () => {
  const id = begin();
  writeFileSync(join(dir, "smithable.yml"), "staged\n");
  run("add", "-A");
  recoverCutOff(dir);
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe("before\n");
  expect(run("diff", "--cached", "--name-only")).toBe("");
  expect(run("show", `refs/smithable/cut-off/${id}:smithable.yml`)).toBe("staged");
});

test("a file staged as one version and written as another: both are kept", () => {
  const id = begin();
  writeFileSync(join(dir, "smithable.yml"), "staged A\n");
  run("add", "-A");
  writeFileSync(join(dir, "smithable.yml"), "written B\n");
  recoverCutOff(dir);
  const ref = `refs/smithable/cut-off/${id}`;
  expect(run("show", `${ref}:smithable.yml`)).toBe("written B");
  expect(run("show", `${ref}^2:smithable.yml`)).toBe("staged A");
});

test("a recovery tried again keeps the files as first found", () => {
  const id = begin();
  writeFileSync(join(dir, "smithable.yml"), "first found\n");
  const marker0 = readFileSync(marker(), "utf8");
  recoverCutOff(dir);
  writeFileSync(marker(), marker0);
  writeFileSync(join(dir, "smithable.yml"), "later\n");
  recoverCutOff(dir);
  expect(run("show", `refs/smithable/cut-off/${id}:smithable.yml`)).toBe("first found");
});

test("a Git lock in the way of a recovery is named, and once it is gone the next one is whole", () => {
  vi.stubEnv("SMITHABLE_HOSTED_LEVEL", undefined);
  const id = begin();
  writeFileSync(join(dir, "smithable.yml"), "half\n");
  const lock = join(dir, ".git", "index.lock");
  writeFileSync(lock, "");
  const said = recoverCutOff(dir) ?? "";
  expect(said).toContain(lock);
  expect(said).toContain("When no Git program is running, delete it.");
  expect(said).not.toContain("Commit or discard");
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe("half\n");
  rmSync(lock);
  expect(recoverCutOff(dir)).toContain(`refs/smithable/cut-off/${id}`);
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe("before\n");
  expect(run("status", "--porcelain")).toBe("");
});

test("a hosted recovery held by a Git lock offers help the person can reach", () => {
  vi.stubEnv("SMITHABLE_HOSTED_LEVEL", "normal");
  begin();
  writeFileSync(join(dir, "smithable.yml"), "half\n");
  const lock = join(dir, ".git", "index.lock");
  writeFileSync(lock, "");

  const said = recoverCutOff(dir) ?? "";
  expect(said).toContain("Try again in a moment. If the problem continues, contact support.");
  expect(said).not.toContain("index.lock");
  expect(said).not.toContain("delete it");
  expect(existsSync(lock)).toBe(true);
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe("half\n");
});

test("another branch at the same commit is not the cut-off change's: nothing is put back", () => {
  begin();
  run("checkout", "-qb", "other");
  writeFileSync(join(dir, "smithable.yml"), "on other\n");
  expect(recoverCutOff(dir)).toBeUndefined();
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe("on other\n");
});

test("a recovery cut off in turn never writes over the database it kept", () => {
  const id = begin();
  markWrite(dir);
  write("insert into item values ('b')");
  const marker0 = readFileSync(marker(), "utf8");
  recoverCutOff(dir);
  // Killed after the restore, before the marker went: the retry finds it again.
  writeFileSync(marker(), marker0);
  recoverCutOff(dir);
  const kept = new DatabaseSync(join(dir, "data", ".smithable", "snapshots", `cut-off-${id}.db`), {
    readOnly: true,
  });
  expect((kept.prepare("select count(*) as n from item").get() as { n: number }).n).toBe(2);
  kept.close();
});

test("killed after a migration: the database goes back to the snapshot, as found is kept", () => {
  const id = begin();
  writeFileSync(join(dir, "smithable.yml"), "migrated\n");
  write("alter table item add column size text; insert into item values ('b', 'L')");
  expect(rows()).toBe(2);
  const said = recoverCutOff(dir) ?? "";
  expect(rows()).toBe(1);
  expect(said).toContain(`snapshot ${id}`);
  expect(existsSync(join(dir, "data", ".smithable", "snapshots", `cut-off-${id}.db`))).toBe(true);
});

test("killed before its migration was in: the files go back, and what people entered meanwhile stays", () => {
  const id = begin();
  writeFileSync(join(dir, "smithable.yml"), "half\n");
  write("insert into item values ('entered')");
  const said = recoverCutOff(dir) ?? "";
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe("before\n");
  expect(rows()).toBe(2);
  expect(said).toContain("It had not reached the development database");
  expect(existsSync(join(dir, "data", ".smithable", "snapshots", `cut-off-${id}.db`))).toBe(false);
  expect(existsSync(marker())).toBe(false);
});

test("killed around a write its tables do not show, or by a version that did not say: the database goes back", () => {
  begin("20261130-150001");
  markWrite(dir);
  write("insert into item values ('imported')");
  expect(recoverCutOff(dir)).toContain("went back to the snapshot 20261130-150001");
  expect(rows()).toBe(1);

  begin("20261130-150002");
  const { wrote, ...earlier } = JSON.parse(readFileSync(marker(), "utf8"));
  expect(wrote).toBe(false);
  writeFileSync(marker(), JSON.stringify(earlier));
  write("insert into item values ('b')");
  expect(recoverCutOff(dir)).toContain("went back to the snapshot 20261130-150002");
  expect(rows()).toBe(1);
});

test("a database that is not there to compare with its copy comes back from it", () => {
  const id = begin();
  rmSync(databasePath(dir));
  expect(recoverCutOff(dir)).toContain(`went back to the snapshot ${id}`);
  expect(rows()).toBe(1);
});

test("a marker whose change committed, or one not written by a change, puts nothing back", () => {
  begin();
  writeFileSync(join(dir, "smithable.yml"), "done\n");
  run("commit", "-qam", "the change");
  expect(recoverCutOff(dir)).toBeUndefined();
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe("done\n");
  writeFileSync(marker(), "{not json");
  writeFileSync(join(dir, "smithable.yml"), "edited\n");
  expect(recoverCutOff(dir)).toBeUndefined();
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe("edited\n");
  expect(existsSync(marker())).toBe(false);
});

test("no marker on a tree that was not clean at the start", () => {
  writeFileSync(join(dir, "smithable.yml"), "mine\n");
  expect(beginOp(dir, { id: "x1", snapshot: false, importing: false })).toBe(false);
  expect(existsSync(marker())).toBe(false);
});

test("the theme path on a tree with edits keeps what it kept before: staged edits stay", () => {
  writeFileSync(join(dir, "smithable.yml"), "staged by someone\n");
  run("add", "-A");
  writeFileSync(join(dir, "smithable.yml"), "written by the failed change\n");
  discardChanges(dir, false);
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe("staged by someone\n");
  // A clean start discards everything, staged too.
  run("commit", "-qam", "theirs");
  writeFileSync(join(dir, "smithable.yml"), "staged by the change\n");
  run("add", "-A");
  discardChanges(dir);
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe("staged by someone\n");
});
