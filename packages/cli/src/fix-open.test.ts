import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { databasePath, pruneSnapshots } from "./database.js";
import { backFromFix, rememberBeforeFix } from "./fix-open.js";
import { git } from "./git.js";
import { withProjectMutation } from "./project-mutation.js";
import { tempDir } from "./test-dir.js";

const commit = (dir: string, message: string) => {
  expect(git(dir, ["add", "-A"]).ok).toBe(true);
  expect(
    git(dir, ["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "-m", message])
      .ok,
  ).toBe(true);
};
const tables = (dir: string) => {
  const db = new DatabaseSync(databasePath(dir));
  try {
    return (
      db.prepare("select name from sqlite_master where type = 'table' order by name").all() as {
        name: string;
      }[]
    ).map((r) => r.name);
  } finally {
    db.close();
  }
};

test("a held fix's migrations do not stay on today's dev data once the owner leaves its branch", async () => {
  const dir = tempDir("fix-open-");
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  writeFileSync(join(dir, "smithable.yml"), "smithable: 0.1\n");
  expect(git(dir, ["init", "-q", "-b", "main"]).ok).toBe(true);
  commit(dir, "start");
  mkdirSync(join(dir, "data", "db"), { recursive: true });
  const today = new DatabaseSync(databasePath(dir));
  today.exec(
    "create table customers (id integer primary key); insert into customers default values;",
  );
  today.close();
  // Opening the fix: today's data kept, then the held version's code migrates the same database.
  rememberBeforeFix(dir, "fix/stack-1");
  expect(git(dir, ["checkout", "-q", "-b", "fix/stack-1"]).ok).toBe(true);
  const held = new DatabaseSync(databasePath(dir));
  held.exec(
    "create table held_only (id integer primary key); alter table customers add column extra text;",
  );
  held.close();
  // Still on the fix's branch: nothing goes back.
  expect(backFromFix(dir)).toBe(false);
  expect(tables(dir)).toContain("held_only");
  // Back on main: the database as it was before, the held version's tables and columns gone.
  expect(git(dir, ["checkout", "-q", "main"]).ok).toBe(true);
  await withProjectMutation(dir, async () => {
    expect(backFromFix(dir)).toBe(false);
    expect(tables(dir)).toContain("held_only");
  });
  expect(backFromFix(dir)).toBe(true);
  expect(tables(dir)).toEqual(["customers"]);
  const back = new DatabaseSync(databasePath(dir));
  const columns = (back.prepare("pragma table_info(customers)").all() as { name: string }[]).map(
    (c) => c.name,
  );
  back.close();
  expect(columns).toEqual(["id"]);
  // Once: a later read does nothing.
  expect(backFromFix(dir)).toBe(false);
});

test("opening another fix puts the first one's data back before keeping today's", () => {
  const dir = tempDir("fix-open-");
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  writeFileSync(join(dir, "smithable.yml"), "smithable: 0.1\n");
  expect(git(dir, ["init", "-q", "-b", "main"]).ok).toBe(true);
  commit(dir, "start");
  mkdirSync(join(dir, "data", "db"), { recursive: true });
  const today = new DatabaseSync(databasePath(dir));
  today.exec("create table customers (id integer primary key);");
  today.close();
  rememberBeforeFix(dir, "fix/a");
  expect(git(dir, ["checkout", "-q", "-b", "fix/a"]).ok).toBe(true);
  const a = new DatabaseSync(databasePath(dir));
  a.exec("create table a_only (id integer primary key);");
  a.close();
  // Fix B straight from fix A: A's tables are not what is kept for B.
  rememberBeforeFix(dir, "fix/b");
  expect(tables(dir)).toEqual(["customers"]);
  expect(git(dir, ["checkout", "-q", "-b", "fix/b", "main"]).ok).toBe(true);
  const b = new DatabaseSync(databasePath(dir));
  b.exec("create table b_only (id integer primary key);");
  b.close();
  // Its snapshot outlives undo's pruning, and leaving B puts today's data back.
  pruneSnapshots(dir, new Set());
  expect(existsSync(join(dir, "data", ".smithable", "snapshots", "fix-open-fix-b.db"))).toBe(true);
  expect(git(dir, ["checkout", "-q", "main"]).ok).toBe(true);
  expect(backFromFix(dir)).toBe(true);
  expect(tables(dir)).toEqual(["customers"]);
});

test("a rebase of the fix's branch, on no branch while it runs, keeps the fix's records", () => {
  const dir = tempDir("fix-open-");
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  writeFileSync(join(dir, "smithable.yml"), "smithable: 0.1\n");
  expect(git(dir, ["init", "-q", "-b", "main"]).ok).toBe(true);
  commit(dir, "start");
  mkdirSync(join(dir, "data", "db"), { recursive: true });
  const today = new DatabaseSync(databasePath(dir));
  today.exec("create table customers (id integer primary key);");
  today.close();
  rememberBeforeFix(dir, "fix/a");
  expect(git(dir, ["checkout", "-q", "-b", "fix/a"]).ok).toBe(true);
  const held = new DatabaseSync(databasePath(dir));
  held.exec("create table held_only (id integer primary key);");
  held.close();
  writeFileSync(join(dir, "smithable.yml"), "smithable: 0.1 # fix\n");
  commit(dir, "fix");
  for (const [key, value] of [
    ["user.name", "T"],
    ["user.email", "t@example.com"],
  ] as const)
    expect(git(dir, ["config", key, value]).ok).toBe(true);
  expect(git(dir, ["rebase", "--exec", "false", "main~0", "--force-rebase"]).ok).toBe(false);
  expect(git(dir, ["symbolic-ref", "-q", "HEAD"]).ok).toBe(false);
  expect(backFromFix(dir)).toBe(false);
  expect(tables(dir)).toContain("held_only");
  expect(git(dir, ["rebase", "--abort"]).ok).toBe(true);
  expect(backFromFix(dir)).toBe(false);
  expect(tables(dir)).toContain("held_only");
  expect(git(dir, ["checkout", "-q", "main"]).ok).toBe(true);
  expect(backFromFix(dir)).toBe(true);
  expect(tables(dir)).toEqual(["customers"]);
});

/** Every record of the sample database, by table. */
const rows = (dir: string) => {
  const db = new DatabaseSync(databasePath(dir));
  try {
    return db.prepare("select id from customers order by id").all().length;
  } finally {
    db.close();
  }
};

test.each(["below another repository", "with none above"])(
  "nothing is put back while the history cannot be read, %s",
  (place) => {
    const above = tempDir("fix-open-");
    const dir = join(above, "app");
    mkdirSync(dir);
    if (place === "below another repository") {
      writeFileSync(join(above, "other.txt"), "x\n");
      expect(git(above, ["init", "-q", "-b", "main"]).ok).toBe(true);
      expect(git(above, ["add", "other.txt"]).ok).toBe(true);
      expect(
        git(above, ["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-qm", "x"])
          .ok,
      ).toBe(true);
    }
    writeFileSync(join(dir, ".gitignore"), "data/\n");
    writeFileSync(join(dir, "smithable.yml"), "smithable: 0.1\n");
    expect(git(dir, ["init", "-q", "-b", "main"]).ok).toBe(true);
    commit(dir, "start");
    mkdirSync(join(dir, "data", "db"), { recursive: true });
    const today = new DatabaseSync(databasePath(dir));
    today.exec("create table customers (id integer primary key);");
    today.close();
    rememberBeforeFix(dir, "fix/a");
    expect(git(dir, ["checkout", "-q", "-b", "fix/a"]).ok).toBe(true);
    const later = new DatabaseSync(databasePath(dir));
    later.exec("insert into customers default values;");
    later.close();
    const record = join(dir, "data", ".smithable", "fix-open.json");
    const kept = readFileSync(record, "utf8");
    // Damaged: an empty folder where the history was.
    renameSync(join(dir, ".git"), join(dir, ".git-aside"));
    mkdirSync(join(dir, ".git"));
    expect(backFromFix(dir)).toBe(false);
    expect(rows(dir)).toBe(1);
    expect(readFileSync(record, "utf8")).toBe(kept);
    // Mended, the fix's branch still out: still nothing.
    rmSync(join(dir, ".git"), { recursive: true });
    renameSync(join(dir, ".git-aside"), join(dir, ".git"));
    expect(backFromFix(dir)).toBe(false);
    expect(rows(dir)).toBe(1);
    // Left for main: put back, once.
    expect(git(dir, ["checkout", "-q", "main"]).ok).toBe(true);
    expect(backFromFix(dir)).toBe(true);
    expect(rows(dir)).toBe(0);
    expect(backFromFix(dir)).toBe(false);
  },
);
