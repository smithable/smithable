// Undoing an earlier change asks about the values the records hold, as the change itself does going
// forward: a choice in use that goes, and a type that goes back.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { columnOf } from "@smithable/adapter-tanstack";
import { beforeEach, expect, test, vi } from "vitest";
import { databasePath } from "./database.js";
import { generate } from "./generate.js";
import { ensureRepository, git } from "./git.js";
import { mcpServer } from "./mcp.js";
import { runOperation } from "./op.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { undoChange, undoLatest } from "./undo.js";
import { specAt, takenBack } from "./undo-forward.js";

vi.mock("./generate.js", async (actual) => ({
  ...(await actual<typeof import("./generate.js")>()),
  generate: vi.fn(async () => 0),
}));
beforeEach(() => vi.mocked(generate).mockClear());

const spec = (level = "low | mid") => `smithable: 0.1
app: { name: Shop }
models:
  Customer:
    fields:
      name: string!
      score: int
      level: ${level}
pages:
  customers: { crud: Customer }
`;
const AUTH = "smithableAuth: 0.1\nsignIn: none\n";

/** A project whose database has these customers, in the table of `model`. */
function project({ level = "low | mid", auth = AUTH } = {}): string {
  const dir = tempDir("smithable-undo-asks-");
  writeFileSync(join(dir, "smithable.yml"), spec(level));
  writeFileSync(join(dir, "smithable.auth.yml"), auth);
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  ensureRepository(dir);
  return dir;
}
function records(dir: string, rows: [string, string | number, string][], model = "Customer") {
  const path = databasePath(dir);
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  const { table } = columnOf(model, "id");
  db.exec(`CREATE TABLE "${table}" (id INTEGER PRIMARY KEY, name TEXT, score, level TEXT)`);
  const add = db.prepare(`INSERT INTO "${table}" (name, score, level) VALUES (?, ?, ?)`);
  for (const row of rows) add.run(...row);
  db.close();
}
/** Makes a change by its operation, and gives its commit. */
async function op(dir: string, name: string, args: Record<string, unknown>): Promise<string> {
  const io = captureIo();
  expect(await runOperation(dir, io, name, args, { yes: true }), io.stderr).toBe(0);
  return git(dir, ["rev-parse", "HEAD"]).out;
}
const later = (dir: string) => op(dir, "editSpec", { path: ["app", "name"], value: "Store" });
/** A change the records may hold something of, so its undo compares them. */
const wider = (dir: string) => op(dir, "changeField", type("level", "low | mid | top"));
/** What the undo tells the migration to do with the records' values. */
const migrated = () => vi.mocked(generate).mock.calls.at(-1)?.[2]?.migration?.values;
const type = (field: string, to: string) => ({ model: "Customer", field, type: to });

test("a change says which one it made, for its Undo; one that changes nothing says none", async () => {
  const dir = project();
  const made = async (same = false) => {
    const outcome: { change?: string } = {};
    const args = { path: ["app", "name"], value: "Store" };
    // As Studio's route does for an edit that leaves the files as they are.
    const flags = { yes: true, outcome, skipUnchanged: () => same };
    expect(await runOperation(dir, captureIo(), "editSpec", args, flags)).toBe(0);
    return outcome.change;
  };
  expect(await made()).toBe(git(dir, ["rev-parse", "HEAD"]).out);
  expect(await made(true)).toBeUndefined();
});

test.each([
  ["may be empty", "default: none", "is left empty", ""],
  ["has a default", "default: mid", 'gets "mid"', "mid"],
  ["is required without one", "default: none, required: true", 'gets "low"', "low"],
])("a choice in use goes only after a yes, where the field %s", async (_, rest, says, to) => {
  const dir = project({ level: `{ type: low | mid, ${rest} }` });
  const change = await op(dir, "editSpec", {
    path: ["models", "Customer", "fields", "level", "type"],
    value: "low | mid | top",
  });
  await later(dir);
  records(dir, [
    ["Ada", 7, "top"],
    ["Bo", 8, "low"],
  ]);
  const question = `this takes the choice "top" out of Customer.level; 1 record holds it and ${says}.`;
  const check = captureIo();
  expect(await undoChange(dir, check, change, { check: true })).toBe(0);
  expect(check.stdout).toContain(question);
  const text = readFileSync(join(dir, "smithable.yml"), "utf8");
  const asked = captureIo();
  expect(await undoChange(dir, asked, change)).toBe(1);
  expect(asked.stderr).toContain(question);
  expect(asked.stderr).toContain("--yes");
  const agent = captureIo();
  expect(await undoChange(dir, agent, change, { mcp: true })).toBe(1);
  expect(agent.stderr).toContain(question);
  expect(agent.stderr).toMatch(/\nRun again with confirm: true and plan: "\w{12}" /);
  expect(agent.stderr).not.toContain("--yes");
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe(text);

  const io = captureIo();
  expect(await undoChange(dir, io, change, { yes: true }), io.stderr).toBe(0);
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).not.toContain("top");
  expect(migrated()).toEqual([{ model: "Customer", field: "level", from: "top", to }]);
});

