// The copies of the development database that a message names to a person: later changes leave them.
import { existsSync, mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, expect, test, vi } from "vitest";
import { databasePath, keepForPerson, pruneSnapshots, snapshotDatabase } from "./database.js";
import { discardChanges, ensureRepository } from "./git.js";
import { runOperation } from "./op.js";
import type { Outcome } from "./op-flags.js";
import { beginOp, markWrite } from "./op-recovery.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

const generated = vi.hoisted(() => ({ code: 0 }));
vi.mock("./generate.js", async (actual) => ({
  ...(await actual<typeof import("./generate.js")>()),
  generate: vi.fn(async () => generated.code),
}));

let dir = "";
const copy = (id: string) => join(dir, "data/.smithable/snapshots", `${id}.db`);
function sql(path: string, text: string) {
  const db = new DatabaseSync(path);
  try {
    return db.prepare(text).all();
  } finally {
    db.close();
  }
}
const names = (path: string) =>
  sql(path, "SELECT name FROM customers ORDER BY id").map((row) => row.name);
async function rename(value: string) {
  const io = captureIo();
  const outcome: Outcome = {};
  const code = await runOperation(
    dir,
    io,
    "editSpec",
    { path: ["app", "name"], value },
    { yes: true, outcome },
  );
  return { code, err: io.stderr, recovered: outcome.recovered };
}

beforeEach(() => {
  generated.code = 0;
  dir = tempDir("smithable-told-copies-");
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Customer:\n    fields: { name: string! }\npages:\n  customers: { crud: Customer }\n",
  );
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  ensureRepository(dir);
  mkdirSync(dirname(databasePath(dir)), { recursive: true });
  const app = databasePath(dir);
  sql(app, "CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, created_at, updated_at)");
  sql(app, "INSERT INTO customers (name) VALUES ('Ada')");
});

test("the database as a cut-off change left it is there after the next changes, with its records", async () => {
  expect(snapshotDatabase(dir, "op-1")).toBe(true);
  expect(beginOp(dir, { id: "op-1", snapshot: true, importing: false })).toBe(true);
  markWrite(dir);
  sql(databasePath(dir), "INSERT INTO customers (name) VALUES ('Entered since')");

  const first = await rename("Store");
  expect(first.code, first.err).toBe(0);
  expect(first.err).toContain("it is kept as the snapshot cut-off-op-1");
  expect(names(databasePath(dir))).toEqual(["Ada"]);
  // Studio shows this sentence, not the text above.
  expect(first.recovered).toMatch(
    /^An earlier change was interrupted.* kept in the copy cut-off-op-1\.$/,
  );
  const second = await rename("Market");
  expect([second.code, second.recovered]).toEqual([0, undefined]);
  expect(names(copy("cut-off-op-1"))).toEqual(["Ada", "Entered since"]);
  // Named to nobody, and no change's own.
  expect(existsSync(copy("op-1"))).toBe(false);
});

test("the copy a failed change names is there after the next change", async () => {
  // A file where the refs' folder goes: the change's files cannot be kept aside.
  const inTheWay = join(dir, ".git/refs/smithable/failed");
  mkdirSync(dirname(inTheWay), { recursive: true });
  writeFileSync(inTheWay, "in the way");
  generated.code = 1;
  const failed = await rename("Store");
  expect(failed.code).not.toBe(0);
  const id = /from before the change is the snapshot ([\w-]+)\./.exec(failed.err)?.[1] ?? "";
  expect(id, failed.err).toMatch(/^failed-/);

  rmSync(inTheWay);
  expect(discardChanges(dir)).toBe(true);
  generated.code = 0;
  const next = await rename("Market");
  expect(next.code, next.err).toBe(0);
  expect(names(copy(id))).toEqual(["Ada"]);
});

test("the five newest stay, for 30 days", () => {
  const aged = (id: string, days: number) => {
    snapshotDatabase(dir, id);
    const at = Date.now() / 1000 - days * 86_400;
    utimesSync(copy(id), at, at);
  };
  for (const days of [1, 2, 3, 4, 5, 6]) aged(`cut-off-${days}`, days);
  expect(pruneSnapshots(dir, new Set())).toBe(1);
  expect([5, 6].map((n) => existsSync(copy(`cut-off-${n}`)))).toEqual([true, false]);
  aged("cut-off-1", 31);
  expect(pruneSnapshots(dir, new Set())).toBe(1);
  expect(existsSync(copy("cut-off-1"))).toBe(false);
  // The failed ones count among them, by the time their change began.
  aged("op-2", 0);
  expect(keepForPerson(dir, "op-2")).toBe("failed-op-2");
  expect(pruneSnapshots(dir, new Set())).toBe(1);
  expect(existsSync(copy("failed-op-2"))).toBe(true);
  // One that is not there is named as it was.
  expect(keepForPerson(dir, "gone")).toBe("gone");
});
