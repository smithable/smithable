// A list of operations as one change: what it loses is named, all of it, and what cannot be undone
// or kept out of the history as part of a list is refused.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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

const spec = `smithable: 0.1
app: { name: Shop }
models:
  Customer:
    trash: true
    fields:
      name: string!
      notes: text
      email: string
pages:
  customers: { crud: Customer }
`;

/** An app with two customers, one of them in the trash. */
function project() {
  const dir = tempDir("smithable-batch-");
  writeFileSync(join(dir, "smithable.yml"), spec);
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  ensureRepository(dir);
  const path = databasePath(dir);
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  const { table } = columnOf("Customer", "id");
  db.exec(
    `CREATE TABLE "${table}" (id INTEGER PRIMARY KEY, name TEXT, notes TEXT, email TEXT, deleted_at INTEGER);
     INSERT INTO "${table}" VALUES (1, 'Ada', 'Called', 'ada@example.com', 1), (2, 'Bo', NULL, 'bo@example.com', NULL)`,
  );
  db.close();
  return dir;
}
const head = (dir: string) => git(dir, ["rev-parse", "HEAD"]).out;
type Step = { op: string; args: Record<string, unknown> };
async function batch(
  dir: string,
  operations: Step[],
  flags: Partial<Parameters<typeof runOperation>[4]> = {},
) {
  const io = captureIo();
  const code = await runOperation(dir, io, "batch", { operations }, { yes: false, ...flags });
  return { code, said: io.stderr };
}

const csv = (name: string): Step => ({
  op: "importRecords",
  args: { model: "Customer", text: `name,email\n${name},${name}@example.com\n` },
});

test.each([
  ["two imports", [csv("carl"), csv("dora")]],
  ["an import beside another change", [{ op: "setApp", args: { name: "Store" } }, csv("carl")]],
  ["one import", [csv("carl")]],
])("%s in a list are refused, and no text of the file is written anywhere", async (_, steps) => {
  const dir = project();
  const at = head(dir);
  const { code, said } = await batch(dir, steps as Step[], { yes: true });
  expect(code).toBe(2);
  expect(said).toContain("Records are imported on their own, not in a list of changes");
  expect(said).not.toContain("@example.com");
  expect(head(dir)).toBe(at);
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");
  expect(existsSync(join(dir, ".smithable", "oplog.jsonl"))).toBe(false);
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe(spec);
});

test("the question names every column that goes and how many are in the trash", async () => {
  const dir = project();
  const steps = [
    { op: "removeField", args: { model: "Customer", field: "notes" } },
    { op: "removeField", args: { model: "Customer", field: "email" } },
    { op: "setTrash", args: { model: "Customer", trash: false } },
  ];
  const asked = await batch(dir, steps);
  expect(asked.code).toBe(1);
  expect(asked.said).toContain("this deletes the notes column; 1 of 2 customers have a value");
  expect(asked.said).toContain("this deletes the email column; 2 of 2 customers have a value");
  expect(asked.said).toContain("this removes the 1 customer in the trash for good.");
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe(spec);
  const done = await batch(dir, steps, { yes: true });
  expect(done.code, done.said).toBe(0);
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).not.toMatch(/notes|email|trash/);
});

test("a count says what the records hold when asked, and what they held once the change is made", async () => {
  const dir = project();
  const args = { model: "Customer", field: "notes" };
  const io = captureIo();
  let report: string[] = [];
  const onResult: Parameters<typeof runOperation>[4]["onResult"] = (r) => {
    report = r.verification?.consequences.map((c) => c.says) ?? [];
  };
  const asked = await runOperation(dir, io, "removeField", args, { yes: false, onResult });
  expect(asked, io.stderr).toBe(1);
  expect(io.stderr).toContain("1 of 2 customers have a value for it");
  expect(report.join("\n")).not.toContain("had a value before.");
  const done = captureIo();
  expect(await runOperation(dir, done, "removeField", args, { yes: true, onResult })).toBe(0);
  expect(report.join("\n")).toContain("1 of 2 customers had a value before.");
  expect(report.join("\n")).not.toContain("have a value.");
});

test("of two picture styles in a list, the pictures placed are the last one's", async () => {
  const library = (async (url: string | URL | Request) =>
    String(url).endsWith("/latest.json")
      ? Response.json({ version: "1", index: "versions/1.json" })
      : Response.json({
          version: "1",
          styles: [{ id: "pastel", generated: true, words: {} }],
          entries: [],
        })) as typeof fetch;
  const style = (name: string) => ({ op: "setPictureStyle", args: { style: name } });
  const { code, said } = await batch(project(), [style("pastel"), style("chalk")], {
    fetch: library,
  });
  expect(code).toBe(1);
  expect(said).toContain('The image library has no style "chalk"');
});
