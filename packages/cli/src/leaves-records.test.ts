// A change that touched neither the database's shape nor a row leaves the records alone when it is
// undone, and made again: nothing is asked about what came in since and none of it goes (T7334).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type AuthIR, type SpecIR, validateAuth } from "@smithable/core";
import { beforeEach, expect, test, vi } from "vitest";
import { databasePath } from "./database.js";
import { generate } from "./generate.js";
import { ensureRepository, git } from "./git.js";
import { leavesRecords } from "./leaves-records.js";
import { type Outcome, runOperation } from "./op.js";
import { redo } from "./redo.js";
import { specOf } from "./spec-of.js";
import { trace } from "./studio-trace.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { numberedChanges, type UndoPreview, undoChange, undoLatest, undoNumbers } from "./undo.js";

vi.mock("./generate.js", async (actual) => ({
  ...(await actual<typeof import("./generate.js")>()),
  generate: vi.fn(async () => 0),
}));
beforeEach(() => {
  vi.mocked(generate).mockReset();
  vi.mocked(generate).mockResolvedValue(0);
});

const SPEC = `smithable: 0.1
app: { name: Shop }
models:
  Enquiry:
    fields:
      name: string!
      status: new | done
pages:
  home:
    route: /
    landing:
      hero:
      faq:
      contact: { form: Enquiry }
  enquiries: { crud: Enquiry }
`;
const AUTH = `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: shared
defaultRole: sales
roles:
  admin: all
  sales: { pages: [enquiries] }
public: { pages: [home], create: [Enquiry] }
`;

/** A project with two enquiries in its database. */
function project() {
  const dir = tempDir("smithable-leaves-records-");
  writeFileSync(join(dir, "smithable.yml"), SPEC);
  writeFileSync(join(dir, "smithable.auth.yml"), AUTH);
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  ensureRepository(dir);
  mkdirSync(dirname(databasePath(dir)), { recursive: true });
  const sql = (text: string) => {
    const db = new DatabaseSync(databasePath(dir));
    try {
      db.exec(text);
    } finally {
      db.close();
    }
  };
  sql(`CREATE TABLE enquiries (id INTEGER PRIMARY KEY, name TEXT, status TEXT);
       INSERT INTO enquiries VALUES (1, 'Ada', 'new'), (2, 'Bo', 'new');`);
  const names = () => {
    const db = new DatabaseSync(databasePath(dir), { readOnly: true });
    try {
      return db
        .prepare("SELECT name FROM enquiries ORDER BY id")
        .all()
        .map((row) => row.name);
    } finally {
      db.close();
    }
  };
  const op = async (name: string, args: Record<string, unknown>) => {
    const io = captureIo();
    expect(await runOperation(dir, io, name, args, { yes: true }), io.stderr).toBe(0);
    return git(dir, ["rev-parse", "HEAD"]).out;
  };
  const button = (text: string) =>
    op("setText", { path: ["pages", "home", "hero", "button"], text });
  return { dir, sql, names, op, button };
}
const content = (dir: string) => {
  const path = join(dir, "smithable.content.yml");
  return existsSync(path) ? readFileSync(path, "utf8") : "";
};

test("undo of a button's text asks nothing and keeps the enquiry that came in since", async () => {
  const { dir, sql, names, button } = project();
  const change = await button("Ask for a quote");
  sql("INSERT INTO enquiries VALUES (3, 'Cleo', 'new')");
  sql("UPDATE enquiries SET name = 'Bob' WHERE id = 2");
  const check = captureIo();
  let preview: UndoPreview | undefined;
  const onPreview = (value: UndoPreview) => {
    preview = value;
  };
  expect(await undoLatest(dir, check, { check: true, requirePreview: true, onPreview })).toBe(0);
  expect(check.stdout).not.toContain("loses");
  expect(preview).toBeUndefined();
  // As Studio asks for it, by its id: nothing is to be confirmed.
  const io = captureIo();
  const outcome: Outcome = {};
  expect(await undoChange(dir, io, change, { requirePreview: true, outcome }), io.stderr).toBe(0);
  expect(outcome.needsConfirm).toBeUndefined();
  expect(io.stdout).toContain("It touched no records, so they are as they were.");
  expect(content(dir)).not.toContain("Ask for a quote");
  expect(names()).toEqual(["Ada", "Bob", "Cleo"]);

  // Made again, and undone again: what came in between stays each time.
  sql("INSERT INTO enquiries VALUES (4, 'Dan', 'new')");
  const again = captureIo();
  expect(await redo(dir, again, {}), again.stderr).toBe(0);
  expect(content(dir)).toContain("Ask for a quote");
  sql("INSERT INTO enquiries VALUES (5, 'Eve', 'new')");
  expect(await undoLatest(dir, captureIo(), { requirePreview: true })).toBe(0);
  expect(names()).toEqual(["Ada", "Bob", "Cleo", "Dan", "Eve"]);
});

