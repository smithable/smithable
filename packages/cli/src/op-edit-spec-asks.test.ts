// A change made by editing the spec asks, or is refused, as the operation that makes it.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { columnOf } from "@smithable/adapter-tanstack";
import { expect, test, vi } from "vitest";
import { databasePath } from "./database.js";
import { ensureRepository } from "./git.js";
import { runOperation } from "./op.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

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
    "this converts Customer.notes to a different type; values that do not fit are lost (1 of 1",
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