test("a type goes back only after a yes, with the number of values that do not fit", async () => {
  const dir = project();
  const change = await op(dir, "changeField", type("score", "string"));
  await later(dir);
  records(dir, [
    ["Ada", "not a number", "low"],
    ["Bo", "8", "low"],
  ]);
  const asked = captureIo();
  expect(await undoChange(dir, asked, change)).toBe(1);
  expect(asked.stderr).toContain(
    "this converts Customer.score to a different type; 1 of the 2 values in it does not fit and is cleared.",
  );
  const io = captureIo();
  expect(await undoChange(dir, io, change, { yes: true }), io.stderr).toBe(0);
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toContain("score: int");
});

/** The plan a question names, for the agent's yes. */
const planIn = (says: string) => says.match(/and plan: "([0-9a-f]{12})"/)?.[1] ?? "";

test("an agent is asked before records added since are lost, and goes on with what was shown", async () => {
  const dir = project();
  records(dir, [["Ada", 7, "low"]]);
  await op(dir, "changeField", type("level", "low | mid | top"));
  const { table } = columnOf("Customer", "id");
  const names = (add = "") => {
    const db = new DatabaseSync(databasePath(dir));
    try {
      if (add) db.prepare(`INSERT INTO "${table}" (name) VALUES (?)`).run(add);
      return db.prepare(`SELECT name FROM "${table}" ORDER BY id`).all();
    } finally {
      db.close();
    }
  };
  expect(names("Bo")).toEqual([{ name: "Ada" }, { name: "Bo" }]);
  const head = () => git(dir, ["rev-parse", "HEAD"]).out;
  const start = head();

  const [near, far] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([mcpServer(dir).connect(far), client.connect(near)]);
  const { tools } = await client.listTools();
  const { inputSchema } = tools.find((t) => t.name === "smithable_undo") ?? {};
  expect(inputSchema).toMatchObject({ additionalProperties: false });
  expect(Object.keys(inputSchema?.properties ?? {})).toEqual(["confirm", "plan"]);
  const undo = async (args: Record<string, unknown>) => {
    const result = await client.callTool({ name: "smithable_undo", arguments: args });
    return { failed: result.isError, says: (result.content as { text: string }[])[0]?.text ?? "" };
  };
  let plan = "";
  // A yes with no plan says yes to nothing that was shown.
  for (const args of [{}, { confirm: false }, { confirm: true }]) {
    const asked = await undo(args);
    expect(asked.failed).toBe(true);
    expect(asked.says).toContain("Undo also loses 1 record added since");
    expect(asked.says).toContain('Undoing "');
    expect(asked.says).toContain("to undo it, once the user has agreed to this.");
    plan = planIn(asked.says);
    expect(plan).not.toBe("");
    expect(asked.says).not.toContain("--yes");
  }
  expect(head()).toBe(start);
  expect(names()).toHaveLength(2);

  // The plan alone is no yes, and one record more is another question.
  expect((await undo({ plan })).failed).toBe(true);
  names("Cy");
  const moved = await undo({ confirm: true, plan });
  expect(moved.failed).toBe(true);
  expect(moved.says).toContain(`This is not what plan ${plan} was shown for; nothing was changed.`);
  expect(moved.says).toContain("Undo also loses 2 records added since");
  expect(planIn(moved.says)).not.toBe(plan);
  expect(head()).toBe(start);
  expect(names()).toHaveLength(3);

  const undone = await undo({ confirm: true, plan: planIn(moved.says) });
  expect(undone.failed, undone.says).toBe(false);
  expect(undone.says).toContain("Undid: ");
  expect(names()).toEqual([{ name: "Ada" }]);
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).not.toContain("top");
});

test("an agent's yes to one undo takes back no other change that came since", async () => {
  const dir = project();
  records(dir, [["Ada", 7, "low"]]);
  await op(dir, "changeField", type("level", "low | mid | top"));
  const { table } = columnOf("Customer", "id");
  const db = new DatabaseSync(databasePath(dir));
  db.prepare(`INSERT INTO "${table}" (name) VALUES (?)`).run("Bo");
  db.close();
  const asked = captureIo();
  expect(await undoLatest(dir, asked, { mcp: true })).toBe(1);
  const plan = planIn(asked.stderr);
  expect(plan).not.toBe("");

  const newest = await later(dir);
  const io = captureIo();
  expect(await undoLatest(dir, io, { mcp: true, yes: true, confirmation: plan })).toBe(1);
  expect(io.stderr).toContain(`This is not what plan ${plan} was shown for`);
  expect(git(dir, ["rev-parse", "HEAD"]).out).toBe(newest);
});