test("several such changes go back together with no question; one among them that is not asks", async () => {
  const { dir, sql, names, op, button } = project();
  const newest = () => Math.max(...numberedChanges(dir).map((c) => c.number));
  await button("Ask");
  const first = newest();
  await op("moveSection", { page: "home", section: "contact", before: "faq" });
  await op("setApp", { name: "Painters" });
  sql("INSERT INTO enquiries VALUES (3, 'Cleo', 'new')");
  const all = captureIo();
  expect(
    await undoNumbers(dir, all, `${first}..${newest()}`, { requirePreview: true }),
    all.stderr,
  ).toBe(0);
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe(SPEC);
  expect(names()).toEqual(["Ada", "Bo", "Cleo"]);

  await op("changeField", { model: "Enquiry", field: "status", type: "new | done | later" });
  const choice = newest();
  await button("Ask");
  sql("INSERT INTO enquiries VALUES (4, 'Dan', 'later')");
  const io = captureIo();
  expect(await undoNumbers(dir, io, `${choice}..${newest()}`)).toBe(1);
  // The text went back; the choice, which a record since may hold, is asked about.
  expect(content(dir)).not.toContain("Ask");
  expect(io.stderr).toContain("Undo also loses 1 record added since this change (enquiries: 1).");
  expect(names()).toEqual(["Ada", "Bo", "Cleo", "Dan"]);
  expect(await undoLatest(dir, captureIo(), { yes: true })).toBe(0);
  expect(names()).toEqual(["Ada", "Bo", "Cleo"]);
});

test("a change that ran a migration counts as one that touched the records, whatever it was", async () => {
  const { dir, sql, button } = project();
  vi.mocked(generate).mockImplementation(async (_dir, _io, { migration }) => {
    if (migration) migration.outcome = "applied";
    return 0;
  });
  await button("Ask");
  sql("INSERT INTO enquiries VALUES (3, 'Cleo', 'new')");
  const io = captureIo();
  expect(await undoLatest(dir, io)).toBe(1);
  expect(io.stderr).toContain("Undo also loses 1 record");
});

test("a change made before this was written down asks as it did", async () => {
  const { dir, sql, button } = project();
  await button("Ask");
  const body = git(dir, ["log", "-1", "--format=%B"]).out;
  expect(body).toMatch(/^Smithable-Records: untouched$/m);
  git(dir, ["commit", "-q", "--amend", "-m", body.replace(/^Smithable-Records: .*\n/m, "")]);
  sql("INSERT INTO enquiries VALUES (3, 'Cleo', 'new')");
  expect(await undoLatest(dir, captureIo())).toBe(1);
});

test("the history says which undo puts the records back", async () => {
  const { dir, op, button } = project();
  await op("addField", { model: "Enquiry", field: "phone", type: "phone" });
  await button("Ask");
  expect(trace(dir).map((e) => e.snapshot)).toEqual([false, true]);
});

const spec = (text: string) => specOf({ spec: text, auth: AUTH }) as SpecIR;
const auth = (text: string) =>
  validateAuth({ path: "smithable.auth.yml", text }, spec(SPEC)).auth as AuthIR;
const from = { ir: spec(SPEC), auth: auth(AUTH) };
const leaves = (paths: string[], { s = SPEC, a = AUTH } = {}) =>
  leavesRecords(paths, from, { ir: spec(s), auth: auth(a) });

test("what only shows the records leaves them alone", () => {
  const shown = [
    "smithable.yml",
    "smithable.auth.yml",
    "smithable.ux.yml",
    "smithable.content.sv.yml",
    "smithable.kept.yml",
    "themes/forest.yml",
    "public/images/hero.webp",
    ".smithable/oplog.jsonl",
    "src/routes/enquiries/$id.tsx",
    "src/routeTree.gen.ts",
    "package.json",
  ];
  expect(leaves(shown)).toBe(true);
  expect(leaves(shown, { s: SPEC.replace("name: Shop", "name: Store, clock: 12h") })).toBe(true);
  expect(leaves(shown, { s: `${SPEC}  more: { crud: Enquiry }\n` })).toBe(true);
  expect(leaves(shown, { a: AUTH.replace("create: [Enquiry]", "create: []") })).toBe(true);
});

test.each([
  ["a table", "src/db/schema.ts"],
  ["a migration", "drizzle/0001_x.sql"],
  ["sample records", "samples/Enquiry.yml"],
  ["sample users", "samples/people.yml"],
  ["the project's own code", "src/custom/actions/send.ts"],
  ["how the app is built", "smithable.context.yml"],
  ["a file nobody thought of", "server.mjs"],
])("one that writes %s may have touched them", (_, path) => {
  expect(leaves(["smithable.content.yml", path])).toBe(false);
});

const finish = "actions:\n  finish: { on: Enquiry, set: { status: done } }\npages:";
test.each([
  ["a choice more", { s: SPEC.replace("new | done", "new | done | later") }],
  ["an action", { s: SPEC.replace("pages:", finish) }],
  ["the time zone", { s: SPEC.replace("name: Shop", "name: Shop, timezone: Europe/Mariehamn") }],
  ["a role more", { a: AUTH.replace("public:", "  boss: { pages: [enquiries] }\npublic:") }],
  ["another role for new people", { a: AUTH.replace("defaultRole: sales", "defaultRole: admin") }],
])("one with %s may have touched them", (_, to) => {
  expect(leaves(["smithable.yml", "smithable.auth.yml"], to)).toBe(false);
});

test("a spec that could not be read before is not told to be the same", () => {
  expect(leavesRecords([], { ...from, ir: undefined }, from)).toBe(false);
});
