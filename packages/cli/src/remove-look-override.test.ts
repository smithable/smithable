import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { YamlEditor } from "@smithable/core";
import { expect, test, vi } from "vitest";
import { databasePath } from "./database.js";
import { ensureRepository, git } from "./git.js";
import { runOperation } from "./op.js";
import { projectRevision } from "./project-revision.js";
import { redo } from "./redo.js";
import { captureIo } from "./test-io.js";
import { undoChange, undoLatest } from "./undo.js";

vi.mock("./generate.js", () => ({ generate: vi.fn(async () => 0) }));

function fixture(cleanup: (fn: () => void) => void) {
  const dir = mkdtempSync(join(tmpdir(), "smithable-remove-look-"));
  cleanup(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Item: { fields: { name: string! } }\npages:\n  home: { route: /, landing: { hero: {} } }\n  items: { crud: Item }\n",
  );
  writeFileSync(
    join(dir, "smithable.ux.yml"),
    `smithableUx: 0.1
theme:
  preset: modern
pages:
  home:
    width: wide
    theme: { density: compact }
    sections:
      hero: { layout: split }
`,
  );
  ensureRepository(dir);
  const revision = () => projectRevision(dir);
  const head = () => git(dir, ["rev-parse", "HEAD"]).out;
  const read = () => new YamlEditor(readFileSync(join(dir, "smithable.ux.yml"), "utf8"));
  const run = async (
    name: string,
    args: Record<string, unknown>,
    expectedRevision = revision(),
  ) => {
    const io = captureIo();
    const status = await runOperation(dir, io, name, args, { yes: true, expectedRevision });
    return { status, error: io.stderr };
  };
  return { dir, revision, head, read, run };
}

test("removal is one history entry, preserves child overrides and survives reopen, undo and redo", async ({
  onTestFinished,
}) => {
  const f = fixture(onTestFinished);
  mkdirSync(join(f.dir, "data", "db"), { recursive: true });
  const db = new DatabaseSync(databasePath(f.dir));
  db.exec("CREATE TABLE sample_notes (id INTEGER PRIMARY KEY, label TEXT)");
  db.close();
  const opening = f.head();
  expect(await f.run("removeLookOverride", { page: "home" })).toMatchObject({ status: 0 });
  expect(git(f.dir, ["rev-list", "--count", `${opening}..HEAD`]).out).toBe("1");
  expect(git(f.dir, ["log", "-1", "--format=%B"]).out).toContain("Smithable-Snapshot: none");
  expect(f.read().get(["pages", "home"])).toEqual({
    width: "wide",
    sections: { hero: { layout: "split" } },
  });
  const writtenLater = new DatabaseSync(databasePath(f.dir));
  writtenLater.exec("INSERT INTO sample_notes VALUES (1, 'Kept across Undo')");
  writtenLater.close();
  const undone = captureIo();
  expect(await undoLatest(f.dir, undone), undone.stderr).toBe(0);
  expect(f.read().get(["pages", "home", "theme", "density"])).toBe("compact");
  const redone = captureIo();
  expect(await redo(f.dir, redone), redone.stderr).toBe(0);
  const kept = new DatabaseSync(databasePath(f.dir), { readOnly: true });
  try {
    expect(kept.prepare("SELECT label FROM sample_notes WHERE id=1").get()?.label).toBe(
      "Kept across Undo",
    );
  } finally {
    kept.close();
  }
  expect(f.read().has(["pages", "home", "theme"])).toBe(false);
  expect(await f.run("removeLookOverride", { page: "home", section: "hero" })).toMatchObject({
    status: 0,
  });
  expect(f.read().get(["pages", "home"])).toEqual({ width: "wide" });
});

test("stale revision, missing target and already removed overrides leave history untouched", async ({
  onTestFinished,
}) => {
  const f = fixture(onTestFinished);
  const revision = f.revision();
  expect(await f.run("setTheme", { density: "compact" })).toMatchObject({ status: 0 });
  const current = f.head();
  expect(await f.run("removeLookOverride", { page: "home" }, revision)).toMatchObject({
    status: 1,
  });
  expect(await f.run("removeLookOverride", { page: "home", section: "gone" })).toMatchObject({
    status: 1,
  });
  expect(await f.run("removeLookOverride", { page: "gone" })).toMatchObject({ status: 1 });
  expect(f.head()).toBe(current);
  expect(await f.run("removeLookOverride", { page: "home" })).toMatchObject({ status: 0 });
  const removed = f.head();
  expect(await f.run("removeLookOverride", { page: "home" })).toMatchObject({ status: 1 });
  expect(f.head()).toBe(removed);
});

test("guarded Cancel reverses owned fields and preserves a removal and newer independent edits", async ({
  onTestFinished,
}) => {
  const f = fixture(onTestFinished);
  expect(await f.run("setTheme", { density: "compact" })).toMatchObject({ status: 0 });
  const cancel = f.head();
  expect(await f.run("removeLookOverride", { page: "home" })).toMatchObject({ status: 0 });
  const stale = f.revision();
  expect(await f.run("setTheme", { motion: "lively" })).toMatchObject({ status: 0 });
  const current = f.head();
  const io = captureIo();
  const onResult = vi.fn();
  expect(await undoChange(f.dir, io, cancel, { lookRevision: { expected: stale, onResult } })).toBe(
    1,
  );
  expect(f.head()).toBe(current);
  const guarded = captureIo();
  expect(
    await undoChange(f.dir, guarded, cancel, {
      lookRevision: { expected: f.revision(), onResult },
    }),
    guarded.stderr,
  ).toBe(0);
  expect(onResult).toHaveBeenCalledWith(f.revision());
  expect(f.read().get(["theme"])).toEqual({ preset: "modern", motion: "lively" });
  expect(f.read().has(["pages", "home", "theme"])).toBe(false);
  expect(f.read().get(["pages", "home", "sections", "hero", "layout"])).toBe("split");
});
