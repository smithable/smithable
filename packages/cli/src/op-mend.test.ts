// A smithable.yml with errors is mended by its whole replacement (core's mend.test.ts), compared
// with the newest version of the project's history that had none.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { columnOf } from "@smithable/adapter-tanstack";
import { expect, test, vi } from "vitest";
import { databasePath } from "./database.js";
import { ensureRepository, git } from "./git.js";
import { runOperation } from "./op.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

vi.mock("./generate.js", () => ({ generate: vi.fn(async () => 0) }));

const GOOD = `smithable: 0.1
app: { name: Shop }
models:
  Item:
    fields:
      name: string!
      kind: small | large
      note: text
pages:
  items: { crud: Item }
`;
const BROKEN = GOOD.replace("small | large", "Small | large");
const WITHOUT_NOTE = GOOD.replace("      note: text\n", "");

/** A project that went through these versions of smithable.yml, each committed, with one item. */
function project(...versions: string[]) {
  const dir = tempDir("smithable-mend-");
  const spec = join(dir, "smithable.yml");
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  for (const [i, text] of versions.entries()) {
    writeFileSync(spec, text);
    if (i === 0) ensureRepository(dir);
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", `Version ${i}`]);
  }
  const path = databasePath(dir);
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  const { table } = columnOf("Item", "id");
  db.exec(
    `CREATE TABLE "${table}" (id INTEGER PRIMARY KEY, name TEXT, kind TEXT, note TEXT);
     INSERT INTO "${table}" VALUES (1, 'Lamp', 'small', 'Sold')`,
  );
  db.close();
  return dir;
}
const edit = async (dir: string, text: string, yes = false) => {
  const io = captureIo();
  const code = await runOperation(dir, io, "editSpec", { text }, { yes });
  return { code, said: io.stdout + io.stderr };
};
const specOf = (dir: string) => readFileSync(join(dir, "smithable.yml"), "utf8");

test("a broken file is mended without a question when nothing goes, and committed", async () => {
  const dir = project(GOOD, BROKEN);
  const { code, said } = await edit(dir, GOOD);
  expect({ code, said }).toMatchObject({ code: 0 });
  expect(specOf(dir)).toBe(GOOD);
  expect(git(dir, ["status", "--porcelain"]).out.trim()).toBe("");
  expect(git(dir, ["log", "-1", "--format=%B"]).out).toContain("smithable: Edit smithable.yml");
});

test("a field that goes with the mend is asked for, with what it holds", async () => {
  const dir = project(GOOD, BROKEN);
  const { code, said } = await edit(dir, WITHOUT_NOTE);
  expect(code).toBe(1);
  expect(said).toContain("this deletes the note column; 1 of 1 items have a value for it");
  expect(specOf(dir)).toBe(BROKEN);
  expect((await edit(dir, WITHOUT_NOTE, true)).code).toBe(0);
  expect(specOf(dir)).toBe(WITHOUT_NOTE);
});

test("with no version without errors in the history, it asks and says why", async () => {
  const dir = project(BROKEN);
  const { code, said } = await edit(dir, GOOD);
  expect(code).toBe(1);
  expect(said).toContain("what this takes away is not known");
  expect((await edit(dir, GOOD, true)).code).toBe(0);
  expect(specOf(dir)).toBe(GOOD);
});

test("a text that still has errors is refused with its own, and nothing is written", async () => {
  const dir = project(GOOD, BROKEN);
  const { code, said } = await edit(dir, GOOD.replace("note: text", "note: txet"));
  expect(code).toBe(1);
  expect(said).toContain("The new smithable.yml still has errors.");
  expect(said).toContain("txet");
  expect(said).not.toContain("Small");
  expect(specOf(dir)).toBe(BROKEN);
});
