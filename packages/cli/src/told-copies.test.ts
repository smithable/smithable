// The copies of the development database that a message names to a person: later changes leave them.
import { existsSync, mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, expect, test, vi } from "vitest";
import { applyProposal, confirmGoingBack, goBackFirst } from "./ask.js";
import { databasePath, keepForPerson, pruneSnapshots, snapshotDatabase } from "./database.js";
import { discardChanges, ensureRepository } from "./git.js";
import { runOperation } from "./op.js";
import { agentAnswer, type OpFlags, type Outcome } from "./op-flags.js";
import { beginOp, goBack, markWrite, stillCutOff } from "./op-recovery.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

const generated = vi.hoisted(() => ({ code: 0 }));
vi.mock("./generate.js", async (actual) => ({
  ...(await actual<typeof import("./generate.js")>()),
  generate: vi.fn(async () => generated.code),
}));

const typed = vi.hoisted(() => ({ answer: "" }));
vi.mock("node:readline/promises", async (actual) => ({
  ...(await actual<typeof import("node:readline/promises")>()),
  createInterface: () => ({ question: async () => typed.answer, close: () => {} }),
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
async function rename(value: string, flags: Partial<OpFlags> = {}) {
  const io = captureIo();
  const outcome: Outcome = {};
  const code = await runOperation(
    dir,
    io,
    "editSpec",
    { path: ["app", "name"], value },
    { yes: true, outcome, ...flags },
  );
  return { code, err: io.stderr, recovered: outcome.recovered, cutOff: outcome.cutOff };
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

/** A change killed after its migration was in, then what a person entered. */
function cutOff(...entered: string[]) {
  expect(snapshotDatabase(dir, "op-1")).toBe(true);
  expect(beginOp(dir, { id: "op-1", snapshot: true, importing: false })).toBe(true);
  sql(databasePath(dir), "CREATE TABLE __drizzle_migrations (hash TEXT, created_at INTEGER)");
  sql(databasePath(dir), "INSERT INTO __drizzle_migrations VALUES ('m', 1)");
  for (const name of entered)
    sql(databasePath(dir), `INSERT INTO customers (name) VALUES ('${name}')`);
}
const held = (...entered: string[]) => {
  expect(names(databasePath(dir))).toEqual(["Ada", ...entered]);
  expect(stillCutOff(dir)).toBe(true);
};

test("nothing entered since: it goes back without a question", async () => {
  cutOff();
  const next = await rename("Store", { yes: false });
  expect(next.code, next.err).toBe(0);
  expect(next.cutOff).toBeUndefined();
});

test("records entered since: the command asks, and --yes goes back and continues", async () => {
  cutOff("Bo", "Cy");
  const asked = await rename("Store", { yes: false });
  expect(asked.code).toBe(1);
  expect(asked.err).toContain("2 records added or changed in the app since go with it");
  expect(asked.err).toContain("cut-off-op-1. Nothing was changed.");
  expect(asked.err).toContain("Run again with --yes");
  held("Bo", "Cy");
  expect((await rename("Store")).code).toBe(0);
  expect(names(databasePath(dir))).toEqual(["Ada"]);
  expect(names(copy("cut-off-op-1"))).toEqual(["Ada", "Bo", "Cy"]);
});

test("an agent's yes counts only with the plan of exactly this question", async () => {
  cutOff("Bo");
  const asked = await rename("Store", agentAnswer(undefined, undefined));
  const plan = asked.cutOff?.digest ?? "";
  expect(asked.err).toContain(plan);
  expect((await rename("Store", agentAnswer(true, undefined))).code).toBe(1);
  held("Bo");
  // One more record since: another question.
  sql(databasePath(dir), "INSERT INTO customers (name) VALUES ('Cy')");
  const later = await rename("Store", agentAnswer(true, plan));
  expect(later.code).toBe(1);
  held("Bo", "Cy");
  const gone = await rename("Store", agentAnswer(true, later.cutOff?.digest));
  expect(gone.code, gone.err).toBe(0);
  expect(names(databasePath(dir))).toEqual(["Ada"]);
});

test("Studio asks for itself: a change's own yes is no answer, going back is", async () => {
  cutOff("Bo");
  const asked = await rename("Store", { cutOffApart: true });
  expect(asked.code).toBe(1);
  held("Bo");
  const io = captureIo();
  const other: Outcome = {};
  expect(await goBack(dir, io, "another", other)).toBe(1);
  expect(other.cutOff).toEqual(asked.cutOff);
  held("Bo");
  const outcome: Outcome = {};
  expect(await goBack(dir, io, asked.cutOff?.digest ?? "", outcome)).toBe(0);
  expect(outcome.recovered).toContain("cut-off-op-1");
  expect((await rename("Store", { cutOffApart: true })).code).toBe(0);
});

/** A proposal as Ask has it, renaming the app; applied after the person's yes to it. */
const propose = (more: Parameters<typeof applyProposal>[5]) => {
  const args = { path: ["app", "name"], value: "Store" };
  return applyProposal(
    dir,
    captureIo(),
    "Call it Store",
    {
      kind: "change",
      files: { spec: "" },
      operations: [{ op: "editSpec", args, description: "Renames the app", destructive: false }],
      usage: [],
    },
    undefined,
    more,
  );
};

test("a proposal from Ask in Studio: its own yes is no answer, and after going back it is applied", async () => {
  cutOff("Bo");
  const asked: Outcome = {};
  expect(await propose({ outcome: asked, cutOffApart: true })).toBe(1);
  expect(asked.cutOff?.question).toContain("1 record added or changed in the app since");
  held("Bo");
  expect(await goBack(dir, captureIo(), asked.cutOff?.digest ?? "", {})).toBe(0);
  expect(await propose({ outcome: {}, cutOffApart: true })).toBe(0);
  expect(names(databasePath(dir))).toEqual(["Ada"]);
  expect(names(copy("cut-off-op-1"))).toEqual(["Ada", "Bo"]);
});

test("a proposal from Ask in a terminal: going back is a question of its own", async () => {
  // Nothing was cut off: nothing more is asked.
  expect(await confirmGoingBack(dir, captureIo(), false)).toBe(true);
  cutOff("Bo");
  const tty = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
  Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });
  try {
    const io = captureIo();
    typed.answer = "n";
    expect(await confirmGoingBack(dir, io, false)).toBe(0);
    expect(io.stdout).toContain("1 record added or changed in the app since goes with it");
    expect(io.stdout).toContain("Nothing was changed.");
    held("Bo");
    typed.answer = "y";
    expect(await confirmGoingBack(dir, captureIo(), false)).toBe(true);
  } finally {
    if (tty) Object.defineProperty(process.stdin, "isTTY", tty);
    else Reflect.deleteProperty(process.stdin, "isTTY");
  }
  // The yes to the proposal alone goes back over nothing.
  expect(await propose({})).toBe(1);
  held("Bo");
  // Without a terminal only --yes goes on.
  expect(await goBackFirst(dir, captureIo(), { yes: true })).toBe(true);
  expect(await propose({})).toBe(0);
  expect(names(databasePath(dir))).toEqual(["Ada"]);
});

test("a run that sets the project up asks nobody: it goes back and says so", async () => {
  cutOff("Bo");
  const next = await rename("Store", { yes: false, setup: true });
  expect(next.code, next.err).toBe(0);
  expect(next.err).toContain("it is kept as the snapshot cut-off-op-1");
  expect(names(copy("cut-off-op-1"))).toEqual(["Ada", "Bo"]);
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
