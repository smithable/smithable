// A history longer than one read of git's output (1 MiB): every change is still listed, and the
// oldest can be undone. One that cannot be read is an error, never a shorter history.
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { ensureRepository, git, history } from "./git.js";
import { runOperation } from "./op.js";
import { canRedo } from "./redo.js";
import { findVersion, restorePlan, versions } from "./restore.js";
import { trace } from "./studio-trace.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { numberedChanges, undoableChanges, undoChange, undoLatest } from "./undo.js";

vi.mock("./generate.js", () => ({ generate: vi.fn(async () => 0) }));

const BIG = 22;

/** A project whose first change gives it a name, with 2 MiB of later changes' records after it. */
async function project(later = BIG) {
  const dir = tempDir("smithable-long-");
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Item: { fields: { name: string! } }\npages:\n  items: { crud: Item }\n",
  );
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  ensureRepository(dir);
  const io = captureIo();
  const named = await runOperation(dir, io, "setApp", { name: "Store" }, { yes: false });
  expect(named, io.stderr).toBe(0);
  const first = git(dir, ["rev-parse", "HEAD"]).out;
  for (let i = 0; i < later; i++) {
    const record = { op: "setApp", args: { description: "x".repeat(100_000) } };
    const message = `smithable: Describe ${i}\n\nSmithable-Op: ${JSON.stringify(record)}\nSmithable-Snapshot: none\n`;
    expect(git(dir, ["commit", "-q", "--allow-empty", "-m", message]).ok).toBe(true);
  }
  return { dir, first };
}
const name = (dir: string) => /name: (\w+)/.exec(readFileSync(join(dir, "smithable.yml"), "utf8"));

test("every change of a history past 2 MiB is listed, and the first can be undone", async () => {
  const { dir, first } = await project();
  expect(history(dir, ["--format=%B%x1e"]).join("").length).toBeGreaterThan(2 * 1024 * 1024);
  expect(undoableChanges(dir)).toHaveLength(BIG + 1);
  expect(undoableChanges(dir).at(-1)?.sha).toBe(first);
  expect(numberedChanges(dir).at(-1)).toMatchObject({ number: 1, sha: first });
  expect(versions(dir)).toHaveLength(BIG + 1);
  expect(findVersion(dir, "#1")?.sha).toBe(first);
  expect(trace(dir).map((entry) => entry.id)).toContain(first);
  const io = captureIo();
  expect(await undoChange(dir, io, first, { yes: true }), io.stderr).toBe(0);
  expect(name(dir)?.[1]).toBe("Shop");
  expect(canRedo(dir)).toBe(true);
}, 60_000);

test("a history that cannot be read is said, and nothing is changed", async () => {
  const { dir, first } = await project(2);
  const head = git(dir, ["rev-parse", "HEAD"]).out;
  rmSync(join(dir, ".git", "objects", first.slice(0, 2), first.slice(2)));
  const said = "The project's history could not be read.";
  for (const read of [undoableChanges, numberedChanges, versions, canRedo, trace])
    expect(() => read(dir)).toThrow(said);
  expect(restorePlan(dir, head)).toContain(said);
  const io = captureIo();
  expect(await undoLatest(dir, io, { yes: true })).toBe(1);
  expect(io.stderr).toContain(said);
  expect(git(dir, ["rev-parse", "HEAD"]).out).toBe(head);
  expect(name(dir)?.[1]).toBe("Store");
}, 60_000);

test("whether Redo is open is read once for each newest commit", async () => {
  const { dir, first } = await project(0);
  const io = captureIo();
  expect(await undoLatest(dir, io, { yes: true }), io.stderr).toBe(0);
  expect(canRedo(dir)).toBe(true);
  // Without a commit the history cannot be read a second time: the answer is the kept one.
  rmSync(join(dir, ".git", "objects", first.slice(0, 2), first.slice(2)));
  expect(canRedo(dir)).toBe(true);
  expect(git(dir, ["commit", "-q", "--allow-empty", "-m", "smithable: Later"]).ok).toBe(true);
  expect(() => canRedo(dir)).toThrow("The project's history could not be read.");
}, 60_000);

test("a repository without a commit has an empty history", () => {
  const dir = tempDir("smithable-long-");
  git(dir, ["init", "-q"]);
  expect(history(dir, ["--format=%B%x1e"])).toEqual([]);
  expect(undoableChanges(dir)).toEqual([]);
});
