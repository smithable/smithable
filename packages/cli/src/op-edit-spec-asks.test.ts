// A change made by editing the spec asks, or is refused, as the operation that makes it.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { columnOf } from "@smithable/adapter-tanstack";
import { expect, test, vi } from "vitest";
import { databasePath } from "./database.js";
import { generate } from "./generate.js";
import { ensureRepository, git } from "./git.js";
import { runOperation } from "./op.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { undoChange } from "./undo.js";

vi.mock("./generate.js", () => ({ generate: vi.fn(async () => 0) }));

const spec = `smithable: 0.1
app: { name: Shared }
models:
  Customer:
    trash: true
    fields:
      name: string!
      notes: text
      score: int
      level: low | mid | high
pages:
  customers: { crud: Customer }
`;

/** A project whose database has one customer, in the trash, with a value in every field. */
function project() {
  const dir = tempDir("smithable-edit-asks-");
  writeFileSync(join(dir, "smithable.yml"), spec);
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  ensureRepository(dir);
  const path = databasePath(dir);
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  const { table } = columnOf("Customer", "id");
  db.exec(
    `CREATE TABLE "${table}" (id INTEGER PRIMARY KEY, name TEXT, notes TEXT, score INTEGER, level TEXT, deleted_at INTEGER);
     INSERT INTO "${table}" VALUES (1, 'Ada', 'Called', 7, 'high', 1)`,
  );
  db.close();
  return dir;
}

const field = (name: string, was: string, type: string) => ({
  op: ["changeField", { model: "Customer", field: name, type }] as const,
  path: ["models", "Customer", "fields", name],
  value: type as string | null,
  text: spec.replace(`${name}: ${was}`, `${name}: ${type}`),
});

test.each([
  [
    "a choice value in use taken away",
    field("level", "low | mid | high", "low | mid"),
    'still hold "high" in level. Say what they get instead',
  ],
  [
    "a text made a number",
    field("notes", "text", "int"),
    "this converts Customer.notes to a different type; the one value in it does not fit and is cleared. Undo brings it back here",
  ],
  [
    "a number made a choice",
    field("score", "int", "low | mid"),
    "this converts Customer.score to a different type",
  ],
  [
    "a trash taken away",
    {
      op: ["setTrash", { model: "Customer", trash: false }] as const,
      path: ["models", "Customer", "trash"],
      value: null,
      text: spec.replace("    trash: true\n", ""),
    },
    "this removes the 1 customer in the trash for good.",
  ],
])("%s: the same by its operation, by path and by whole text", async (_, change, says) => {
  const dir = project();
  const run = async (name: string, args: Record<string, unknown>) => {
    const io = captureIo();
    expect(await runOperation(dir, io, name, args, { yes: false })).toBe(1);
    expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe(spec);
    // The question names the change first, each in its own words.
    return io.stderr.slice(Math.max(0, io.stderr.indexOf(": this ")));
  };
  const own = await run(change.op[0], change.op[1]);
  expect(own).toContain(says);
  expect(await run("editSpec", { path: change.path, value: change.value })).toBe(own);
  expect(await run("editSpec", { text: change.text })).toBe(own);
});

test("an edit that loses several things names each", async () => {
  const io = captureIo();
  const text = spec
    .replace("    trash: true\n", "")
    .replace("notes: text", "notes: int")
    .replace("      score: int\n", "")
    .replace("low | mid | high", "low | mid | high | top");
  expect(await runOperation(project(), io, "editSpec", { text }, { yes: false })).toBe(1);
  expect(io.stderr).toContain("this converts Customer.notes to a different type");
  expect(io.stderr).toContain("this deletes the score column");
  expect(io.stderr).toContain("this removes the 1 customer in the trash for good.");
  expect(io.stderr).not.toContain("Customer.level");
});

test("a confirmed edit is done", async () => {
  const dir = project();
  const { text } = field("notes", "text", "int");
  expect(await runOperation(dir, captureIo(), "editSpec", { text }, { yes: true })).toBe(0);
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe(text);
});

/** The records of the project's database put as this SQL says. */
function records(dir: string, sql: string) {
  const db = new DatabaseSync(databasePath(dir));
  db.exec(sql);
  db.close();
}
const table = columnOf("Customer", "id").table;

