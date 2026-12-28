// The question before a change, and before an undo, says what becomes of each value, and never that
// nothing is lost only because this project holds none.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { columnOf } from "@smithable/adapter-tanstack";
import type { SpecIR } from "@smithable/core";
import { expect, test, vi } from "vitest";
import { misfits, saysMisfits } from "./convert-fields.js";
import { databasePath } from "./database.js";
import { ensureRepository, git } from "./git.js";
import { runOperation } from "./op.js";
import type { Outcome } from "./op-flags.js";
import { specOf } from "./spec-of.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { undoChange } from "./undo.js";

vi.mock("./generate.js", async (actual) => ({
  ...(await actual<typeof import("./generate.js")>()),
  generate: vi.fn(async () => 0),
}));
// The mocked tools write no migration: every change here is taken as one that has its own.
vi.mock("./undo-forward.js", async (actual) => ({
  ...(await actual<typeof import("./undo-forward.js")>()),
  carriesMigration: vi.fn(() => true),
}));

const NOT_COUNTED = "The records of an app that is already published are not counted here.";
const table = columnOf("Ticket", "id").table;
const spec = (type: string) => `smithable: 0.1
app: { name: Desk }
models:
  Ticket:
    fields:
      title: string!
      due: ${type}
pages:
  tickets: { crud: Ticket }
`;