test("nothing is asked when no record holds what goes", async () => {
  const dir = project();
  const change = await op(dir, "changeField", type("level", "low | mid | top"));
  await later(dir);
  records(dir, [["Ada", 7, "low"]]);
  const io = captureIo();
  expect(await undoChange(dir, io, change), io.stderr).toBe(0);
  expect(migrated()).toEqual([]);
});

test("a value is found under the names of today, and changed under those it goes back to", async () => {
  const dir = project();
  const change = await op(dir, "batch", {
    operations: [
      { op: "renameModel", args: { from: "Customer", to: "Client" } },
      { op: "renameField", args: { model: "Client", from: "level", to: "grade" } },
      {
        op: "changeField",
        args: { model: "Client", field: "grade", type: "low | mid | top" },
      },
    ],
  });
  await later(dir);
  records(dir, [["Ada", 7, "top"]], "Client");
  const db = new DatabaseSync(databasePath(dir));
  db.exec("ALTER TABLE clients RENAME COLUMN level TO grade");
  db.close();
  const asked = captureIo();
  expect(await undoChange(dir, asked, change)).toBe(1);
  expect(asked.stderr).toContain('this takes the choice "top" out of Client.grade; 1 record');
  await undoChange(dir, captureIo(), change, { yes: true });
  expect(migrated()).toEqual([{ model: "Customer", field: "level", from: "top", to: "low" }]);
});

test("a name that goes back to one of the app's own columns takes no column with it", () => {
  const signIn = "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: private\n";
  for (const auth of [signIn, AUTH]) {
    // An app from before such a name was refused (core's names.ts), and the rename that mended it.
    const dir = project({ auth });
    const path = join(dir, "smithable.yml");
    const commit = (field: string, message: string) => {
      writeFileSync(path, spec().replace("score:", `${field}:`));
      git(dir, ["add", "-A"]);
      git(dir, ["commit", "-q", "-m", message]);
      return git(dir, ["rev-parse", "HEAD"]).out;
    };
    commit("ownerId", "Before");
    const args = { model: "Customer", from: "ownerId", to: "score" };
    const sha = commit(
      "score",
      `smithable: Rename\n\nSmithable-Op: ${JSON.stringify({ op: "renameField", args })}`,
    );
    const [today, after] = [specAt(dir, sha), specAt(dir, `${sha}^`)];
    if (!today || !after) throw new Error("the spec was not read");
    const { effects, lost } = takenBack(dir, sha, today, after);
    if (auth === signIn)
      expect({ effects, lost }).toEqual({ effects: [], lost: ["Customer.score"] });
    else expect(effects).toMatchObject([{ kind: "rename-field", from: "score", to: "ownerId" }]);
  }
});

test("a database that cannot be compared refuses the undo and says why", async () => {
  const dir = project();
  records(dir, [["Ada", 7, "low"]]);
  const change = await wider(dir);
  writeFileSync(databasePath(dir), "not a database, ".repeat(100));
  const io = captureIo();
  expect(await undoChange(dir, io, change, { yes: true })).toBe(1);
  expect(io.stderr).toContain(
    "with the undo snapshot (file is not a database). Nothing was undone.",
  );
  expect(git(dir, ["rev-parse", "HEAD"]).out).toBe(change);
});

test.each([
  ["an error", new Error("/srv/secret: Grace")],
  ["a plain object", { errstr: "/srv/secret: Grace" }],
  ["nothing", null],
  [
    "one made to look like SQLite's",
    Object.assign(new Error(), { code: "ERR_SQLITE_ERROR", errstr: "/srv/secret: Grace" }),
  ],
  [
    "one that throws when read",
    Object.defineProperty(new Error(), "code", {
      get: () => {
        throw new Error("/srv/secret: Grace");
      },
    }),
  ],
])("a refused compare never repeats the words of %s", async (_, thrown) => {
  const dir = project();
  records(dir, [["Ada", 7, "low"]]);
  const change = await wider(dir);
  const db = new DatabaseSync(databasePath(dir));
  db.exec(`INSERT INTO "${columnOf("Customer", "id").table}" (name) VALUES ('Grace')`);
  db.close();
  const onPreview = () => {
    throw thrown;
  };
  const io = captureIo();
  expect(await undoChange(dir, io, change, { yes: true, onPreview })).toBe(1);
  expect(io.stderr).toContain("with the undo snapshot. Nothing was undone.");
  expect(io.stderr).not.toContain("Grace");
});