test("a change of type says how many values fit, and none to clear is said too (T5411)", async () => {
  const dir = project();
  const asks = async (type: string, name = "notes") => {
    const io = captureIo();
    const args = { model: "Customer", field: name, type };
    expect(await runOperation(dir, io, "changeField", args, { yes: false })).toBe(1);
    return io.stderr;
  };
  records(
    dir,
    `INSERT INTO "${table}" VALUES (2, 'Bo', '8', NULL, NULL, NULL), (3, 'Cy', '9', NULL, NULL, NULL)`,
  );
  expect(await asks("int")).toContain(
    "1 of the 3 values in it does not fit and is cleared. Undo brings it back here, but not in an app that is already published.",
  );
  records(dir, `UPDATE "${table}" SET notes = '7' WHERE id = 1`);
  expect(await asks("int")).toContain("all 3 values in it fit and are kept.");
  records(dir, `UPDATE "${table}" SET notes = NULL`);
  expect(await asks("int")).toContain("no customer here has a value in it.");
});

test("a required field is refused while a value does not fit, unless its default is what they get (T5411)", async () => {
  const dir = project();
  const io = captureIo();
  const change = (type: string) =>
    runOperation(
      dir,
      io,
      "editSpec",
      { text: spec.replace("name: string!", `name: ${type}`) },
      { yes: true },
    );
  expect(await change("int!")).toBe(1);
  expect(io.stderr).toContain(
    '1 customer has a value in name that does not fit the new type, and name is required. Correct it first, give the field a default for it, or make it optional (without "!").',
  );
  // A required text may be stored empty, which no number is either.
  records(dir, `UPDATE "${table}" SET name = ''`);
  io.stderr = "";
  expect(await change("int!")).toBe(1);
  expect(io.stderr).toContain("1 customer has a value in name that does not fit the new type");
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe(spec);
  expect(await change("{ type: int, required: true, default: 5 }")).toBe(0);
  const { migration } = vi.mocked(generate).mock.lastCall?.[2] ?? {};
  expect(migration?.fill).toEqual([{ table, column: "name", value: "5" }]);
});

test("an earlier change of type undone asks as any change of type, and its migration converts (T5411)", async () => {
  const dir = project();
  const args = { model: "Customer", field: "score", type: "string" };
  expect(await runOperation(dir, captureIo(), "changeField", args, { yes: true })).toBe(0);
  const sha = git(dir, ["rev-parse", "HEAD"]).out;
  const later = { model: "Customer", field: "phone", type: "string" };
  expect(await runOperation(dir, captureIo(), "addField", later, { yes: true })).toBe(0);
  // The mocked tools wrote no migration: the column as a text, with a value no number is.
  records(
    dir,
    `ALTER TABLE "${table}" DROP COLUMN score; ALTER TABLE "${table}" ADD score TEXT; ALTER TABLE "${table}" ADD phone TEXT; UPDATE "${table}" SET score = 'many'`,
  );
  const io = captureIo();
  const says =
    "this converts Customer.score to a different type; the one value in it does not fit and is cleared.";
  expect(await undoChange(dir, io, sha, { check: true })).toBe(0);
  expect(io.stdout).toContain(says);
  expect(await undoChange(dir, io, sha, {})).toBe(1);
  expect(io.stderr).toContain(says);
  expect(await undoChange(dir, io, sha, { yes: true }), io.stderr).toBe(0);
  const { migration } = vi.mocked(generate).mock.lastCall?.[2] ?? {};
  expect(migration?.converts?.map((c) => [c.table, c.column])).toEqual([[table, "score"]]);
});

test("a field new and required, or made required, gives its default to the records without a value (T5414)", async () => {
  const dir = project();
  const fill = async (name: string, args: Record<string, unknown>) => {
    const io = captureIo();
    const given = { model: "Customer", ...args };
    expect(await runOperation(dir, io, name, given, { yes: true }), io.stderr).toBe(0);
    return vi.mocked(generate).mock.lastCall?.[2]?.migration?.fill;
  };
  const at = "2027-05-04T10:00Z";
  const seen = { field: "seenAt", type: `datetime! = ${at}` };
  // The database's own default is not there for a moment: the app's code gives it.
  expect(await fill("addField", seen)).toEqual([
    { table, column: "seen_at", value: String(Date.parse(at)) },
  ]);
  records(dir, `ALTER TABLE "${table}" ADD seen_at INTEGER`);
  expect(await fill("changeField", { field: "score", type: "int! = 7" })).toEqual([
    { table, column: "score", value: "7" },
  ]);
  // One that has values already, or may be left out, gets nothing.
  expect(await fill("changeField", { field: "score", type: "int! = 8" })).toEqual([]);
  expect(await fill("addField", { field: "until", type: `datetime = ${at}` })).toEqual([]);
});