function project(type: string, values: unknown[]): string {
  const dir = tempDir("smithable-true-questions-");
  writeFileSync(join(dir, "smithable.yml"), spec(type));
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  const path = databasePath(dir);
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE "${table}" (id INTEGER PRIMARY KEY, title TEXT, due)`);
  const add = db.prepare(`INSERT INTO "${table}" (title, due) VALUES ('T', ?)`);
  for (const value of values) add.run(value as string);
  db.close();
  return dir;
}
const app = (type: string): SpecIR => {
  const ir = specOf({ spec: spec(type) });
  if (!ir) throw new Error(`no app with ${type}`);
  return ir;
};
const at = (text: string) => Date.parse(text);

test.each([
  [
    "text to number",
    "string",
    "int",
    ["12", "0", "", "about 10", "0401"],
    "1 of the 4 values in it does not fit and is cleared and 1 loses digits, such as zeros at the start.",
  ],
  [
    "text to a choice, which has a default",
    "string",
    "a | b",
    ["a", "", "c", null],
    '1 of the 2 values in it does not fit and is replaced by its default, "a". Undo brings it back here, but not in an app that is already published. 2 tickets without a value get its default, "a".',
  ],
  [
    "required, with a default",
    "string!",
    "{ type: int, required: true, default: 5 }",
    ["12", "x", "y"],
    "2 of the 3 values in it do not fit and are replaced by its default, 5.",
  ],
  [
    "a date and time to a date",
    "datetime",
    "date",
    [at("2026-03-01T15:45:00Z"), at("2026-03-02T12:00:00Z")],
    "1 of the 2 values in it loses its time of day.",
  ],
  [
    "several files to one",
    "pictures",
    "picture",
    ['[{"n":1},{"n":2}]', "[]", '[{"n":3}]'],
    "1 of the 2 values in it keeps only the first file.",
  ],
  [
    "two that become the same where none may be shared",
    "string",
    "int unique",
    ["7", " 7", "8"],
    "1 of the 3 values in it does not fit and is cleared.",
  ],
  ["all kept", "int", "string", [0, 7], "all 2 values in it fit and are kept."],
  ["zero is a value", "int", "date", [0, null], "the one value in it does not fit and is cleared."],
  ["none here", "string", "int", ["", null], "no ticket here has a value in it."],
])("%s", (_, was, now, values, says) => {
  const [m] = misfits(project(was, values), app(was), app(now), {});
  if (!m) throw new Error("nothing was counted");
  expect(saysMisfits(m)).toContain(says);
  // A number is always a text: no app has one that is lost.
  if (now === "string") expect(saysMisfits(m)).not.toContain(NOT_COUNTED);
  else expect(saysMisfits(m)).toContain(NOT_COUNTED);
});

test("a required field without a default says what stops the new version of a published app", () => {
  const [m] = misfits(project("string!", []), app("string!"), app("int!"), {});
  if (!m) throw new Error("nothing was counted");
  expect(saysMisfits(m)).toContain(
    "There, the new version does not start while a record has a value that does not fit.",
  );
});

/** Asks an operation without a yes, and that a no leaves the project as it was. */
async function asked(dir: string, type: string, renames: string[]) {
  ensureRepository(dir);
  const before = readFileSync(join(dir, "smithable.yml"), "utf8");
  const io = captureIo();
  const args = { model: "Ticket", field: "due", type, renames };
  const code = await runOperation(dir, io, "changeField", args, { yes: false });
  if (code) expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe(before);
  return { code, said: io.stderr };
}
const LEVELS = "{ type: low | mid | high, default: none }";
const levels = (type: string) => `{ type: ${type}, default: none }`;

test.each([
  [
    "one that is there already",
    "low | mid",
    ["high=mid"],
    'this makes "mid" and "high" one choice of Ticket.due, "mid", and which record had which is not known afterwards; here 1 record holds "mid", 2 records hold "high".',
  ],
  [
    "one new name",
    "low | top",
    ["mid=top", "high=top"],
    'this makes "mid" and "high" one choice of Ticket.due, "top"',
  ],
  [
    "nothing",
    "low | mid",
    ["high="],
    'this leaves Ticket.due empty where it is "high"; here 2 records hold "high".',
  ],
])("choices made into %s are asked about first", async (_, type, renames, says) => {
  const { code, said } = await asked(project(LEVELS, ["mid", "high", "high"]), type, renames);
  expect(code).toBe(1);
  expect(said).toContain(says);
  expect(said).toContain("not in an app that is already published, whose records are not counted");
});

test("a choice that only gets another name is not asked about", async () => {
  const dir = project(LEVELS, ["mid", "high"]);
  expect((await asked(dir, "low | mid | top", ["high=top"])).code).toBe(0);
});

/** A change by its operation with another after it, and what `undo --check` and undo say of it. */
async function older(dir: string, change: [name: string, args: Record<string, unknown>]) {
  ensureRepository(dir);
  const op = async (name: string, args: Record<string, unknown>) => {
    const io = captureIo();
    expect(await runOperation(dir, io, name, args, { yes: true }), io.stderr).toBe(0);
    return git(dir, ["rev-parse", "HEAD"]).out;
  };
  const sha = await op(...change);
  await op("editSpec", { path: ["app", "name"], value: "Help" });
  return {
    check: async () => {
      const io = captureIo();
      const outcome: Outcome = {};
      expect(await undoChange(dir, io, sha, { check: true, outcome })).toBe(0);
      // Studio asks with these words.
      if (outcome.summary) expect(io.stdout).toContain(outcome.summary);
      expect(Boolean(outcome.summary)).toBe(/asks first/.test(io.stdout));
      return io.stdout;
    },
    undo: async (yes = false) => {
      const io = captureIo();
      return { code: await undoChange(dir, io, sha, { yes }), said: io.stderr };
    },
  };
}

test("an older change of type is never safe to undo because no record here has a value", async () => {
  // Here nothing is asked: every number is a text.
  const same = await older(project("string", []), [
    "changeField",
    { model: "Ticket", field: "due", type: "int" },
  ]);
  expect(await same.check()).toMatch(/^Safe to undo "/);
  const dir = project("int", []);
  const { check, undo } = await older(dir, [
    "changeField",
    { model: "Ticket", field: "due", type: "string" },
  ]);
  const said = await check();
  expect(said).toMatch(/^Can undo "/);
  expect(said).toContain(`no ticket here has a value in it. ${NOT_COUNTED}`);
  const before = readFileSync(join(dir, "smithable.yml"), "utf8");
  expect(await undo()).toMatchObject({ code: 1 });
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe(before);
  expect(await undo(true)).toMatchObject({ code: 0 });
});

test("of two choices that go, only the one in use is changed, and the other is said to stay", async () => {
  const dir = project(levels("low | mid"), ["top", "low"]);
  const { check, undo } = await older(dir, [
    "editSpec",
    { path: ["models", "Ticket", "fields", "due", "type"], value: "low | mid | top | urgent" },
  ]);
  const said = await check();
  expect(said).toContain('this takes the choice "top" out of Ticket.due; 1 record holds it');
  expect(said).toContain("The same happens in an app that is already published.");
  expect(said).toContain(
    '"urgent" can no longer be chosen in Ticket.due; no record here holds it, and one in an app that is already published keeps it until it is edited.',
  );
  expect((await undo(true)).code).toBe(0);
  const { generate } = await import("./generate.js");
  expect(vi.mocked(generate).mock.lastCall?.[2]?.migration?.values).toEqual([
    { model: "Ticket", field: "due", from: "top", to: "" },
  ]);
});
