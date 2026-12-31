// An undo never takes a written migration away: a published app may have applied it. A change is
// published, undone, published again, followed by another change and published once more; the app's
// own src/db/index.ts starts each time and has its records. The database packages are stubs
// (node:sqlite, the migrator's own rule, a drizzle-kit that adds and drops columns).
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { carryMarksSql } from "@smithable/adapter-tanstack";
import { validateSpec } from "@smithable/core";
import { afterEach, expect, test, vi } from "vitest";
import {
  conversionFills,
  conversionRecords,
  conversions,
  misfits,
  requiredFills,
} from "./convert-fields.js";
import {
  copyForTrial,
  databasePath,
  dropTrial,
  heldRecords,
  snapshotDatabase,
} from "./database.js";
import { askedBy, deploy } from "./deploy.js";
import {
  applyPending,
  type GenerateFlags,
  generateStandalone,
  hashFile,
  type MigrationPlan,
  readRecord,
  runTools,
} from "./generate.js";
import { ensureRepository, git } from "./git.js";
import { heldColumns } from "./held-records.js";
import { runOperation } from "./op.js";
import type { OpFlags, Outcome } from "./op-flags.js";
import { pendingStops } from "./pending-first.js";
import { stepsFor, stopWorkers } from "./project-worker.js";
import { publishDrops } from "./publish-drops.js";
import {
  beginDeployment,
  deletedByPublish,
  publishWord,
  recordDeployment,
  releaseDeletes,
  releaseReview,
} from "./release-review.js";
import { holdSecretsFromJson, releaseSecretsForTests } from "./secrets.js";
import { migrationsOf, projectMigrations, sayTakenBack, startOf } from "./taken-back.js";
import { STUBS } from "./test-app-packages.js";
import { captureIo } from "./test-io.js";
import { type StudioUndoWords, type UndoPreview, undoChange, undoLatest } from "./undo.js";
import { specAt } from "./undo-forward.js";
import { START as START_CODE } from "./upgrade-records.js";

// An operation's app is not written here: these projects have packages of their own.
vi.mock(import("./generate.js"), async (original) => ({
  ...(await original()),
  generate: async () => 0,
}));

/** What a test does as soon as the journal lists a new migration. */
let listed: (() => void) | undefined;
vi.mock(import("./tool-steps.js"), async (original) => {
  const steps = await original();
  return {
    ...steps,
    createMigration: async (...args) => {
      const made = await steps.createMigration(...args);
      listed?.();
      return made;
    },
  };
});

/** What a test does at each moment another process can see: a file half written, whole, or renamed. */
let seen: (() => void) | undefined;
/** What a test does before a file is renamed to this path. */
let renaming: ((to: string) => void) | undefined;
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  const writeFileSync: typeof fs.writeFileSync = (file, data, options) => {
    if (seen && typeof data === "string" && !(options as { flag?: string } | undefined)?.flag) {
      fs.writeFileSync(file, data.slice(0, data.length / 2), options);
      seen();
    }
    fs.writeFileSync(file, data, options);
    seen?.();
  };
  const renameSync: typeof fs.renameSync = (from, to) => {
    renaming?.(String(to));
    fs.renameSync(from, to);
    seen?.();
  };
  return { ...fs, writeFileSync, renameSync, default: { ...fs, writeFileSync, renameSync } };
});

const roots: string[] = [];
/** What a test does before a statement runs in the app's database, inside its transaction too. */
const probe = globalThis as typeof globalThis & { running?: (statement: string) => void };
afterEach(() => {
  listed = seen = renaming = undefined;
  delete probe.running;
  stopWorkers();
  releaseSecretsForTests();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

type Fields = Record<string, string>;
const START: Fields = { name: "string!", allergens: "string" };

function write(dir: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
}

const STORED: Record<string, string> = { int: "integer", money: "integer", decimal: "real" };

/** The column a field is stored in: a reference to a kind of record is that name with `_id`. */
const stored = (name: string, type = "") => (/^[A-Z]/.test(type) ? `${name}_id` : name);

/** The spec and the schema of an app with one kind of record. */
const app = (fields: Fields) => ({
  "smithable.yml": `smithable: 0.1\napp: { name: Menu }\nmodels:\n  Dish:\n    fields:\n${Object.entries(
    fields,
  )
    .map(([name, type]) => `      ${name}: ${type}\n`)
    .join("")}pages:\n  dishes: { crud: Dish }\n`,
  "src/db/schema.ts": `export const tables = ${JSON.stringify(
    {
      dishes: {
        name: "dishes",
        columns: Object.fromEntries(
          [["id", ""], ...Object.entries(fields)].map(([name, type]) => [
            stored(name as string, type),
            {
              name: stored(name as string, type),
              type: STORED[type?.replace(/!.*/, "") ?? ""] ?? "text",
              notNull: type?.includes("!"),
            },
          ]),
        ),
      },
    },
    null,
    1,
  )};\n`,
});

function sql<T>(file: string, text: string): T[] {
  const db = new DatabaseSync(file);
  try {
    return db.prepare(text).all() as T[];
  } finally {
    db.close();
  }
}

/** An app with its first migration, and one record in development. */
async function project(start = START): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "smithable-undo-forward-"));
  roots.push(dir);
  const index = readFileSync(
    new URL("../../adapter-tanstack/templates/src/db/index.ts", import.meta.url),
    "utf8",
  );
  const first = app(start);
  write(dir, {
    ...first,
    ...Object.fromEntries(Object.entries(STUBS).map(([p, t]) => [`node_modules/${p}`, t])),
    ".gitignore": "node_modules/\ndata/\nlive/\n",
    "smithable.auth.yml":
      "smithableAuth: 0.1\nadmins: [owner@example.com]\nsignIn:\n  providers: [email]\ndefaultAccess: shared\ndefaultRole: staff\nroles:\n  admin: all\n  staff:\n    pages: [dishes]\n",
    "package.json": '{"name":"app","type":"module","imports":{"#/*":"./src/*.ts"}}',
    "src/db/index.ts": index.replace(/"(\.\/(?:schema|changed-values))"/g, '"$1.ts"'),
    "src/db/changed-values.ts": readFileSync(
      new URL("../../adapter-tanstack/templates/src/db/changed-values.ts", import.meta.url),
      "utf8",
    ),
    "src/kit/visitor.ts":
      'export const dataDir = process.env.DATA_DIR ?? "data", demo = process.env.DEMO_VISITORS === "1", visitor = () => undefined;\n',
    "src/kit/people-match.ts":
      "export const fold = (text) => text;\nexport const sortKey = fold;\n",
    "drizzle/0000_start.sql": `CREATE TABLE \`dishes\` (\`id\` integer PRIMARY KEY, ${Object.entries(
      start,
    )
      .map(
        ([name, type]) =>
          `\`${name}\` ${STORED[type.replace(/!.*/, "")] ?? "text"}${type.includes("!") ? " NOT NULL" : ""}`,
      )
      .join(", ")});`,
    "drizzle/meta/_journal.json": JSON.stringify({
      version: "7",
      dialect: "sqlite",
      entries: [{ idx: 0, version: "6", when: 100, tag: "0000_start", breakpoints: true }],
    }),
    "drizzle/meta/0000_snapshot.json": JSON.stringify({
      id: "id0",
      tables: JSON.parse(/= (.*);/s.exec(first["src/db/schema.ts"])?.[1] ?? ""),
    }),
  });
  // The app's own runner.
  mkdirSync(join(dir, "node_modules/.bin"));
  writeFileSync(
    join(dir, "node_modules/.bin/tsx"),
    `#!/bin/sh\nexec "${process.execPath}" "$@"\n`,
    { mode: 0o755 },
  );
  ensureRepository(dir);
  expect(publish(dir, "data")).toBe("");
  sql(databasePath(dir), `INSERT INTO dishes VALUES (1, 'Soup', '${start.due ? "5" : "fish"}')`);
  return dir;
}

/** The app's own start on a database of its own; what it said when it stopped. */
function start(dir: string, data = "live", agreed = ""): string {
  const run = spawnSync(process.execPath, ["src/db/index.ts"], {
    cwd: dir,
    env: { ...process.env, DATA_DIR: data, MIGRATION_DELETES: agreed },
    encoding: "utf8",
  });
  return run.status === 0 ? "" : (/Error: (.*)/.exec(run.stderr)?.[1] ?? run.stderr);
}
/** The same by an owner who agrees to what it says it deletes. */
function publish(dir: string, data = "live"): string {
  const said = start(dir, data);
  const agreed = word(said);
  return agreed ? start(dir, data, agreed) : said;
}
const live = (dir: string) => sql(join(dir, "live/db/app.db"), "SELECT * FROM dishes");

/** A change as the operation layer makes one: the files, its migration, a copy of the database. */
async function change(
  dir: string,
  fields: Fields,
  recorded: { op: string; args: Record<string, unknown> },
  renames: { model: string; from: string; to: string; reference: boolean }[] = [],
  takesBack: string[] = [],
): Promise<string> {
  const id = `copy-${git(dir, ["rev-parse", "--short", "HEAD"]).out}`;
  snapshotDatabase(dir, id);
  const today = specAt(dir, "HEAD");
  const schema = readFileSync(join(dir, "src/db/schema.ts"), "utf8");
  write(dir, app(fields));
  const next = validateSpec({ path: "smithable.yml", text: app(fields)["smithable.yml"] }).ir;
  const converts = today && next ? conversions(today, next, { renames }) : [];
  const names = { renames };
  const fill =
    today && next
      ? [...conversionFills(today, next, names), ...requiredFills(today, next, names)]
      : [];
  const io = captureIo();
  const pairs = (recorded.args.renames ?? []) as string[];
  const values = pairs.map((pair) => {
    const [from = "", to = ""] = pair.split("=");
    return { model: String(recorded.args.model), field: String(recorded.args.field), from, to };
  });
  const plan = { name: recorded.op, renames, values, converts, fill, takesBack, apply: true };
  // As an operation says it: the files that changed.
  const same = readFileSync(join(dir, "src/db/schema.ts"), "utf8") === schema;
  // A real schema.ts lists a choice's values, so it changes with them.
  const schemaToo = !same || values.length > 0;
  const files = ["smithable.yml", ...(schemaToo ? ["src/db/schema.ts"] : [])];
  expect(await runTools(dir, io, plan, files), io.stderr).toBe(0);
  git(dir, ["add", "-A"]);
  git(dir, [
    "commit",
    "-q",
    "-m",
    `smithable: ${recorded.op}\n\nSmithable-Op: ${JSON.stringify(recorded)}\nSmithable-Snapshot: ${id}\n`,
  ]);
  return git(dir, ["rev-parse", "HEAD"]).out;
}
const note = (dir: string, fields: Fields) =>
  change(
    dir,
    { ...fields, note: "string" },
    { op: "addField", args: { model: "Dish", field: "note", type: "string" } },
  );

const removed = { op: "removeField", args: { model: "Dish", field: "allergens" } };
const renamed = { op: "renameField", args: { model: "Dish", from: "allergens", to: "contents" } };
const asRename = [{ model: "Dish", from: "allergens", to: "contents", reference: false }];

test.each([
  ["a field removed", { name: "string!" }, removed, [], null],
  ["a field renamed", { name: "string!", contents: "string" }, renamed, asRename, "fish"],
  [
    "a field added",
    { ...START, extra: "string" },
    { op: "addField", args: { model: "Dish", field: "extra", type: "string" } },
    [],
    "fish",
  ],
] as [string, Fields, typeof removed, typeof asRename, string | null][])(
  "%s, published, undone and followed by another change: the app starts with its records",
  async (_, fields, recorded, renames, allergens) => {
    const dir = await project();
    cpSync(join(dir, "data"), join(dir, "live"), { recursive: true });
    const before = git(dir, ["rev-parse", "HEAD"]).out;
    await change(dir, fields, recorded, renames);
    expect(publish(dir)).toBe("");
    const written = readdirSync(join(dir, "drizzle"));

    const io = captureIo();
    // Only what the change added is deleted at the next publish, so only that is asked about.
    const asks = recorded.op === "addField";
    if (asks) expect(await undoLatest(dir, captureIo())).toBe(1);
    expect(await undoLatest(dir, io, { yes: asks }), io.stderr).toBe(0);
    // Every migration stays, one more after them; every other file is as it was.
    expect(readdirSync(join(dir, "drizzle"))).toEqual(expect.arrayContaining(written));
    expect(git(dir, ["diff", "--name-only", before, "HEAD", "--", ".", ":!drizzle"]).out).toBe("");
    expect(git(dir, ["status", "--porcelain"]).out).toBe("");
    // In development nothing is lost.
    expect(sql(databasePath(dir), "SELECT * FROM dishes")).toEqual([
      { id: 1, name: "Soup", allergens: "fish" },
    ]);
    expect(publish(dir)).toBe("");
    expect(live(dir)).toEqual([{ id: 1, name: "Soup", allergens }]);

    await note(dir, START);
    expect(publish(dir)).toBe("");
    expect(publish(dir, "data")).toBe("");
    expect(live(dir)).toEqual([{ id: 1, name: "Soup", allergens, note: null }]);
  },
);

/** Every change that takes values away: the fields after it, the operation, and one record's values. */
const LOSING: [string, Fields, { op: string; args: Record<string, unknown> }][] = [
  ["a field removed", { name: "string!" }, removed],
  [
    "a type narrowed",
    { name: "string!", allergens: "int" },
    { op: "changeField", args: { model: "Dish", field: "allergens", type: "int" } },
  ],
  [
    // The same column: only the values change, and nothing is there to write back.
    "a text made a date",
    { name: "string!", allergens: "date" },
    { op: "changeField", args: { model: "Dish", field: "allergens", type: "date" } },
  ],
];

test.each(LOSING)(
  "%s and undone before anything is published loses nothing in a published app",
  async (_, fields, recorded) => {
    const dir = await project();
    cpSync(join(dir, "data"), join(dir, "live"), { recursive: true });
    await change(dir, fields, recorded);
    const io = captureIo();
    // Nothing is asked: what the change itself cleared is nobody's edit, and comes back.
    expect(await undoLatest(dir, io), io.stderr).toBe(0);
    expect(io.stderr).toBe("");
    expect(publish(dir)).toBe("");
    const rows = [{ id: 1, name: "Soup", allergens: "fish" }];
    expect(live(dir)).toEqual(rows);
    // It goes on from there: another change, and the same one made and undone again.
    await note(dir, START);
    await change(dir, { ...fields, note: "string" }, recorded);
    expect(await undoLatest(dir, captureIo())).toBe(0);
    expect(publish(dir)).toBe("");
    expect(publish(dir, "data")).toBe("");
    expect(live(dir)).toEqual([{ ...rows[0], note: null }]);
    expect(sql(databasePath(dir), "SELECT * FROM dishes")).toEqual(live(dir));
  },
);

test.each(LOSING)(
  "%s: only a record edited after it is asked about",
  async (_, fields, recorded) => {
    const dir = await project();
    sql(databasePath(dir), "INSERT INTO dishes VALUES (2, 'Stew', 'nuts')");
    await change(dir, fields, recorded);
    sql(databasePath(dir), "UPDATE dishes SET name = 'Broth' WHERE id = 1");
    const io = captureIo();
    expect(await undoLatest(dir, io)).toBe(1);
    expect(io.stderr).toContain(
      "It puts back the earlier values of 1 record edited since (dishes: 1).",
    );
    // The copy it was compared with is not left behind.
    expect(
      readdirSync(join(dir, "data/.smithable/snapshots")).filter((f) => /^compare/.test(f)),
    ).toEqual([]);
  },
);

test("an earlier change undone as a new one, that undone too and made again, loses nothing in a published app", async () => {
  const dir = await project();
  cpSync(join(dir, "data"), join(dir, "live"), { recursive: true });
  const sha = await change(dir, { name: "string!" }, removed);
  const back = () =>
    change(dir, START, { op: "undo", args: { change: sha } }, [], migrationsOf(dir, sha));
  await back();
  const io = captureIo();
  expect(await undoLatest(dir, io, { yes: true }), io.stderr).toBe(0);
  await back();
  expect(publish(dir)).toBe("");
  expect(live(dir)).toEqual([{ id: 1, name: "Soup", allergens: "fish" }]);
});

test("the project's own app keeps its values when the change before the undone one is undone too", async () => {
  const dir = await project();
  // A change without a migration, whose copy of the database knows of none that follow.
  snapshotDatabase(dir, "copy-title");
  write(dir, { "smithable.yml": app(START)["smithable.yml"].replace("Menu", "Our menu") });
  git(dir, ["commit", "-qam", "smithable: title\n\nSmithable-Snapshot: copy-title\n"]);
  await change(dir, { name: "string!" }, removed);
  for (const _ of [1, 2]) {
    const io = captureIo();
    expect(await undoLatest(dir, io), io.stderr).toBe(0);
  }
  expect(publish(dir, "data")).toBe("");
  expect(sql(databasePath(dir), "SELECT * FROM dishes")).toEqual([
    { id: 1, name: "Soup", allergens: "fish" },
  ]);
});

/** A field somebody else added: its migration is in the project and not yet in this database. */
async function pulled(dir: string, fields: Fields): Promise<void> {
  const io = captureIo();
  write(dir, app(fields));
  const plan = { name: "pulled", renames: [], apply: false };
  expect(await runTools(dir, io, plan, ["src/db/schema.ts"]), io.stderr).toBe(0);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "A field from somebody else"]);
}

test("an undo gives the database what somebody else's migration added", async () => {
  const dir = await project();
  await pulled(dir, { ...START, place: "string" });
  expect(pendingStops(dir)).toBeUndefined();
  await note(dir, { ...START, place: "string" });
  const io = captureIo();
  expect(await undoLatest(dir, io, { yes: true }), io.stderr).toBe(0);
  expect(sql(databasePath(dir), "SELECT * FROM dishes")).toEqual([
    { id: 1, name: "Soup", allergens: "fish", place: null },
  ]);
  expect(publish(dir, "data")).toBe("");
});

test("Undo restores the saved database when the latest migration is listed twice", async () => {
  const dir = await project();
  const file = databasePath(dir);
  const rows = () => sql(file, "SELECT * FROM dishes ORDER BY id");
  const ledger = () =>
    sql(file, "SELECT hash, created_at FROM __drizzle_migrations ORDER BY rowid");
  const before = rows();
  const fields = { ...START, budget: "string" };
  const recorded = { op: "addField", args: { model: "Dish", field: "budget", type: "string" } };
  await change(dir, fields, recorded);
  const applied = ledger();
  sql(
    file,
    "INSERT INTO __drizzle_migrations (hash, created_at) SELECT hash, created_at FROM __drizzle_migrations ORDER BY rowid DESC LIMIT 1",
  );
  sql(file, "INSERT INTO dishes (name, allergens, budget) VALUES ('Stew', 'nuts', '2400')");
  const doubled = [ledger(), rows()];
  const asked = captureIo();
  expect(await undoLatest(dir, asked)).toBe(1);
  expect(asked.stderr).toContain("drops 1 record added");
  expect([ledger(), rows()]).toEqual(doubled);
  const newest = "SELECT hash FROM __drizzle_migrations ORDER BY rowid DESC LIMIT 1";
  sql(file, `UPDATE __drizzle_migrations SET created_at = created_at + 1 WHERE hash = (${newest})`);
  const changed = [ledger(), rows()];
  const head = git(dir, ["rev-parse", "HEAD"]).out;
  const refused = captureIo();
  expect(await undoLatest(dir, refused, { yes: true })).toBe(1);
  expect(refused.stderr).toContain("could not verify the migrations it would replay");
  expect([ledger(), rows()]).toEqual(changed);
  expect(git(dir, ["rev-parse", "HEAD"]).out).toBe(head);
  sql(file, `UPDATE __drizzle_migrations SET created_at = created_at - 1 WHERE hash = (${newest})`);
  const undo = captureIo();
  expect(await undoLatest(dir, undo, { yes: true }), undo.stderr).toBe(0);
  expect(rows()).toEqual(before);
  expect(ledger()).toHaveLength(applied.length + 1);
  expect(ledger().slice(0, -1)).toEqual(applied);
});

test("an undo with somebody else's migration after the change says which values go, and asks", async () => {
  const dir = await project();
  cpSync(join(dir, "data"), join(dir, "live"), { recursive: true });
  write(dir, {
    "smithable.content.yml":
      "smithableContent: 0.1\nmodels:\n  Dish:\n    pluralLabel: Menu items\n    fields:\n      allergens: { label: Allergy note }\n",
  });
  git(dir, ["add", "smithable.content.yml"]);
  git(dir, ["commit", "-qm", "Name the app's fields"]);
  await change(dir, { name: "string!" }, removed);
  await pulled(dir, { place: "string", name: "string!" });
  const io = captureIo();
  let terminal: UndoPreview | undefined;
  expect(await undoLatest(dir, io, { onPreview: (value) => (terminal = value) })).toBe(1);
  expect(io.stderr).toContain(
    "what the change removed comes back empty: the values of dishes.allergens (1 record).",
  );
  const studio: StudioUndoWords = {};
  const outcome: { summary?: string } = {};
  let preview: UndoPreview | undefined;
  expect(
    await undoLatest(dir, captureIo(), {
      studio,
      outcome,
      onPreview: (value) => (preview = value),
    }),
  ).toBe(1);
  expect(preview?.confirmation).toBe(terminal?.confirmation);
  expect(preview?.warning).toContain("This change is still in place.");
  expect(preview?.warning).toContain("1 allergy note on menu items");
  expect(preview?.warning).toContain("Continue only if you can leave those values as described.");
  expect(preview?.warning).not.toContain("dishes.allergens");
  expect(outcome.summary).toBe(preview?.warning);
  const yes = captureIo();
  expect(await undoLatest(dir, yes, { yes: true }), yes.stderr).toBe(0);
  const rows = [{ id: 1, name: "Soup", allergens: null, place: null }];
  expect(publish(dir)).toBe("");
  expect(live(dir)).toEqual(rows);
  expect(sql(databasePath(dir), "SELECT * FROM dishes")).toEqual(rows);
});

const EXTRA: Fields = { ...START, budget: "string" };
const added = { op: "addField", args: { model: "Dish", field: "budget", type: "string" } };
/** The word that agrees to what a refused start says it deletes. */
const word = (said: string) => /MIGRATION_DELETES=(\S+)/.exec(said)?.[1] ?? "";
/** The same without its own mark: a yes counts once, so each is another one. */
const plain = (text = "") => text.replace(/\b([0-9a-f]{32})\.[0-9a-f]{8}:/, "$1:");
/** What a refused start asks about, without the marks of the records. */
const namesIn = (said: string) =>
  word(said)
    .split(":")[1]
    ?.replace(/=[0-9a-f]{8}/g, "");
const says = (dir: string) => deletedByPublish(dir)?.deletes.map((d) => d.says);
/** A field added, published here and filled in there, with the project's own copy left empty. */
async function filled(recorded: boolean): Promise<string> {
  const dir = await project();
  cpSync(join(dir, "data"), join(dir, "live"), { recursive: true });
  await change(dir, EXTRA, added);
  expect(publish(dir)).toBe("");
  if (recorded) recordDeployment(dir);
  sql(join(dir, "live/db/app.db"), "INSERT INTO dishes VALUES (2, 'Stew', 'nuts', '2400')");
  return dir;
}

test.each([
  ["recorded here", true, "The next publish"],
  ["not recorded here", false, "Only if this change is published: the next publish"],
] as const)(
  "undoing a field published and filled there, the publish %s, names what goes and asks (T6224)",
  async (_, recorded, begins) => {
    const dir = await filled(recorded);
    const loss = `${begins} deletes the budget values on dishes in the published app, and they do not come back.`;
    const checked = captureIo();
    expect(await undoLatest(dir, checked, { check: true })).toBe(0);
    expect(checked.stdout).toBe(`Can undo "addField": it is the newest change. ${loss}\n`);
    // Not agreed to: nothing changes, here or there, and a publish keeps every value.
    const head = git(dir, ["rev-parse", "HEAD"]).out;
    const studio: StudioUndoWords = {};
    let preview: UndoPreview | undefined;
    const asked = captureIo();
    const flags = { studio, requirePreview: true, onPreview: (p: UndoPreview) => (preview = p) };
    expect(await undoLatest(dir, asked, flags)).toBe(1);
    expect(studio.preview).toBe(loss);
    expect(asked.stderr).toContain("Run again with --yes to undo anyway.");
    expect(git(dir, ["rev-parse", "HEAD"]).out).toBe(head);
    expect(git(dir, ["status", "--porcelain"]).out).toBe("");
    expect(publish(dir)).toBe("");
    expect(live(dir)[1]).toEqual({ id: 2, name: "Stew", allergens: "nuts", budget: "2400" });
    // Agreed to what was shown: the undo is made, and the publish says it once more.
    const yes = captureIo();
    expect(
      await undoLatest(dir, yes, { ...flags, confirmation: preview?.confirmation ?? "" }),
      yes.stderr,
    ).toBe(0);
    expect(says(dir)).toEqual(recorded ? ["the budget values on dishes"] : undefined);
    // However it is started, the published app does not delete them unasked.
    const refused = start(dir);
    expect(refused).toMatch(
      /^This version deletes dishes\.budget \(1 record\), and they do not come back\. Nothing has changed yet\. To delete them, start it with MIGRATION_DELETES=[0-9a-f]{32}\.[0-9a-f]{8}:dishes\.budget=[0-9a-f]{8}$/,
    );
    const agree = word(refused);
    // Another plan, another field, and the right names without the mark of these very records.
    for (const agreed of [
      agree.replace(/^./, (c) => (c === "0" ? "1" : "0")),
      agree.replace("budget", "name"),
      agree.replace(/=.*/, ""),
      agree.replace(/=.*/, "=00000000"),
    ])
      expect(plain(start(dir, "live", agreed))).toBe(plain(refused));
    expect(live(dir)[1]).toEqual({ id: 2, name: "Stew", allergens: "nuts", budget: "2400" });
    expect(start(dir, "live", agree)).toBe("");
    expect(live(dir)).toEqual([
      { id: 1, name: "Soup", allergens: "fish" },
      { id: 2, name: "Stew", allergens: "nuts" },
    ]);
  },
);

test("a yes counts for one plan on one database, and a refusal writes nothing, the kept copy included", async () => {
  const dir = await filled(false);
  const copy = join(dir, "live/db/before-migration.db");
  const kept = readFileSync(copy);
  expect(await undoLatest(dir, captureIo(), { yes: true })).toBe(0);
  const undone = projectMigrations(dir).at(-1)?.tag;
  await pulled(dir, { ...START, place: "string" });
  const agreed = word(start(dir));
  expect(plain(agreed)).toMatch(/^[0-9a-f]{32}:dishes\.budget=[0-9a-f]{8}$/);
  expect(readFileSync(copy)).toEqual(kept);
  // The same first and last migration and the same names, but another statement on the way.
  const path = join(dir, `drizzle/${undone}.sql`);
  const was = readFileSync(path, "utf8");
  writeFileSync(path, `${was}--> statement-breakpoint\nUPDATE dishes SET name = 'Other';`);
  const other = word(start(dir, "live", agreed));
  expect(other).toMatch(/:dishes\.budget=[0-9a-f]{8}$/);
  expect(plain(other)).not.toBe(plain(agreed));
  writeFileSync(path, was);
  // The right plan without this loss among what was agreed to.
  expect(start(dir, "live", agreed.replace("budget", "name"))).toContain(
    "dishes.budget (1 record)",
  );
  expect(readFileSync(copy)).toEqual(kept);
  expect(live(dir)[1]).toEqual({ id: 2, name: "Stew", allergens: "nuts", budget: "2400" });
  expect(start(dir, "live", agreed)).toBe("");
  expect(readFileSync(copy)).not.toEqual(kept);
  // Left in the settings, it agrees to nothing later.
  expect(pendingStops(dir)).toBeUndefined();
  await change(dir, { name: "string!", place: "string" }, removed);
  expect(start(dir, "live", agreed)).toContain("This version deletes dishes.allergens (2 records)");
});

test("a refused start of a demo leaves the visitors' copies, and one that comes up takes them away", async () => {
  const dir = await filled(false);
  const visitor = join(dir, "live/visitors/a/app.db");
  mkdirSync(join(visitor, ".."), { recursive: true });
  writeFileSync(visitor, "theirs");
  expect(await undoLatest(dir, captureIo(), { yes: true })).toBe(0);
  vi.stubEnv("DEMO_VISITORS", "1");
  const agreed = word(start(dir));
  expect(existsSync(visitor)).toBe(true);
  expect(start(dir, "live", agreed)).toBe("");
  vi.unstubAllEnvs();
  expect(existsSync(visitor)).toBe(false);
});

test("a yes counts once: an older copy put back keeps its values until it is asked again", async () => {
  for (const emptied of [false, true]) {
    const dir = await filled(false);
    const file = join(dir, "live/db/app.db");
    const backup = join(dir, "live/backup.db"); // in no commit, as live/ is ignored
    sql(file, `VACUUM INTO '${backup}'`);
    expect(await undoLatest(dir, captureIo(), { yes: true })).toBe(0);
    const agreed = word(start(dir));
    // Agreed to and used, also where the column happened to be empty at that start.
    if (emptied) sql(file, "UPDATE dishes SET budget = NULL");
    expect(start(dir, "live", agreed)).toBe("");
    expect(live(dir)[1]).toEqual({ id: 2, name: "Stew", allergens: "nuts" });
    expect(start(dir, "live", agreed)).toBe("");
    // As a restore does it: the database alone, and the same settings.
    for (const end of ["", "-wal", "-shm"]) rmSync(file + end, { force: true });
    cpSync(backup, file);
    const said = start(dir, "live", agreed);
    expect(said).toContain("This version deletes dishes.budget (1 record)");
    expect(live(dir)[1]).toEqual({ id: 2, name: "Stew", allergens: "nuts", budget: "2400" });
    expect(start(dir, "live", word(said))).toBe("");
    expect(live(dir)[1]).toEqual({ id: 2, name: "Stew", allergens: "nuts" });
  }
});

test("a value saved while the new version starts is not deleted unasked", async () => {
  const dir = await filled(false);
  const file = join(dir, "live/db/app.db");
  sql(file, "UPDATE dishes SET budget = NULL");
  expect(await undoLatest(dir, captureIo(), { yes: true })).toBe(0);
  // The version before still runs, and is in the middle of a save.
  const running = new DatabaseSync(file);
  running.exec("BEGIN IMMEDIATE");
  running.exec("UPDATE dishes SET budget = '2400' WHERE id = 2");
  const child = spawn(process.execPath, ["src/db/index.ts"], {
    cwd: dir,
    env: { ...process.env, DATA_DIR: "live" },
  });
  let said = "";
  child.stderr.on("data", (text) => (said += text));
  const ended = new Promise((done) => child.on("close", done));
  await new Promise((done) => setTimeout(done, 1500));
  expect(child.exitCode).toBe(null);
  running.exec("COMMIT");
  running.close();
  expect(await ended).toBe(1);
  expect(said).toContain("This version deletes dishes.budget (1 record)");
  expect(live(dir)[1]).toEqual({ id: 2, name: "Stew", allergens: "nuts", budget: "2400" });
});

test("a table dropped and made again in one migration, and a renamed migration, are asked about", async () => {
  const dir = await filled(false);
  await pulled(dir, { ...EXTRA, place: "string" });
  const tag = projectMigrations(dir).at(-1)?.tag ?? "";
  const path = join(dir, `drizzle/${tag}.sql`);
  const again =
    "DROP TABLE `dishes`;--> statement-breakpoint\nCREATE TABLE `dishes` (id INTEGER PRIMARY KEY, name TEXT, allergens TEXT, budget TEXT, place TEXT);";
  writeFileSync(path, again);
  const said = start(dir);
  expect(said).toContain("This version deletes dishes (2 records)");
  expect(word(said)).toMatch(/:dishes=[0-9a-f]{8}$/);
  expect(publishDrops(dir, 2)).toEqual([{ table: "dishes" }]);
  // Another name for a migration can change what an undo takes back.
  const journal = join(dir, "drizzle/meta/_journal.json");
  writeFileSync(journal, readFileSync(journal, "utf8").replace(tag, "0002_other"));
  renameSync(path, join(dir, "drizzle/0002_other.sql"));
  expect(start(dir, "live", word(said))).toContain("This version deletes dishes (2 records)");
  expect(live(dir)).toHaveLength(2);
});

test.each([
  [
    "quoted another way",
    'DROP TABLE "dishes";--> statement-breakpoint\nCREATE TABLE "dishes" (id INTEGER PRIMARY KEY, name TEXT, allergens TEXT, budget TEXT, place TEXT);',
    "dishes (2 records)",
    "dishes",
  ],
  [
    "rebuilt without a column's values",
    "CREATE TABLE `__new_dishes` (id INTEGER PRIMARY KEY, name TEXT, allergens TEXT, budget TEXT, place TEXT);--> statement-breakpoint\nINSERT INTO `__new_dishes` (id, name, allergens) SELECT id, name, allergens FROM `dishes`;--> statement-breakpoint\nDROP TABLE `dishes`;--> statement-breakpoint\nALTER TABLE `__new_dishes` RENAME TO `dishes`;",
    "dishes.budget (1 record)",
    "dishes.budget",
  ],
  [
    "with records deleted",
    "ALTER TABLE `dishes` ADD `place` text;--> statement-breakpoint\nDELETE FROM dishes WHERE id = 2;",
    "dishes (1 record)",
    "dishes",
  ],
  [
    "with a record deleted and another one's value cleared",
    "ALTER TABLE `dishes` ADD `place` text;--> statement-breakpoint\nUPDATE dishes SET allergens = NULL WHERE id = 1;--> statement-breakpoint\nDELETE FROM dishes WHERE id = 2;",
    "dishes (1 record), dishes.allergens (1 record)",
    "dishes,dishes.allergens",
  ],
])("a migration %s is measured by what it leaves", async (_, text, loses, names) => {
  const dir = await filled(false);
  await pulled(dir, { ...EXTRA, place: "string" });
  writeFileSync(join(dir, `drizzle/${projectMigrations(dir).at(-1)?.tag}.sql`), text);
  const kept = readFileSync(join(dir, "live/db/before-migration.db"));
  const had = live(dir);
  const said = start(dir);
  expect(said).toContain(`This version deletes ${loses}, and`);
  expect(live(dir)).toEqual(had);
  expect(readFileSync(join(dir, "live/db/before-migration.db"))).toEqual(kept);
  expect(namesIn(said)).toBe(names);
  expect(start(dir, "live", word(said))).toBe("");
});

test("a trash that goes is one loss, with what its emptying takes along", async () => {
  const dir = await project();
  cpSync(join(dir, "data"), join(dir, "live"), { recursive: true });
  await pulled(dir, { ...START, deleted_at: "string", twin: "string" });
  expect(start(dir)).toBe("");
  const file = join(dir, "live/db/app.db");
  sql(file, "INSERT INTO dishes VALUES (2, 'Stew', 'nuts', 'today', NULL)");
  sql(file, "UPDATE dishes SET twin = '2' WHERE id = 1");
  await pulled(dir, { ...START, twin: "string" });
  const path = join(dir, `drizzle/${projectMigrations(dir).at(-1)?.tag}.sql`);
  const empties = [
    "CREATE TABLE `__trash` AS SELECT 'dishes' AS `t`, `id` FROM `dishes` WHERE `deleted_at` IS NOT NULL;",
    "UPDATE `dishes` SET `twin` = NULL WHERE `twin` IN (SELECT `id` FROM `__trash` WHERE `t` = 'dishes');",
    "DELETE FROM `dishes` WHERE `id` IN (SELECT `id` FROM `__trash` WHERE `t` = 'dishes');",
    "DROP TABLE `__trash`;",
    "ALTER TABLE `dishes` DROP COLUMN `deleted_at`;",
  ];
  writeFileSync(path, empties.join("--> statement-breakpoint\n"));
  const said = start(dir);
  expect(said).toContain(
    "This version deletes dishes.deleted_at (1 record), dishes.twin (1 record), and",
  );
  // The command line names the same beforehand.
  const lost = publishDrops(dir, projectMigrations(dir).length - 1);
  expect(namesIn(said)).toBe(
    lost.map(({ table, column }) => (column ? `${table}.${column}` : table)).join(),
  );
  expect(live(dir)).toHaveLength(2);
  expect(start(dir, "live", word(said))).toBe("");
  expect(live(dir)).toHaveLength(1);
});

test("a published app starts by itself where a rename only gives the marks of its trash another name", async () => {
  const dir = await project();
  cpSync(join(dir, "data"), join(dir, "live"), { recursive: true });
  const trash = { ...START, deleted_with: "string", updated_at: "string" };
  await pulled(dir, trash);
  expect(start(dir)).toBe("");
  recordDeployment(dir);
  sql(join(dir, "live/db/app.db"), "UPDATE dishes SET deleted_with = 'Menu:7', updated_at = '1'");
  await pulled(dir, { ...trash, place: "string" });
  const path = join(dir, `drizzle/${projectMigrations(dir).at(-1)?.tag}.sql`);
  const table = { columns: { deleted_with: {} }, indexes: { dishes_deleted_with: {} } };
  const marks = carryMarksSql(JSON.stringify({ tables: { dishes: table } }), "Menu", "Card");
  const written = (text: string) =>
    writeFileSync(
      path,
      `ALTER TABLE \`dishes\` ADD \`place\` text;--> statement-breakpoint\n${text}`,
    );
  // With nothing said of it, the app would ask about a value that is not as it was.
  written(marks.join().replace(/^-- Changes .*\n/, ""));
  expect(start(dir)).toContain("dishes.deleted_with (1 record)");
  written(marks.join());
  expect(says(dir)).toEqual([]);
  expect(start(dir)).toBe("");
  expect(live(dir)).toMatchObject([{ deleted_with: "Card:7" }]);
});

test("a migration that cannot be taken back whole is not run, and one that fails leaves everything", async () => {
  const dir = await filled(false);
  await pulled(dir, { ...EXTRA, place: "string" });
  const path = join(dir, `drizzle/${projectMigrations(dir).at(-1)?.tag}.sql`);
  const adds = "ALTER TABLE `dishes` ADD `place` text;";
  const copy = join(dir, "live/db/before-migration.db");
  const [kept, had] = [readFileSync(copy), live(dir)];
  const child =
    "CREATE TABLE plates (id INTEGER PRIMARY KEY, dish_id INTEGER REFERENCES dishes(id));--> statement-breakpoint\nINSERT INTO plates VALUES (1, 99);";
  for (const [text, why] of [
    ["DELETE FROM dishes; COMMIT;", "begins or ends a transaction"],
    ["DELETE FROM dishes;--> statement-breakpoint\n/* done */ commit", "begins or ends"],
    ["DELETE FROM dishes; SELECT 1 AS [a--b]; COMMIT;", "begins or ends"],
    ["DELETE FROM dishes; -- note\r'\nCOMMIT; SELECT 'ok';", "begins or ends"],
    [
      "CREATE TEMP TABLE dishes AS SELECT * FROM main.dishes; DELETE FROM main.dishes;",
      "deletes dishes (2 records), and",
    ],
    [
      "CREATE TRIGGER quiet BEFORE INSERT ON __drizzle_migrations BEGIN SELECT RAISE(IGNORE); END;",
      "was not applied",
    ],
    [child, "left 1 broken references"],
  ] as const) {
    writeFileSync(path, `${adds}--> statement-breakpoint\n${text}`);
    // As a start leaves it that was cut off after its own copy and before its commit.
    writeFileSync(`${copy}.2`, kept);
    writeFileSync(copy, "cut off");
    expect(start(dir)).toContain(why);
    expect(live(dir)).toEqual(had);
    expect(readFileSync(copy)).toEqual(kept);
    expect(existsSync(`${copy}.2`)).toBe(false);
  }
  // A yes that cannot be written down is not used, and the copy stays the one from before.
  writeFileSync(path, "DELETE FROM dishes WHERE id = 2;--> statement-breakpoint\n".concat(adds));
  const agreed = word(start(dir));
  mkdirSync(join(dir, "live/db/agreed-deletes"));
  expect(start(dir, "live", agreed)).not.toBe("");
  expect(live(dir)).toEqual(had);
  expect(readFileSync(copy)).toEqual(kept);
  rmSync(join(dir, "live/db/agreed-deletes"), { recursive: true });
  // The words in a text, or a trigger's own end, are no such statement.
  writeFileSync(
    path,
    `${adds}--> statement-breakpoint\nCREATE TRIGGER t AFTER INSERT ON dishes BEGIN SELECT 1; END;--> statement-breakpoint\nUPDATE dishes SET place = 'x; COMMIT' WHERE id = 1;--> statement-breakpoint\nALTER TABLE main.dishes RENAME budget TO cost;`,
  );
  const meta = join(dir, `drizzle/meta/000${projectMigrations(dir).length - 1}_snapshot.json`);
  writeFileSync(meta, readFileSync(meta, "utf8").replaceAll('"budget"', '"cost"'));
  expect(start(dir)).toBe("");
  expect(live(dir)[1]).toMatchObject({ id: 2, cost: "2400" });
});

test("a table that a migration of the owner's own made, in no snapshot, is asked about too", async () => {
  const dir = await filled(false);
  const note = (sql: string) =>
    writeFileSync(join(dir, `drizzle/${projectMigrations(dir).at(-1)?.tag}.sql`), sql);
  await pulled(dir, { ...EXTRA, place: "string" });
  note(
    "ALTER TABLE dishes ADD place text;--> statement-breakpoint\nCREATE TABLE __notes (id INTEGER PRIMARY KEY, body TEXT, \"his\"\"own\" TEXT);--> statement-breakpoint\nINSERT INTO __notes VALUES (1, 'a', NULL), (2, 'b', NULL);",
  );
  expect(start(dir)).toBe("");
  // Another change, then one that empties it, and one that drops it.
  await pulled(dir, { ...EXTRA, place: "string", side: "string" });
  const adds = "ALTER TABLE dishes ADD side text;";
  note(`${adds}--> statement-breakpoint\nDELETE FROM __notes WHERE id = 1;`);
  expect(start(dir)).toContain("This version deletes __notes (1 record), and");
  note(`${adds}--> statement-breakpoint\nDROP TABLE __notes;`);
  const said = start(dir);
  expect(said).toContain("This version deletes __notes (2 records), and");
  // Renamed, it keeps everything; and what no migration touches is no loss.
  note(`${adds}--> statement-breakpoint\nALTER TABLE __notes RENAME TO remarks;`);
  expect(start(dir)).toBe("");
});

test("a table rebuilt by the owner's own SQL asks nothing when everything is copied, and names what is not", async () => {
  const dir = await filled(false);
  const file = join(dir, "live/db/app.db");
  sql(file, "CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT, mark TEXT)");
  sql(file, "INSERT INTO notes VALUES (1, 'a', 'x')");
  const before = readFileSync(file);
  await pulled(dir, { ...EXTRA, place: "string" });
  const path = join(dir, `drizzle/${projectMigrations(dir).at(-1)?.tag}.sql`);
  const rebuilt = (columns: string, from = "notes") =>
    writeFileSync(
      path,
      [
        "ALTER TABLE dishes ADD place text;",
        `CREATE TABLE replacement AS SELECT ${columns} FROM notes WHERE 0;`,
        `INSERT INTO replacement SELECT ${columns} FROM ${from};`,
        "DROP TABLE notes;",
        "ALTER TABLE replacement RENAME TO notes;",
      ].join("--> statement-breakpoint\n"),
    );
  rebuilt("id, body");
  expect(start(dir)).toContain("This version deletes notes.mark (1 record), and");
  // Filled from elsewhere it is another table on the name.
  rebuilt("id, body, mark", "(SELECT 1 AS id, 'b' AS body, 'y' AS mark)");
  expect(start(dir)).toContain("This version deletes notes (1 record)");
  rebuilt("id, body, mark");
  expect(start(dir)).toBe("");
  expect(sql(file, "SELECT * FROM notes")).toEqual([{ id: 1, body: "a", mark: "x" }]);
  // Made and filled in one statement; and a time in a column of the owner's own is not our trash.
  const again = () => {
    for (const end of ["-wal", "-shm"]) rmSync(file + end, { force: true });
    writeFileSync(file, before);
  };
  again();
  writeFileSync(
    path,
    "ALTER TABLE dishes ADD place text;--> statement-breakpoint\nCREATE TABLE replacement AS SELECT * FROM notes;--> statement-breakpoint\nDROP TABLE notes;--> statement-breakpoint\nALTER TABLE replacement RENAME TO notes;",
  );
  expect(start(dir)).toBe("");
  expect(sql(file, "SELECT * FROM notes")).toEqual([{ id: 1, body: "a", mark: "x" }]);
  again();
  writeFileSync(
    path,
    "ALTER TABLE dishes ADD place text;--> statement-breakpoint\nCREATE TABLE main.replacement AS SELECT * FROM main.notes;--> statement-breakpoint\nDROP TABLE main.notes;--> statement-breakpoint\nALTER TABLE main.replacement RENAME TO notes;",
  );
  expect(start(dir)).toBe("");
  again();
  sql(file, "ALTER TABLE notes ADD deleted_at INTEGER");
  sql(file, "UPDATE notes SET deleted_at = 5");
  writeFileSync(
    path,
    "ALTER TABLE dishes ADD place text;--> statement-breakpoint\nDELETE FROM notes;--> statement-breakpoint\nALTER TABLE notes DROP COLUMN deleted_at;",
  );
  expect(start(dir)).toMatch(
    /deletes (?=.*notes \(1 record\))(?=.*notes\.deleted_at \(1 record\))/,
  );
  // The app's own table, renamed in one migration and gone in the next, names what was added to it;
  // and nothing goes while the file has a second name, under which the same yes would count again.
  again();
  sql(file, "ALTER TABLE dishes ADD own text");
  sql(file, "UPDATE dishes SET own = 'mine'");
  writeFileSync(path, "ALTER TABLE dishes RENAME TO archive;");
  await pulled(dir, { ...EXTRA, place: "string", side: "string" });
  writeFileSync(
    join(dir, `drizzle/${projectMigrations(dir).at(-1)?.tag}.sql`),
    "DROP TABLE archive;",
  );
  expect(start(dir)).toMatch(/deletes dishes \(\d records?\), .*dishes\.own \(\d records?\)/);
  linkSync(file, join(dir, "live/second.db"));
  expect(start(dir)).toContain("has a second name");
});

test("a database with tables and no migration of ours is asked about, and a start that fails leaves no copy", async () => {
  const dir = await project();
  mkdirSync(join(dir, "live/db"), { recursive: true });
  const file = join(dir, "live/db/app.db");
  sql(file, "CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)");
  sql(file, "INSERT INTO notes VALUES (1, 'a')");
  const path = join(dir, `drizzle/${projectMigrations(dir)[0]?.tag}.sql`);
  const first = readFileSync(path, "utf8");
  writeFileSync(path, `${first}\n--> statement-breakpoint\nDROP TABLE notes;`);
  // As a start leaves it that was cut off when there was no earlier copy.
  writeFileSync(join(dir, "live/db/before-migration.db"), "cut off");
  writeFileSync(join(dir, "live/db/before-migration.db.0"), "");
  expect(start(dir)).toContain("This version deletes notes (1 record), and");
  expect(sql(file, "SELECT * FROM notes")).toHaveLength(1);
  expect(readdirSync(join(dir, "live/db")).filter((n) => n.startsWith("before"))).toEqual([]);
  writeFileSync(path, first);
  expect(start(dir)).toBe("");
  expect(sql(file, "SELECT * FROM notes")).toHaveLength(1);
  expect(existsSync(join(dir, "live/db/before-migration.db"))).toBe(true);
});

test("a binary id tells records apart, an empty mark is no trash, and a quoted name with a space is followed", async () => {
  const dir = await filled(false);
  const file = join(dir, "live/db/app.db");
  sql(file, "CREATE TABLE \"old 'notes'\" (id BLOB PRIMARY KEY, body TEXT, deleted_at TEXT)");
  sql(file, "INSERT INTO \"old 'notes'\" VALUES (x'01', 'a', ''), (x'02', 'b', NULL)");
  await pulled(dir, { ...EXTRA, place: "string" });
  const path = join(dir, `drizzle/${projectMigrations(dir).at(-1)?.tag}.sql`);
  const first = "ALTER TABLE `dishes` ADD `place` text;--> statement-breakpoint\n";
  const t = "\"old 'notes'\"";
  writeFileSync(path, `${first}DELETE FROM ${t} WHERE id = x'01'; UPDATE ${t} SET body = NULL;`);
  expect(start(dir)).toContain(
    "This version deletes old 'notes' (1 record), old 'notes'.body (1 record), and",
  );
  writeFileSync(
    path,
    `${first}DELETE FROM ${t} WHERE id = x'01'; ALTER TABLE ${t} DROP COLUMN deleted_at;`,
  );
  expect(start(dir)).toContain("This version deletes old 'notes' (1 record), and");
  // A copy set aside by a start that was cut off comes back also for a build that may not run here.
  const copy = join(dir, "live/db/before-migration.db");
  const kept = readFileSync(copy);
  renameSync(copy, `${copy}.2`);
  const other = join(dir, `drizzle/${projectMigrations(dir)[0]?.tag}.sql`);
  const text = readFileSync(other, "utf8");
  writeFileSync(other, `${text}\n-- another`);
  expect(start(dir)).toContain("is not what the database applied");
  expect(readFileSync(copy)).toEqual(kept);
  writeFileSync(other, text);
  writeFileSync(path, `${first}ALTER TABLE ${t} RENAME TO "new notes";`);
  expect(start(dir)).toBe("");
});

/** Somebody else's change that clears a value, pulled and not yet run here. */
async function pulledLoss(): Promise<string> {
  const dir = await filled(false);
  await pulled(dir, { ...EXTRA, place: "string" });
  const path = join(dir, `drizzle/${projectMigrations(dir).at(-1)?.tag}.sql`);
  writeFileSync(
    path,
    "ALTER TABLE `dishes` ADD `place` text;--> statement-breakpoint\nUPDATE dishes SET allergens = NULL;",
  );
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "Their own SQL"]);
  return dir;
}
const kept = (dir: string) =>
  sql(join(dir, "data/db/app.db"), "SELECT allergens FROM dishes WHERE id = 1");

test("a development start asks about a pulled migration that deletes, and not twice", async () => {
  const dir = await pulledLoss();
  const index = join(dir, "src/db/index.ts");
  expect(readFileSync(index, "utf8")).not.toContain("import.meta.env?.DEV && ");
  const said = start(dir, "data");
  expect(said).toContain("This version deletes dishes.allergens (1 record), and");
  expect(kept(dir)).toEqual([{ allergens: "fish" }]);
  expect(start(dir, "data", word(said))).toBe("");
  expect(kept(dir)).toEqual([{ allergens: null }]);
  expect(start(dir, "data")).toBe("");
});

test("a change or an undo does not run somebody else's deletion along with its own", async () => {
  const dir = await pulledLoss();
  const before = git(dir, ["rev-parse", "HEAD"]).out;
  const retitle = async (confirmation?: OpFlags["confirmation"]) => {
    const io = captureIo();
    const args = { path: ["models", "Dish", "label"], text: "Meal" };
    const code = await runOperation(dir, io, "setText", args, { yes: true, confirmation });
    return [code, io.stderr] as const;
  };
  const offer = vi.fn();
  const undo = captureIo();
  const undone = await undoLatest(dir, undo, { yes: true });
  // From the command line, from Studio and an agent (which confirm by a digest), and by an undo.
  for (const [code, said] of [
    await retitle(),
    await retitle({ project: "this", digest: "0".repeat(12), mediaChoice: false, offer }),
    [undone, undo.stderr] as const,
  ]) {
    expect(code).toBe(1);
    expect(said).toContain(
      "Running them deletes dishes.allergens (1 record), and they do not come back",
    );
  }
  expect(offer).not.toHaveBeenCalled();
  expect(kept(dir)).toEqual([{ allergens: "fish" }]);
  expect(git(dir, ["rev-parse", "HEAD"]).out).toBe(before);
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");
  // Agreed to once, at a start: then the change goes in and nothing asks again.
  expect(start(dir, "data", word((await retitle())[1].replace(/,\s/, " ")))).toBe("");
  expect(kept(dir)).toEqual([{ allergens: null }]);
  const [code, said] = await retitle();
  expect(code, said).toBe(0);
  expect(start(dir, "data")).toBe("");
});

test("what somebody else added runs before a change, unasked", async () => {
  const dir = await filled(false);
  await pulled(dir, { ...EXTRA, place: "string" });
  const args = { path: ["models", "Dish", "label"], text: "Meal" };
  const io = captureIo();
  expect(await runOperation(dir, io, "setText", args, { yes: true }), io.stderr).toBe(0);
  expect(kept(dir)).toEqual([{ allergens: "fish" }]);
  expect(sql(join(dir, "data/db/app.db"), "SELECT place FROM dishes WHERE id = 1")).toEqual([
    { place: null },
  ]);
});

test("a trigger of the owner's own deletes nothing along with a change", async () => {
  const dir = await filled(false);
  const file = join(dir, "data/db/app.db");
  const clears = "UPDATE dishes SET allergens = NULL";
  sql(file, `CREATE TRIGGER t AFTER INSERT ON __drizzle_migrations BEGIN ${clears}; END`);
  await pulled(dir, { ...EXTRA, place: "string" });
  const io = captureIo();
  expect(await applyPending(dir, io)).toBe(false);
  expect(io.stderr).toContain("this change also deletes dishes.allergens (1 record)");
  expect(kept(dir)).toEqual([{ allergens: "fish" }]);
  // One that touches nothing lets the change's own deletion through, which was agreed to.
  sql(file, "DROP TRIGGER t");
  sql(file, "CREATE TRIGGER t AFTER INSERT ON __drizzle_migrations BEGIN SELECT 1; END");
  expect(await applyPending(dir, captureIo())).toBe(true);
  expect(kept(dir)).toEqual([{ allergens: "fish" }]);
  await pulled(dir, { name: "string!", place: "string" });
  const own = captureIo();
  expect(await applyPending(dir, own), own.stderr).toBe(true);
  expect(JSON.stringify(sql(file, "SELECT * FROM dishes"))).not.toContain("fish");
});

test("what is added by hand while a change waits for its turn stops it as well", async () => {
  const dir = await filled(false);
  const file = join(dir, "data/db/app.db");
  await pulled(dir, { ...EXTRA, place: "string" });
  const io = captureIo();
  const steps = stepsFor(dir, io);
  const late = {
    ...steps,
    applyMigrations: async (migration?: MigrationPlan) => {
      sql(
        file,
        "CREATE TRIGGER t AFTER INSERT ON __drizzle_migrations BEGIN UPDATE dishes SET allergens = NULL; END",
      );
      return steps.applyMigrations(migration);
    },
  };
  expect(await applyPending(dir, io, late)).toBe(false);
  expect(io.stderr).toContain("this change also deletes dishes.allergens (1 record)");
  expect(kept(dir)).toEqual([{ allergens: "fish" }]);
});

test("a change applies its own migration as it was written, and no other", async () => {
  const dir = await filled(false);
  const file = join(dir, "data/db/app.db");
  await pulled(dir, { ...EXTRA, place: "string" });
  const all = projectMigrations(dir);
  const path = join(dir, `drizzle/${all.at(-1)?.tag}.sql`);
  const written = readFileSync(path, "utf8");
  const hashes = [createHash("sha256").update(written).digest("hex")];
  const change = async () => {
    const io = captureIo();
    const listed = { from: all.length - 1, hashes };
    const plan = { name: "x", renames: [], apply: true, listed };
    return [await applyPending(dir, io, undefined, plan), io.stderr];
  };
  writeFileSync(path, `${written}\n--> statement-breakpoint\nUPDATE dishes SET allergens = NULL;`);
  expect(await change()).toEqual([false, expect.stringContaining("was edited while the change")]);
  // By the app's own start as well, which is asked when something was added by hand.
  sql(file, "CREATE TRIGGER t AFTER INSERT ON __drizzle_migrations BEGIN SELECT 1; END");
  expect(await change()).toEqual([false, expect.stringContaining("was edited while the change")]);
  sql(file, "DROP TRIGGER t");
  const io = captureIo();
  const late = { name: "x", renames: [], apply: true, before: all.length - 1 };
  expect(await runTools(dir, io, late, ["src/db/schema.ts"])).toBe(1);
  expect(io.stderr).toContain("came in while the change");
  expect(kept(dir)).toEqual([{ allergens: "fish" }]);
  writeFileSync(path, written);
  expect(await change()).toEqual([true, ""]);
});

test("a busy migration ledger stops an edit without starting pending migrations", async () => {
  const dir = await pulledLoss();
  const ledger = "SELECT count(*) AS n FROM __drizzle_migrations";
  const before = sql(databasePath(dir), ledger);
  const db = new DatabaseSync(databasePath(dir));
  try {
    db.exec("PRAGMA journal_mode = DELETE; BEGIN EXCLUSIVE");
    expect(pendingStops(dir)).toContain("migration ledger could not be read");
  } finally {
    db.close();
  }
  expect(sql(databasePath(dir), ledger)).toEqual(before);
  expect(kept(dir)).toEqual([{ allergens: "fish" }]);
});

test("an earlier development database cannot apply a change on the strength of a later baseline", async () => {
  const dir = await pulledLoss();
  const file = databasePath(dir);
  const ledger = "SELECT count(*) AS n FROM __drizzle_migrations";
  const before = sql(file, ledger);
  const saved = readFileSync(file);
  const agreed = word(start(dir, "data"));
  expect(agreed).not.toBe("");
  expect(start(dir, "data", agreed)).toBe("");
  expect(pendingStops(dir)).toBeUndefined();
  await pulled(dir, { ...EXTRA, place: "string", notes: "string" });
  const migrations = projectMigrations(dir);
  const from = migrations.length - 1;
  const plan: MigrationPlan = {
    name: "add_notes",
    renames: [],
    apply: true,
    listed: {
      from,
      hashes: migrations
        .slice(from)
        .map(({ sql }) => createHash("sha256").update(sql).digest("hex")),
    },
  };
  writeFileSync(file, saved);
  for (const fallback of [false, true]) {
    const io = captureIo();
    const steps = stepsFor(dir, io);
    const path = fallback ? { ...steps, applyMigrations: async () => undefined } : steps;
    expect(await applyPending(dir, io, path, plan)).toBe(false);
    expect(io.stderr).toContain("has not applied the migrations before this change");
    expect(kept(dir)).toEqual([{ allergens: "fish" }]);
    expect(sql(file, ledger)).toEqual(before);
  }
});

test("a change does not run what waits by the start of an earlier version, unless it only adds", async () => {
  const dir = await filled(false);
  // As an earlier version wrote it: it runs what waits and says nothing.
  const index = join(dir, "src/db/index.ts");
  const now = readFileSync(index, "utf8");
  writeFileSync(index, now.replaceAll("MIGRATION_DELETES", "OTHER"));
  expect(pendingStops(dir)).toBeUndefined();
  await pulled(dir, { ...EXTRA, place: "string" });
  const path = join(dir, `drizzle/${projectMigrations(dir).at(-1)?.tag}.sql`);
  const adds = readFileSync(path, "utf8");
  writeFileSync(path, `${adds}\n--> statement-breakpoint\nUPDATE dishes SET allergens = NULL;`);
  expect(pendingStops(dir)).toContain("its start does not say what they delete");
  expect(kept(dir)).toEqual([{ allergens: "fish" }]);
  writeFileSync(path, adds);
  expect(pendingStops(dir)).toBeUndefined();
  expect(sql(join(dir, "data/db/app.db"), "SELECT place FROM dishes")).toHaveLength(1);
});

test("a column added by hand is not lost to a change that rebuilds its table", async () => {
  const dir = await filled(false);
  const file = join(dir, "data/db/app.db");
  sql(file, "ALTER TABLE dishes ADD COLUMN notes text");
  sql(file, "UPDATE dishes SET notes = 'by hand'");
  await pulled(dir, { ...EXTRA, allergens: "string!" });
  const io = captureIo();
  expect(await applyPending(dir, io)).toBe(false);
  expect(io.stderr).toContain("this change also deletes dishes.notes (1 record)");
  expect(sql(file, "SELECT allergens, notes FROM dishes")).toEqual([
    { allergens: "fish", notes: "by hand" },
  ]);
});

test("a model removed in development stops at what was added to it by hand", async () => {
  const dir = await project();
  const file = join(dir, "data/db/app.db");
  sql(file, "ALTER TABLE dishes ADD notes text");
  sql(file, "UPDATE dishes SET notes = 'by hand' WHERE id = 1");
  await pulled(dir, { ...EXTRA, place: "string" });
  const tag = projectMigrations(dir).at(-1)?.tag;
  writeFileSync(join(dir, `drizzle/${tag}.sql`), "DROP TABLE `dishes`;");
  const shape = join(
    dir,
    `drizzle/meta/${String(projectMigrations(dir).length - 1).padStart(4, "0")}_snapshot.json`,
  );
  writeFileSync(shape, JSON.stringify({ ...JSON.parse(readFileSync(shape, "utf8")), tables: {} }));
  const io = captureIo();
  expect(await applyPending(dir, io)).toBe(false);
  expect(io.stderr).toContain("dishes.notes (1 record)");
  expect(io.stderr).toContain("Something was added there by hand");
  expect(sql(file, "SELECT notes FROM dishes")).toEqual([{ notes: "by hand" }]);
});

test("a yes is used once, also when the one before it was cut short as it was written down", async () => {
  const dir = await filled(true);
  await pulled(dir, START);
  const file = join(dir, "live/db/app.db");
  const before = readFileSync(file);
  const used = join(dir, "live/db/agreed-deletes");
  const said = start(dir);
  writeFileSync(used, "0123456789abcdef");
  expect(start(dir, "live", word(said))).toBe("");
  for (const end of ["-wal", "-shm"]) rmSync(file + end, { force: true });
  writeFileSync(file, before);
  expect(start(dir, "live", word(said))).toContain("they do not come back");
});

test("a new database is left whole by a migration that ends its transaction", async () => {
  const dir = await project();
  const file = join(dir, "data/db/app.db");
  rmSync(file);
  const path = join(dir, `drizzle/${projectMigrations(dir)[0]?.tag}.sql`);
  writeFileSync(
    path,
    `${readFileSync(path, "utf8")}--> statement-breakpoint\nCOMMIT;--> statement-breakpoint\nNOT SQL;`,
  );
  const io = captureIo();
  expect(await applyPending(dir, io)).toBe(false);
  expect(io.stderr).toContain("begins or ends a transaction");
  expect(sql(file, "SELECT name FROM sqlite_master")).toEqual([]);
});

test("what an owner keeps in the list of migrations is asked about as well", async () => {
  const dir = await filled(false);
  const file = join(dir, "live/db/app.db");
  sql(file, "ALTER TABLE __drizzle_migrations ADD notes text");
  sql(file, "UPDATE __drizzle_migrations SET notes = 'mine' WHERE rowid = 1");
  await pulled(dir, { ...EXTRA, place: "string" });
  const path = join(dir, `drizzle/${projectMigrations(dir).at(-1)?.tag}.sql`);
  writeFileSync(
    path,
    "ALTER TABLE `dishes` ADD `place` text;--> statement-breakpoint\nALTER TABLE `__drizzle_migrations` DROP COLUMN `notes`;",
  );
  expect(start(dir)).toContain("deletes __drizzle_migrations.notes (1 record)");
  expect(sql(file, "SELECT notes FROM __drizzle_migrations WHERE rowid = 1")).toEqual([
    { notes: "mine" },
  ]);
});

test("a new database whose migrations fail holds nothing of them, in the app and in a change", async () => {
  const dir = await project();
  const path = join(dir, `drizzle/${projectMigrations(dir)[0]?.tag}.sql`);
  const first = readFileSync(path, "utf8");
  writeFileSync(
    path,
    `${first}--> statement-breakpoint\nCREATE TABLE owners (id integer PRIMARY KEY);--> statement-breakpoint\nCREATE TABLE pets (owner integer REFERENCES owners(id));--> statement-breakpoint\nINSERT INTO pets VALUES (9);`,
  );
  const tables = (file: string) =>
    sql(file, "SELECT name FROM sqlite_master WHERE type = 'table' AND name <> 'sqlite_sequence'");
  expect(start(dir, "fresh")).toContain("left 1 broken references");
  expect(tables(join(dir, "fresh/db/app.db"))).toEqual([]);
  rmSync(join(dir, "data/db/app.db"));
  const io = captureIo();
  expect(await applyPending(dir, io)).toBe(false);
  expect(io.stderr).toContain("left 1 broken references");
  expect(tables(join(dir, "data/db/app.db"))).toEqual([]);
  // Told where the project's own data is, by its whole path, a change works on that and nothing else.
  writeFileSync(path, first);
  vi.stubEnv("DATA_DIR", join(dir, "data"));
  const applied = await applyPending(dir, io);
  vi.unstubAllEnvs();
  expect([applied, existsSync(join(dir, dir))]).toEqual([true, false]);
  expect(tables(join(dir, "data/db/app.db")).length).toBeGreaterThan(1);
});

test("starts by different links to one database wait for one another", async () => {
  const dir = await filled(false);
  await pulled(dir, { ...EXTRA, place: "string" });
  mkdirSync(join(dir, "linked/db"), { recursive: true });
  symlinkSync(join(dir, "live/db/app.db"), join(dir, "linked/db/app.db"));
  rmSync(join(dir, "live/db/migrating.lock"), { force: true });
  expect(start(dir, "linked")).toBe("");
  expect(existsSync(join(dir, "live/db/migrating.lock"))).toBe(true);
  expect(existsSync(join(dir, "linked/db/migrating.lock"))).toBe(false);
  // Nor the copy: a start by the database's own folder finds one that was cut off.
  expect(existsSync(join(dir, "linked/db/before-migration.db"))).toBe(false);
  expect(existsSync(join(dir, "live/db/before-migration.db"))).toBe(true);
});

test("a development database with tables and an empty list of migrations is looked at too", async () => {
  const dir = await project();
  const file = join(dir, "data/db/app.db");
  rmSync(file);
  sql(
    file,
    "CREATE TABLE __drizzle_migrations (id SERIAL PRIMARY KEY, hash text, created_at numeric)",
  );
  sql(file, "CREATE TABLE notes (body TEXT)");
  sql(file, "INSERT INTO notes VALUES ('by hand')");
  const path = join(dir, `drizzle/${projectMigrations(dir)[0]?.tag}.sql`);
  writeFileSync(path, `${readFileSync(path, "utf8")}--> statement-breakpoint\nDROP TABLE notes;`);
  const io = captureIo();
  expect(await applyPending(dir, io)).toBe(false);
  expect(io.stderr).toContain("this change also deletes notes (1 record)");
  expect(sql(file, "SELECT body FROM notes")).toEqual([{ body: "by hand" }]);
});

test("a change stops when the app is told of another data folder, before it writes", async () => {
  const dir = await pulledLoss();
  const args = { path: ["models", "Dish", "label"], text: "Meal" };
  vi.stubEnv("DATA_DIR", "alternate");
  const io = captureIo();
  const code = await runOperation(dir, io, "setText", args, { yes: true });
  const straight = captureIo();
  const applied = await applyPending(dir, straight);
  const bare = captureIo();
  const generated = await generateStandalone(dir, bare, {} as GenerateFlags);
  vi.unstubAllEnvs();
  expect([code, applied, generated]).toEqual([1, false, 1]);
  for (const said of [io.stderr, straight.stderr, bare.stderr])
    expect(said).toContain("data is in alternate");
  expect(existsSync(join(dir, "alternate"))).toBe(false);
  // Nor with it empty, which the app reads as the project's own folder.
  vi.stubEnv("DATA_DIR", "");
  const empty = captureIo();
  const ran = await applyPending(dir, empty);
  vi.unstubAllEnvs();
  expect(ran).toBe(false);
  expect(empty.stderr).toContain("data is in the project's own folder");
  expect(kept(dir)).toEqual([{ allergens: "fish" }]);
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");
});

/** The start of an app made earlier: it runs a change and its undo, and asks nothing. */
function earlierStart(dir: string): void {
  const path = join(dir, "src/db/index.ts");
  let text = readFileSync(path, "utf8");
  for (const [now, then] of [
    [/const back = \/\^-- Takes back [^\n]*;\n/, "const back: string[] = [];\n"],
    [/= \(process\.env\.MIGRATION_DELETES \?\? ""\)/, '= ""'],
    ["const agreed = check.agreed();", "const agreed = undefined;"],
  ] as const) {
    expect(text.split(now)).toHaveLength(2);
    text = text.replace(now, then);
  }
  writeFileSync(path, text);
}

test("what a publish deletes goes by the start of the version published", async () => {
  const dir = await project();
  cpSync(join(dir, "data"), join(dir, "live"), { recursive: true });
  recordDeployment(dir);
  await change(dir, { name: "string!" }, removed);
  const undo = captureIo();
  expect(await undoLatest(dir, undo, { yes: true }), undo.stderr).toBe(0);
  const all = projectMigrations(dir).length;
  expect(all).toBe(3);

  // A start that leaves out a change and its undo: nothing goes, and nothing is said.
  expect(startOf(dir)).toEqual({ pairs: true, asks: true });
  expect([1, 2, 3].map((n) => publishDrops(dir, n))).toEqual([[], [], []]);
  expect(says(dir)).toEqual([]);

  earlierStart(dir);
  expect(startOf(dir)).toEqual({ pairs: false, asks: false });
  // An app that has run the change, or both, loses nothing more.
  expect([1, 2, 3].map((n) => publishDrops(dir, n))).toEqual([
    [{ table: "dishes", column: "allergens" }],
    [],
    [],
  ]);
  expect(says(dir)).toEqual(["the allergens values on dishes"]);
  const review = JSON.stringify(releaseReview(dir));
  expect(review).toContain("Publishing deletes the allergens values on dishes");
  expect(review).toContain("does not ask first");
  const none = captureIo();
  expect(releaseDeletes(dir, none, git(dir, ["rev-parse", "HEAD"]).out, false)).toBe(0);
  expect(none.stdout).toContain("Nothing found");
  expect(none.stdout).toContain("does not ask");

  // A deploy stops for a yes to exactly these migrations.
  const ship = async (agreed: string) => {
    vi.stubEnv("MIGRATION_DELETES", agreed);
    const io = captureIo();
    const code = await deploy(dir, io, { target: "docker", port: 3000 });
    vi.unstubAllEnvs();
    return { code, ...io };
  };
  const stopped = await ship("");
  expect(stopped.code).toBe(1);
  expect(stopped.stderr).toContain(
    "This deletes the allergens values on dishes in the published app",
  );
  expect(stopped.stderr).toContain("Run smithable upgrade before publishing");
  expect(stopped.stderr).toContain("Not deployed: nothing in the app was changed.");
  expect(stopped.stdout).not.toContain("Release checks");
  const agreed = /MIGRATION_DELETES=([0-9a-f]{32}) /.exec(stopped.stderr)?.[1] ?? "";
  expect(publishWord(dir)).toBe(agreed);
  const path = join(dir, "drizzle", `${projectMigrations(dir).at(-1)?.tag}.sql`);
  const last = readFileSync(path, "utf8");
  writeFileSync(path, `${last}\n-- another`);
  expect(publishWord(dir)).not.toBe(agreed);
  writeFileSync(path, last);
  // As the app does it.
  const file = join(dir, "live/db/app.db");
  expect(sql(file, "SELECT allergens FROM dishes")).toEqual([{ allergens: "fish" }]);
  expect(start(dir)).toBe("");
  expect(sql(file, "SELECT allergens FROM dishes")).toEqual([{ allergens: null }]);
});

/** As a change of an earlier Smithable that brings today's start, and drops a field. */
async function updated(dir: string): Promise<string> {
  const today = readFileSync(join(dir, "src/db/index.ts"), "utf8");
  earlierStart(dir);
  // As the record of an app Smithable wrote.
  const record = () => {
    const files = START_FILES.map((path) => ({ path, sha256: hashFile(join(dir, path)) }));
    write(dir, { ".smithable/files.json": `${JSON.stringify({ files }, null, 2)}\n` });
  };
  record();
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-qm", "An app of an earlier Smithable"]);
  writeFileSync(join(dir, "src/db/index.ts"), today);
  record();
  return change(dir, { name: "string!" }, removed);
}
const START_FILES = [
  "src/db/index.ts",
  "src/db/changed-values.ts",
  "src/kit/people-match.ts",
  "src/kit/visitor.ts",
];
const fields = (dir: string, data = "live") =>
  sql(join(dir, data, "db/app.db"), "SELECT allergens FROM dishes");

test("an undone update keeps the newer start, and an app that ran neither keeps its values", async () => {
  const dir = await project();
  // Beside it one that has run the change and not its undo.
  const ran = "live/ran";
  for (const data of ["live", ran]) cpSync(join(dir, "data"), join(dir, data), { recursive: true });
  await updated(dir);
  const now = readFileSync(join(dir, "src/db/index.ts"), "utf8");
  expect(publish(dir, ran)).toBe("");
  const io = captureIo();
  expect(await undoLatest(dir, io, { yes: true }), io.stderr).toBe(0);
  expect(io.stdout).toContain("The app keeps the newer start of its database");
  expect(git(dir, ["log", "-1", "--format=%b"]).out).toContain("keeps the newer start");
  expect(readFileSync(join(dir, "src/db/index.ts"), "utf8")).toBe(now);
  expect(startOf(dir).pairs).toBe(true);
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toContain("allergens");
  // No file is taken for an edit, and nothing is left of the try.
  const { files } = readRecord(dir);
  for (const path of START_FILES) expect(files[path]).toBe(hashFile(join(dir, path)));
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");
  expect(readdirSync(join(dir, "data/.smithable/trials"))).toEqual([]);
  expect(fields(dir, "data")).toEqual([{ allergens: "fish" }]);
  expect(publishDrops(dir, 1)).toEqual([]);

  expect(start(dir)).toBe("");
  expect(fields(dir)).toEqual([{ allergens: "fish" }]);
  expect(start(dir, ran)).toBe("");
  expect(fields(dir, ran)).toEqual([{ allergens: null }]);
  // And with both run.
  expect(start(dir, ran)).toBe("");
});

test("the update made and undone again, and with no copy from before it, keeps the newer start", async () => {
  const dir = await project();
  cpSync(join(dir, "data"), join(dir, "live"), { recursive: true });
  await updated(dir);
  const undo = async () => {
    const io = captureIo();
    expect(await undoLatest(dir, io, { yes: true }), io.stderr).toBe(0);
    expect(startOf(dir).pairs).toBe(true);
    return io.stdout;
  };
  expect(await undo()).toContain("keeps the newer start");
  await change(dir, { name: "string!" }, removed);
  // It is there already.
  expect(await undo()).not.toContain("keeps the newer start");
  expect(start(dir)).toBe("");
  expect(fields(dir)).toEqual([{ allergens: "fish" }]);

  const other = await project();
  cpSync(join(other, "data"), join(other, "live"), { recursive: true });
  await updated(other);
  // An upgrade is no operation; it goes back as it is also when its copy is gone.
  git(other, ["commit", "-q", "--amend", "-m", "smithable: Upgrade\n\nSmithable-Upgrade: {}\n"]);
  rmSync(join(other, "data/.smithable/snapshots"), { recursive: true });
  const io = captureIo();
  expect(await undoLatest(other, io, { yes: true }), io.stderr).toBe(0);
  expect(io.stdout).toContain("keeps the newer start");
  expect(start(other)).toBe("");
  expect(fields(other)).toEqual([{ allergens: "fish" }]);
});

test("where the older version does not work with the newer start, Undo puts all back and asks", async () => {
  const dir = await project();
  cpSync(join(dir, "data"), join(dir, "live"), { recursive: true });
  write(dir, {
    "package.json":
      '{"name":"app","type":"module","imports":{"#/*":"./src/*.ts"},"scripts":{"typecheck":"node check.mjs"}}',
    // The older version's own code fits its own start only.
    "check.mjs":
      'import { readFileSync } from "node:fs";\nif (readFileSync("smithable.yml", "utf8").includes("allergens")) process.exit(1);\n',
  });
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-qm", "A check"]);
  const sha = await updated(dir);
  const was = sql(databasePath(dir), "SELECT * FROM dishes");
  const listed = "SELECT hash FROM __drizzle_migrations ORDER BY rowid";
  const ledger = sql(databasePath(dir), listed);

  // A yes given before the question is known is no yes to it.
  const asked = captureIo();
  expect(await undoLatest(dir, asked, { yes: true })).toBe(1);
  expect(asked.stderr).toContain("does not ask before it deletes");
  expect(asked.stderr).toContain("loses the allergens values on dishes");
  expect(asked.stderr).toContain("Do not publish that version");
  expect(asked.stderr).toContain("Run again with --yes");
  expect(git(dir, ["rev-parse", "HEAD"]).out).toBe(sha);
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");
  expect(sql(databasePath(dir), "SELECT * FROM dishes")).toEqual(was);
  expect(sql(databasePath(dir), listed)).toEqual(ledger);
  expect(existsSync(join(dir, "data/.smithable/trials"))).toBe(false);

  const yes = captureIo();
  expect(await undoLatest(dir, yes, { yes: true }), yes.stderr).toBe(0);
  expect(yes.stdout).not.toContain("keeps the newer start");
  expect(startOf(dir).pairs).toBe(false);
  expect(fields(dir, "data")).toEqual([{ allergens: "fish" }]);
  expect(publishDrops(dir, 1)).toEqual([{ table: "dishes", column: "allergens" }]);
});

test("a start edited by hand is not kept unseen, and Studio shows the question", async () => {
  const dir = await project();
  cpSync(join(dir, "data"), join(dir, "live"), { recursive: true });
  await updated(dir);
  const path = join(dir, "src/kit/people-match.ts");
  writeFileSync(path, `${readFileSync(path, "utf8")}// mine\n`);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-qm", "An edit"]);
  const outcome: Outcome = {};
  let preview: UndoPreview | undefined;
  const flags = { studio: {}, outcome, onPreview: (p: UndoPreview) => (preview = p) };
  expect(await undoLatest(dir, captureIo(), flags)).toBe(1);
  expect(outcome.needsConfirm).toBe(true);
  expect(preview?.warning).toContain("loses the allergens values on dishes");
  expect(readFileSync(path, "utf8")).toContain("// mine");
  const io = captureIo();
  const confirmation = preview?.confirmation ?? "";
  expect(await undoLatest(dir, io, { studio: {}, confirmation }), io.stderr).toBe(0);
  expect(startOf(dir).pairs).toBe(false);
});

test("what a killed try left is cleared, and a copy that stands elsewhere is not used", async () => {
  const dir = await project();
  const sha = await updated(dir);
  write(dir, { "data/.smithable/trials/trial-Left01/data/db/app.db": "records" });
  // Somebody's own folder beside it, and one that the app's database is in by a link.
  write(dir, { "data/.smithable/trials/mine/app.db": "records" });
  const linked = join(dir, "data/.smithable/trials/trial-Linked");
  mkdirSync(linked);
  renameSync(databasePath(dir), join(linked, "app.db"));
  symlinkSync(join(linked, "app.db"), databasePath(dir));
  // The copy from before the change says that it has run more than that.
  const id = git(dir, ["log", "-1", "--format=%b", sha]).out.match(/Snapshot: (\S+)/)?.[1];
  const older = join(dir, "data/.smithable/snapshots", `${id}.db`);
  const folder = copyForTrial(dir, START_CODE, { first: 1, older: id ?? "" });
  expect(existsSync(join(dir, "data/.smithable/trials/trial-Left01"))).toBe(false);
  expect(existsSync(join(dir, "data/.smithable/trials/mine/app.db"))).toBe(true);
  expect(existsSync(databasePath(dir))).toBe(true);
  expect(sql(databasePath(folder), "SELECT name FROM dishes")).toEqual([{ name: "Soup" }]);
  expect(statSync(folder).mode & 0o077).toBe(0);
  sql(older, "INSERT INTO __drizzle_migrations (hash, created_at) VALUES ('x', 1)");
  const empty = copyForTrial(dir, START_CODE, { first: 1, older: id ?? "" });
  expect(sql(databasePath(empty), "SELECT name FROM dishes")).toEqual([]);
  expect(sql(databasePath(empty), "SELECT hash FROM __drizzle_migrations")).toHaveLength(1);
  dropTrial(empty);
});

const holds = (dir: string, name: string) => {
  const file = join(dir, "live/db", name);
  if (!existsSync(file)) return undefined;
  return sql<{ name: string }>(file, "SELECT name FROM pragma_table_info('dishes')")
    .map((c) => c.name)
    .join();
};
const NEWEST = "before-migration.db";
const OLDER = "before-migration-older.db";
const DAYS = 24 * 60 * 60;
const madeAgo = (path: string, days: number) => {
  const at = Date.now() / 1000 - days * DAYS;
  utimesSync(path, at, at);
};
/** An app that was published, and then twice with a migration. */
async function twice() {
  const dir = await project();
  cpSync(join(dir, "data"), join(dir, "live"), { recursive: true });
  await pulled(dir, { ...START, one: "string" });
  expect(start(dir)).toBe("");
  expect([holds(dir, NEWEST), holds(dir, OLDER)]).toEqual(["id,name,allergens", undefined]);
  await pulled(dir, { ...START, one: "string", two: "string" });
  expect(start(dir)).toBe("");
  return dir;
}
const copies = (dir: string) =>
  readdirSync(join(dir, "live/db"))
    .filter((name) => name.startsWith("before"))
    .sort();

test("two migrations leave two copies of the database, and a third leaves two", async () => {
  const dir = await twice();
  expect([holds(dir, NEWEST), holds(dir, OLDER)]).toEqual([
    "id,name,allergens,one",
    "id,name,allergens",
  ]);
  const { mode } = statSync(join(dir, "live/db/app.db"));
  chmodSync(join(dir, "live/db/app.db"), 0o600);
  await pulled(dir, { ...START, one: "string", two: "string", three: "string" });
  expect(start(dir)).toBe("");
  expect(copies(dir)).toEqual([OLDER, NEWEST]);
  expect([holds(dir, NEWEST), holds(dir, OLDER)]).toEqual([
    "id,name,allergens,one,two",
    "id,name,allergens,one",
  ]);
  if (process.platform !== "win32")
    expect(
      [NEWEST, OLDER].map((name) => statSync(join(dir, "live/db", name)).mode & 0o777),
    ).toEqual([0o600, mode & 0o777]);
});

test("a start that runs nothing leaves both copies, and one stopped after its migration still keeps the older", async () => {
  const dir = await twice();
  const newest = readFileSync(join(dir, "live/db", NEWEST));
  const older = readFileSync(join(dir, "live/db", OLDER));
  expect(start(dir, "data")).toBe("");
  // A change and its undo, left out together.
  await change(
    dir,
    { ...START, one: "string" },
    {
      op: "removeField",
      args: { model: "Dish", field: "two" },
    },
  );
  const io = captureIo();
  expect(await undoLatest(dir, io, { yes: true }), io.stderr).toBe(0);
  expect(start(dir)).toBe("");
  expect(readFileSync(join(dir, "live/db", NEWEST))).toEqual(newest);
  expect(readFileSync(join(dir, "live/db", OLDER))).toEqual(older);
  // Stopped between its migration and the last name.
  renameSync(join(dir, "live/db", OLDER), join(dir, "live/db", `${NEWEST}.1`));
  expect(start(dir)).toBe("");
  expect(copies(dir)).toEqual([OLDER, NEWEST]);
  expect(readFileSync(join(dir, "live/db", OLDER))).toEqual(older);
});

test("the older copy goes after 30 days, at a start and while the app runs, and the newest stays", async () => {
  const dir = await twice();
  const older = join(dir, "live/db", OLDER);
  const kept = readFileSync(older);
  madeAgo(older, 29);
  madeAgo(join(dir, "live/db", NEWEST), 90);
  expect(start(dir)).toBe("");
  expect(copies(dir)).toEqual([OLDER, NEWEST]);
  madeAgo(older, 31);
  expect(start(dir)).toBe("");
  expect(copies(dir)).toEqual([NEWEST]);

  writeFileSync(older, kept);
  madeAgo(older, 29);
  // A day passes in a moment, and the copy gets older while the app runs.
  const runs = `const real = globalThis.setInterval, asked = [];
globalThis.setInterval = (work, ms) => { asked.push(ms); return real(work, ms === ${DAYS * 1000} ? 20 : ms); };
await import("./src/db/index.ts");
const { utimesSync, existsSync } = await import("node:fs");
const there = existsSync(${JSON.stringify(older)}), at = Date.now() / 1000 - ${31 * DAYS};
utimesSync(${JSON.stringify(older)}, at, at);
await new Promise((done) => setTimeout(done, 400));
console.log(JSON.stringify([there, existsSync(${JSON.stringify(older)}), asked.includes(${DAYS * 1000})]));`;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", runs], {
    cwd: dir,
    env: { ...process.env, DATA_DIR: "live" },
    encoding: "utf8",
  });
  expect(run.stdout.trim(), run.stderr).toBe("[true,false,true]");
  expect(copies(dir)).toEqual([NEWEST]);
});

test("a copy that cannot be removed is said, and the app starts", async () => {
  const dir = await twice();
  const older = join(dir, "live/db", OLDER);
  rmSync(older);
  // rm refuses a folder.
  mkdirSync(older);
  madeAgo(older, 31);
  const run = spawnSync(process.execPath, ["src/db/index.ts"], {
    cwd: dir,
    env: { ...process.env, DATA_DIR: "live" },
    encoding: "utf8",
  });
  expect(run.status, run.stderr).toBe(0);
  expect(run.stderr).toContain("could not remove");
  expect(run.stderr).toContain(OLDER);
});

test("a migration that attaches another database is refused, and one the owner renamed a column in is followed", async () => {
  const dir = await filled(false);
  const file = join(dir, "live/db/app.db");
  const other = join(dir, "live/other.db");
  sql(other, "CREATE TABLE saved (x TEXT)");
  sql(other, "INSERT INTO saved VALUES ('a')");
  await pulled(dir, { ...EXTRA, place: "string" });
  const path = join(dir, `drizzle/${projectMigrations(dir).at(-1)?.tag}.sql`);
  const first = "ALTER TABLE `dishes` ADD `place` text;--> statement-breakpoint\n";
  writeFileSync(path, `${first}/* a */ ATTACH '${other}' AS o; DELETE FROM o.saved;`);
  expect(start(dir)).toContain("attaches another database");
  expect(sql(other, "SELECT x FROM saved")).toEqual([{ x: "a" }]);
  // Nor on a new database.
  const elsewhere = start(dir, "fresh");
  expect(elsewhere).toContain("attaches another database");
  expect(sql(other, "SELECT x FROM saved")).toEqual([{ x: "a" }]);
  writeFileSync(path, `${first}ALTER TABLE dishes RENAME COLUMN allergens TO contents;`);
  expect(publishDrops(dir, projectMigrations(dir).length - 1)).toEqual([]);
  expect(start(dir)).toBe("");
  expect(sql(file, "SELECT contents FROM dishes WHERE id = 1")).toEqual([{ contents: "fish" }]);
});

test("a yes for a database with fewer migrations holds on one with more, never the other way", async () => {
  const dir = await filled(true);
  expect(await undoLatest(dir, captureIo(), { yes: true })).toBe(0);
  const agree = word(start(dir));
  const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
  const from = (n: number) =>
    `${sha256([n, ...projectMigrations(dir).map((m) => `${m.tag} ${sha256(m.sql)}`)].join("\n")).slice(0, 32)}${agree.slice(32)}`;
  expect(from(2)).toBe(agree);
  expect(start(dir, "live", from(3))).toContain("This version deletes");
  // As a start asked before an older version was put back on the same database.
  expect(start(dir, "live", from(1))).toBe("");
});

test("an owner's own table named as a rebuild's new one is followed", async () => {
  const dir = await filled(false);
  const file = join(dir, "live/db/app.db");
  sql(file, "CREATE TABLE __new_notes (id INTEGER PRIMARY KEY, body TEXT)");
  sql(file, "INSERT INTO __new_notes VALUES (1, 'a')");
  await pulled(dir, { ...EXTRA, place: "string" });
  const path = join(dir, `drizzle/${projectMigrations(dir).at(-1)?.tag}.sql`);
  const first = "ALTER TABLE `dishes` ADD `place` text;--> statement-breakpoint\n";
  writeFileSync(path, `${first}ALTER TABLE __new_notes RENAME TO archive; DELETE FROM archive;`);
  expect(start(dir)).toContain("This version deletes __new_notes (1 record)");
  writeFileSync(path, `${first}ALTER TABLE __new_notes RENAME TO archive;`);
  expect(start(dir)).toBe("");
  expect(sql(file, "SELECT body FROM archive")).toEqual([{ body: "a" }]);
});

test("a temporary table, a changed id and capital letters hide nothing, and a rename in capitals asks nothing", async () => {
  const dir = await filled(false);
  const file = join(dir, "live/db/app.db");
  sql(file, "CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)");
  sql(file, "INSERT INTO notes VALUES (1, 'a'), (2, 'b')");
  await pulled(dir, { ...EXTRA, place: "string" });
  const path = join(dir, `drizzle/${projectMigrations(dir).at(-1)?.tag}.sql`);
  const first = "ALTER TABLE `dishes` ADD `place` text;--> statement-breakpoint\n";
  writeFileSync(
    path,
    `${first}CREATE TEMP TABLE notes (id INTEGER PRIMARY KEY, body TEXT); ALTER TABLE notes RENAME TO archive; CREATE TABLE main.archive (id INTEGER PRIMARY KEY, body TEXT); INSERT INTO main.archive SELECT * FROM main.notes; UPDATE main.notes SET body = NULL;`,
  );
  expect(start(dir)).toContain("This version deletes notes.body (2 records), and");
  writeFileSync(
    path,
    `${first}DELETE FROM notes WHERE id = 1; UPDATE notes SET id = 3, body = NULL WHERE id = 2;`,
  );
  // A record is its id: under another it is a new one, and the old is gone with all it held.
  expect(start(dir)).toContain("This version deletes notes (2 records), and");
  // One that has nothing to do with it hides nothing.
  writeFileSync(
    path,
    `${first}CREATE TEMP TABLE scratch (id INTEGER); ALTER TABLE notes RENAME COLUMN body TO words; DROP TABLE scratch;`,
  );
  cpSync(join(dir, "live"), join(dir, "copy"), { recursive: true });
  expect(start(dir, "copy")).toBe("");
  writeFileSync(path, `${first}ALTER TABLE Notes DROP COLUMN BODY;`);
  expect(start(dir)).toContain("This version deletes notes.body (2 records), and");
  writeFileSync(path, `${first}ALTER TABLE NOTES RENAME COLUMN BODY TO words;`);
  expect(start(dir)).toBe("");
});

test("the command line and the app's start read SQL the same way", () => {
  const read = (path: string) => {
    const text = readFileSync(new URL(path, import.meta.url), "utf8");
    return text.slice(
      text.indexOf("// One SQL token"),
      text.indexOf("\n}\n", text.indexOf("function statements")),
    );
  };
  expect(read("./publish-drops.ts").length).toBeGreaterThan(500);
  expect(read("./publish-drops.ts")).toBe(read("../../adapter-tanstack/templates/src/db/index.ts"));
});

test("SQL is read as SQLite reads it: an end of the transaction, a trigger, a quoted name and a temporary table", async () => {
  const dir = await filled(false);
  const file = join(dir, "live/db/app.db");
  sql(file, "CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)");
  sql(file, "INSERT INTO notes VALUES (1, 'a'), (2, 'b')");
  await pulled(dir, { ...EXTRA, place: "string" });
  const path = join(dir, `drizzle/${projectMigrations(dir).at(-1)?.tag}.sql`);
  const first = "ALTER TABLE `dishes` ADD `place` text;--> statement-breakpoint\n";
  const all = () => sql(file, "SELECT count(body) AS n FROM notes");
  for (const ends of [
    "CREATE TABLE scratch (x$create TRIGGER);\nDELETE FROM notes;\nEND;",
    "DELETE FROM notes; /* a */ \uFEFFCoMmIt",
    "CREATE TRIGGER t AFTER INSERT ON notes BEGIN SELECT CASE WHEN 1 THEN 2 END; END; DELETE FROM notes; COMMIT;",
    "/* open --> statement-breakpoint\nDELETE FROM notes; END;",
    "DELETE FROM notes; SELECT $x(/*); COMMIT;",
    "DELETE FROM notes; SELECT @x::y(--); COMMIT;",
    "DELETE FROM notes; \v COMMIT",
  ]) {
    writeFileSync(path, `${first}${ends}`);
    expect(start(dir), ends).toContain("begins or ends a transaction");
    expect(all(), ends).toEqual([{ n: 2 }]);
  }
  const copy =
    "CREATE TABLE main.archive AS SELECT * FROM main.notes; UPDATE main.notes SET body = NULL;";
  for (const temp of [
    "TEMP TABLE 'notes'",
    "TABLE temp.notes",
    "TEMPORARY TABLE IF NOT EXISTS [notes]",
  ]) {
    writeFileSync(
      path,
      `${first}CREATE ${temp} (id INTEGER, body TEXT); ALTER TABLE notes RENAME TO archive; ${copy}`,
    );
    expect(start(dir), temp).toContain("This version deletes notes.body (2 records), and");
  }
  // A trigger whose body has a CASE, and a temporary table that goes, take nothing.
  writeFileSync(
    path,
    `${first}CREATE TRIGGER t AFTER INSERT ON notes BEGIN SELECT CASE WHEN 1 THEN 2 END; END; CREATE TEMP TABLE notes (id INTEGER); DROP TABLE notes;`,
  );
  expect(start(dir)).toBe("");
  expect(all()).toEqual([{ n: 2 }]);
});

test("a column renamed by its capitals only deletes nothing", async () => {
  const dir = await filled(false);
  const file = join(dir, "live/db/app.db");
  sql(file, "CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)");
  sql(file, "INSERT INTO notes VALUES (1, 'a')");
  await pulled(dir, { ...EXTRA, place: "string" });
  writeFileSync(
    join(dir, `drizzle/${projectMigrations(dir).at(-1)?.tag}.sql`),
    "ALTER TABLE `dishes` ADD `place` text;--> statement-breakpoint\nALTER TABLE notes RENAME COLUMN body TO Body;",
  );
  expect(start(dir)).toBe("");
  expect(sql(file, 'SELECT "Body" AS b FROM notes')).toEqual([{ b: "a" }]);
});

test("a table named as SQLite's own list, and a column that takes spaces to be nothing, hide nothing", async () => {
  const dir = await filled(false);
  const file = join(dir, "live/db/app.db");
  sql(file, "CREATE TABLE pragma_table_list (schema TEXT, type TEXT, name TEXT)");
  sql(file, "CREATE TABLE pragma_table_info (name TEXT)");
  sql(file, "CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT COLLATE RTRIM)");
  sql(file, "INSERT INTO notes VALUES (1, '   '), (2, '')");
  await pulled(dir, { ...EXTRA, place: "string" });
  const path = join(dir, `drizzle/${projectMigrations(dir).at(-1)?.tag}.sql`);
  const first = "ALTER TABLE `dishes` ADD `place` text;--> statement-breakpoint\n";
  for (const clears of ["UPDATE notes SET body = NULL;", "ALTER TABLE notes DROP COLUMN body;"]) {
    writeFileSync(path, `${first}${clears}`);
    expect(start(dir), clears).toContain("This version deletes notes.body (1 record), and");
  }
  expect(sql(file, "SELECT quote(body) AS b FROM notes")).toEqual([{ b: "'   '" }, { b: "''" }]);
});

test("a yes whose start failed on the copy is still good", async () => {
  const dir = await filled(false);
  const file = join(dir, "live/db/app.db");
  sql(file, "CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)");
  sql(file, "INSERT INTO notes VALUES (1, 'a')");
  await pulled(dir, { ...EXTRA, place: "string" });
  const path = join(dir, `drizzle/${projectMigrations(dir).at(-1)?.tag}.sql`);
  writeFileSync(
    path,
    "ALTER TABLE `dishes` ADD `place` text;--> statement-breakpoint\nDELETE FROM notes;",
  );
  const yes = /MIGRATION_DELETES=(\S+)/.exec(start(dir))?.[1] ?? "";
  // The copy cannot be written, as on a full disk.
  const index = join(dir, "src/db/index.ts");
  const text = readFileSync(index, "utf8");
  writeFileSync(index, text.replace("VACUUM INTO", "VACUUM INTO nowhere"));
  expect(start(dir, "live", yes)).not.toBe("");
  expect(sql(file, "SELECT body FROM notes")).toEqual([{ body: "a" }]);
  writeFileSync(index, text);
  expect(start(dir, "live", yes)).toBe("");
  expect(sql(file, "SELECT body FROM notes")).toEqual([]);
});

test("names with a dot, a comma or a colon are asked about and agreed to, and records no id tells apart are counted", async () => {
  const dir = await filled(false);
  await pulled(dir, { ...EXTRA, place: "string" });
  const path = join(dir, `drizzle/${projectMigrations(dir).at(-1)?.tag}.sql`);
  const adds = "ALTER TABLE `dishes` ADD `place` text;";
  const file = join(dir, "live/db/app.db");
  const odd = `"sales.notes"`;
  sql(file, `CREATE TABLE ${odd} (id INTEGER, "cost,net:1" TEXT)`);
  sql(file, `INSERT INTO ${odd} VALUES (NULL, NULL), (NULL, NULL), (1, 'a'), (1, NULL)`);
  const first = `${adds}--> statement-breakpoint\n`;
  writeFileSync(path, `${first}DELETE FROM ${odd} WHERE rowid = 1;`);
  expect(start(dir)).toContain("This version deletes sales.notes (1 record), and");
  writeFileSync(path, `${first}UPDATE ${odd} SET "cost,net:1" = NULL;`);
  // Left by a copy that was cut off.
  writeFileSync(join(dir, "live/db/before-migration.db.new"), "part");
  const said = start(dir);
  expect(said).toContain("This version deletes sales.notes.cost,net:1 (1 record), and");
  expect(word(said)).toMatch(/:sales%2enotes\.cost%2cnet%3a1=[0-9a-f]{8}$/);
  expect(existsSync(join(dir, "live/db/before-migration.db.new"))).toBe(false);
  // Agreed to by way of a link to the database, the yes is used up for the database itself.
  const saved = readFileSync(file);
  // A mark that is not one is no yes: it could not be told from others once used.
  expect(start(dir, "live", word(said).replace(/\.[0-9a-f]{8}:/, ".1\n2:"))).toContain("deletes");
  mkdirSync(join(dir, "linked/db"), { recursive: true });
  symlinkSync(file, join(dir, "linked/db/app.db"));
  expect(start(dir, "linked", word(said))).toBe("");
  for (const end of ["-wal", "-shm"]) rmSync(`${file}${end}`, { force: true });
  writeFileSync(file, saved);
  expect(start(dir, "live", word(said))).toContain("This version deletes sales.notes.cost,net:1");
});

test("a yes given for a column that turned out empty is used up all the same", async () => {
  const dir = await filled(false);
  await pulled(dir, { ...EXTRA, place: "string" });
  const file = join(dir, "live/db/app.db");
  const backup = join(dir, "live/backup.db");
  sql(file, `VACUUM INTO '${backup}'`);
  const leaves =
    "ALTER TABLE `dishes` ADD `place` text;--> statement-breakpoint\nUPDATE dishes SET budget = NULL;";
  writeFileSync(join(dir, `drizzle/${projectMigrations(dir).at(-1)?.tag}.sql`), leaves);
  const agreed = word(start(dir));
  sql(file, "UPDATE dishes SET budget = NULL");
  expect(start(dir, "live", agreed)).toBe("");
  for (const end of ["", "-wal", "-shm"]) rmSync(file + end, { force: true });
  cpSync(backup, file);
  expect(start(dir, "live", agreed)).toContain("This version deletes dishes.budget (1 record)");
});

test("a column that goes empty starts without a question", async () => {
  const dir = await filled(false);
  sql(join(dir, "live/db/app.db"), "UPDATE dishes SET budget = NULL");
  expect(await undoLatest(dir, captureIo(), { yes: true })).toBe(0);
  expect(start(dir)).toBe("");
});

test("a host asks what a version deletes in the one a commit holds, and the app itself gives the word that agrees to it", async () => {
  const dir = await filled(false);
  const live = git(dir, ["rev-parse", "HEAD"]).out;
  const ask = (from = live) => {
    const io = captureIo();
    const status = releaseDeletes(dir, io, from, true);
    return { status, ...(io.stdout ? JSON.parse(io.stdout) : {}) };
  };
  expect(ask()).toEqual({ status: 0, known: true, deletes: [] });
  expect(await undoLatest(dir, captureIo(), { yes: true })).toBe(0);
  expect(ask()).toEqual({
    status: 0,
    known: true,
    deletes: [{ table: "dishes", column: "budget", says: "the budget values on dishes" }],
  });
  expect(start(dir, "live", word(start(dir)))).toBe("");
  // Going back to an older version runs no migration, so it deletes nothing.
  const newest = git(dir, ["rev-parse", "HEAD"]).out;
  git(dir, ["checkout", "-q", "--detach", live]);
  expect(ask(newest)).toEqual({ status: 0, known: true, deletes: [] });
  git(dir, ["checkout", "-q", "--detach", newest]);
  // Not known is never nothing: a commit that is not there, and a migration changed since.
  expect(ask("0".repeat(40))).toEqual({ status: 1, known: false });
  writeFileSync(join(dir, "drizzle/0001_addField.sql"), "SELECT 1;");
  expect(ask()).toEqual({ status: 1, known: false });
  expect(ask("main")).toEqual({ status: 2 });
});

test("undoing a field known not to be published asks nothing, and the publish deletes nothing", async () => {
  const dir = await project();
  recordDeployment(dir);
  await change(dir, EXTRA, added);
  const io = captureIo();
  expect(await undoLatest(dir, io), io.stderr).toBe(0);
  expect(io.stderr).toBe("");
  expect(says(dir)).toEqual([]);
});

test("a deploy says what it may delete, and passes on what the new version asks", async () => {
  const dir = await filled(true);
  expect(await undoLatest(dir, captureIo(), { yes: true })).toBe(0);
  const io = captureIo();
  // The release checks stop it here: this app is not a whole one.
  expect(await deploy(dir, io, { target: "docker", port: 1 })).toBe(1);
  expect(io.stdout).toMatch(
    /^This deletes the budget values on dishes in the published app; they do not come back\. The new version asks first where there are any\.\n/,
  );
  const said = start(dir);
  expect(askedBy(`starting\nError: ${said}\n    at deletes`)).toBe(
    `${said}\nNot deployed: nothing in the app was changed. To deploy it anyway, run the command again with MIGRATION_DELETES=${word(said)} before it.`,
  );
  expect(askedBy("Error: something else")).toBeUndefined();
  // One that cannot be agreed to has changed nothing either, and says what to do instead.
  const needs =
    "This version needs a value in dishes.due that 1 record does not have: what is there does not fit. Nothing has changed yet. Start the version from before again and correct it there.";
  expect(askedBy(`Error: ${needs}\n${"    at x\n".repeat(50)}`)).toBe(
    `${needs}\nNot deployed: nothing in the app was changed.`,
  );
  // A deploy that did not finish does not make the version there forgotten.
  beginDeployment(dir);
  expect(says(dir)).toEqual(["the budget values on dishes"]);
});

test("a change and its undo with another migration between are named at the publish that runs both (T5609)", async () => {
  const dir = await project();
  recordDeployment(dir);
  await change(dir, { name: "string!" }, removed);
  await pulled(dir, { place: "string", name: "string!" });
  expect(says(dir)).toEqual(["the allergens values on dishes"]);
  expect(await undoLatest(dir, captureIo(), { yes: true })).toBe(0);
  // The spec has the field again, and its values go all the same.
  expect(says(dir)).toEqual(["the allergens values on dishes"]);
});

test("the app's own start keeps the values of a removal and its undo with another migration between", async () => {
  const dir = await project();
  cpSync(join(dir, "data"), join(dir, "live"), { recursive: true });
  await change(dir, { name: "string!" }, removed);
  await pulled(dir, { place: "string", name: "string!" });
  expect(await undoLatest(dir, captureIo(), { yes: true })).toBe(0);
  expect(start(dir)).toContain("This version deletes dishes.allergens (1 record)");
  expect(live(dir)).toEqual([{ id: 1, name: "Soup", allergens: "fish" }]);
  // Renamed on the way, it is told by the name the published app has it under.
  await change(dir, { place: "string", name: "string!", contents: "string" }, renamed, asRename);
  expect(start(dir)).toContain("This version deletes dishes.allergens (1 record)");
});

test("a published field renamed, and one made and taken out again since, are no loss", async () => {
  const dir = await project();
  recordDeployment(dir);
  await change(dir, { name: "string!", contents: "string" }, renamed, asRename);
  await note(dir, { name: "string!", contents: "string" });
  await pulled(dir, { name: "string!", contents: "string", place: "string" });
  expect(says(dir)).toEqual([]);
  // The renamed one taken out goes with the values the published app has under its first name.
  await pulled(dir, { name: "string!", place: "string" });
  expect(says(dir)).toEqual(["the allergens values on dishes"]);
});

test("a required field that comes back is filled where a published app's records have none", async () => {
  const dir = await project();
  await change(dir, { ...START, allergens: "string!" }, { op: "editSpec", args: {} });
  // The stub writes no rebuild; the required column is what the removal takes away.
  cpSync(join(dir, "data"), join(dir, "live"), { recursive: true });
  await change(dir, { name: "string!" }, removed);
  expect(publish(dir)).toBe("");
  expect(await undoLatest(dir, captureIo())).toBe(0);
  expect(publish(dir)).toBe("");
  expect(live(dir)).toEqual([{ id: 1, name: "Soup", allergens: "" }]);
});

test("a required date that came back empty stays so when a later change rebuilds its table", async () => {
  const fields: Fields = { name: "string!", due: "datetime!" };
  const dir = await project(fields);
  cpSync(join(dir, "data"), join(dir, "live"), { recursive: true });
  await change(
    dir,
    { name: "string!" },
    { op: "removeField", args: { model: "Dish", field: "due" } },
  );
  expect(publish(dir)).toBe("");
  expect(await undoLatest(dir, captureIo())).toBe(0);
  expect(publish(dir)).toBe("");
  expect(live(dir)).toEqual([{ id: 1, name: "Soup", due: null }]);
  // Renamed, then its table rebuilt twice, since the name may now be left out and then not.
  const until: Fields = { name: "string!", until: "datetime!" };
  await change(
    dir,
    until,
    { op: "renameField", args: { model: "Dish", from: "due", to: "until" } },
    [{ model: "Dish", from: "due", to: "until", reference: false }],
  );
  await change(dir, { ...until, name: "string" }, { op: "editSpec", args: {} });
  expect(publish(dir)).toBe("");
  await change(dir, until, { op: "editSpec", args: {} });
  expect(publish(dir)).toBe("");
  expect(live(dir)).toEqual([{ id: 1, name: "Soup", until: null }]);
  expect(sql(databasePath(dir), "SELECT * FROM dishes")).toEqual([
    { id: 1, name: "Soup", until: "5" },
  ]);
});

test("a type changed clears what does not fit, and undone it reads back what was kept (T5411)", async () => {
  const dir = await project();
  const more = "INSERT INTO dishes VALUES (2, 'Bread', '8'), (3, 'Tea', NULL)";
  const db = new DatabaseSync(databasePath(dir));
  db.exec(more);
  db.close();
  cpSync(join(dir, "data"), join(dir, "live"), { recursive: true });
  const type = (to: string) => ({
    op: "changeField",
    args: { model: "Dish", field: "allergens", type: to },
  });
  const all = (file: string) =>
    sql<{ v: unknown }>(file, "SELECT allergens AS v FROM dishes ORDER BY id").map((r) => r.v);
  const [here, there] = [databasePath(dir), join(dir, "live/db/app.db")];
  await change(dir, { name: "string!", allergens: "int" }, type("int"));
  expect(publish(dir)).toBe("");
  expect([all(here), all(there)]).toEqual([
    [null, 8, null],
    [null, 8, null],
  ]);
  // An amount has the same column: no table is rebuilt, and the value still follows.
  await change(dir, { name: "string!", allergens: "money" }, type("money"));
  expect(publish(dir)).toBe("");
  expect([all(here), all(there)]).toEqual([
    [null, 800, null],
    [null, 800, null],
  ]);
  for (const [mine, theirs] of [
    [8, 8],
    ["8", "8"],
  ]) {
    const io = captureIo();
    expect(await undoLatest(dir, io, { yes: true }), io.stderr).toBe(0);
    expect(publish(dir)).toBe("");
    // Here the copy brings everything back; a published app has only what was kept.
    expect(all(here)[1]).toBe(mine);
    expect(all(there)).toEqual([null, theirs, null]);
  }
  expect(all(here)).toEqual(["fish", "8", null]);
});

test("a required number undone to a required date lets a published app start (T5411)", async () => {
  const fields: Fields = { name: "string!", due: "date!" };
  const dir = await project(fields);
  const db = new DatabaseSync(databasePath(dir));
  db.exec("UPDATE dishes SET due = '2026-12-25'");
  db.close();
  cpSync(join(dir, "data"), join(dir, "live"), { recursive: true });
  await change(
    dir,
    { name: "string!", due: "string!" },
    { op: "changeField", args: { model: "Dish", field: "due", type: "string!" } },
  );
  expect(publish(dir)).toBe("");
  // Someone writes in the published app what no date is.
  const live2 = new DatabaseSync(join(dir, "live/db/app.db"));
  live2.exec("INSERT INTO dishes VALUES (2, 'Bread', 'soon')");
  live2.close();
  const io = captureIo();
  expect(await undoLatest(dir, io), io.stderr).toBe(0);
  expect(publish(dir)).toBe("");
  expect(live(dir)[0]).toEqual({ id: 1, name: "Soup", due: "2026-12-25" });
  expect(live(dir)).toHaveLength(2);
});

test.each([
  ["date!", "2026-12-25", "2026-12-25"],
  ["int!", "8", 8],
  ["int! unique", "8", 8],
])(
  "a required text made %s waits until a published app's other values are corrected (T5411, T6247)",
  async (type, here, is) => {
    const dir = await project({ name: "string!", due: type.replace(/\w+/, "string") });
    const db = new DatabaseSync(databasePath(dir));
    db.exec(`UPDATE dishes SET due = '${here}'`);
    db.close();
    cpSync(join(dir, "data"), join(dir, "live"), { recursive: true });
    sql(join(dir, "live/db/app.db"), "INSERT INTO dishes VALUES (2, 'Bread', 'soon')");
    const op = { op: "changeField", args: { model: "Dish", field: "due", type } };
    await change(dir, { name: "string!", due: type }, op);
    const due = () => live(dir).map((r) => (r as { due?: unknown }).due);
    expect(publish(dir)).toContain("needs a value in dishes.due that 1 record does not have");
    expect(due()).toEqual([here, "soon"]);
    const right = type === "date!" ? "2026-12-26" : "9";
    sql(join(dir, "live/db/app.db"), `UPDATE dishes SET due = '${right}' WHERE id = 2`);
    expect(publish(dir)).toBe("");
    expect(due()).toEqual([is, type === "date!" ? right : 9]);
  },
);

test("a field made required lets a published app with empty values start (T5415)", async () => {
  const dir = await project({ name: "string!", due: "date" });
  sql(databasePath(dir), "UPDATE dishes SET due = '2026-12-25'");
  cpSync(join(dir, "data"), join(dir, "live"), { recursive: true });
  sql(join(dir, "live/db/app.db"), "INSERT INTO dishes VALUES (2, 'Bread', NULL)");
  const op = { op: "changeField", args: { model: "Dish", field: "due", type: "date!" } };
  await change(dir, { name: "string!", due: "date!" }, op);
  expect(publish(dir)).toBe("");
  const due = () => live(dir).map((r) => (r as { due?: unknown }).due);
  expect(due()).toEqual(["2026-12-25", null]);
  // And at the next change, which builds the table again.
  const free = { op: "changeField", args: { model: "Dish", field: "name", type: "string" } };
  await change(dir, { name: "string", due: "date!" }, free);
  expect(publish(dir)).toBe("");
  expect(due()).toEqual(["2026-12-25", null]);
});

test.each(["string!", "int!", "date!", "string! unique", "Dish!"])(
  "a required field added (%s) lets a published app with records start (T5420)",
  async (type) => {
    const dir = await project();
    cpSync(join(dir, "data"), join(dir, "live"), { recursive: true });
    // Only without records here is the change let through.
    sql(databasePath(dir), "DELETE FROM dishes");
    const op = { op: "addField", args: { model: "Dish", field: "code", type } };
    await change(dir, { ...START, code: type }, op);
    expect(publish(dir)).toBe("");
    const rows = [{ id: 1, name: "Soup", allergens: "fish", [stored("code", type)]: null }];
    expect(live(dir)).toEqual(rows);
    // And at the next change, which builds the table again.
    const free = { op: "changeField", args: { model: "Dish", field: "name", type: "string" } };
    await change(dir, { ...START, name: "string", code: type }, free);
    expect(publish(dir)).toBe("");
    expect(live(dir)).toEqual(rows);
  },
);

test("a unique required amount made a whole number: 1 may become what 100 was (T5415)", async () => {
  const dir = await project({ name: "string!", price: "money! unique" });
  sql(databasePath(dir), "UPDATE dishes SET price = 200");
  cpSync(join(dir, "data"), join(dir, "live"), { recursive: true });
  // 0.01 is stored as 1 and is no whole number; 1.00 becomes 1.
  const other = "INSERT INTO dishes VALUES (2, 'Salt', 1), (3, 'Bread', 100)";
  sql(join(dir, "live/db/app.db"), other);
  const op = { op: "changeField", args: { model: "Dish", field: "price", type: "int! unique" } };
  await change(dir, { name: "string!", price: "int! unique" }, op);
  expect(publish(dir)).toContain("needs a value in dishes.price that 1 record does not have");
  sql(join(dir, "live/db/app.db"), "UPDATE dishes SET price = 300 WHERE id = 2");
  expect(publish(dir)).toBe("");
  expect(live(dir).map((r) => (r as { price?: unknown }).price)).toEqual([2, 3, 1]);
});

test("changes undone one after the other each follow in a published app", async () => {
  const dir = await project();
  cpSync(join(dir, "data"), join(dir, "live"), { recursive: true });
  const before = git(dir, ["rev-parse", "HEAD"]).out;
  await change(dir, { name: "string!", contents: "string" }, renamed, asRename);
  await note(dir, { name: "string!", contents: "string" });
  await change(
    dir,
    { name: "string!", contents: "string" },
    {
      op: "removeField",
      args: { model: "Dish", field: "note" },
    },
  );
  expect(publish(dir)).toBe("");
  for (const _ of [1, 2, 3]) {
    const io = captureIo();
    expect(await undoLatest(dir, io, { yes: true }), io.stderr).toBe(0);
    expect(publish(dir)).toBe("");
    expect(publish(dir, "data")).toBe("");
  }
  expect(git(dir, ["diff", "--name-only", before, "HEAD", "--", ".", ":!drizzle"]).out).toBe("");
  const rows = [{ id: 1, name: "Soup", allergens: "fish" }];
  expect(live(dir)).toEqual(rows);
  expect(sql(databasePath(dir), "SELECT * FROM dishes")).toEqual(rows);
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");
});

test("an earlier rename undone after another change is a rename back, and asks nothing", async () => {
  const dir = await project();
  cpSync(join(dir, "data"), join(dir, "live"), { recursive: true });
  const fields: Fields = { name: "string!", contents: "string" };
  const sha = await change(dir, fields, renamed, asRename);
  await change(
    dir,
    { note: "string", ...fields },
    { op: "addField", args: { model: "Dish", field: "note", type: "string" } },
  );
  const io = captureIo();
  expect(await undoChange(dir, io, sha, { check: true }), io.stderr).toBe(0);
  expect(io.stdout).toBe('Safe to undo "renameField".\n');
});

test("the app's own start as soon as an undo's migration is listed leaves the undo whole (T5786)", async () => {
  const dir = await project();
  await change(dir, { name: "string!" }, removed);
  let started: string | undefined;
  listed = () => {
    started = publish(dir, "data");
  };
  const io = captureIo();
  expect(await undoLatest(dir, io), io.stderr).toBe(0);
  expect(started).toBe("");
  listed = undefined;
  // The line is the same where drizzle-kit's command line made the file, and it comes after.
  const back = git(dir, ["rev-parse", "HEAD^"]).out;
  const file = readdirSync(join(dir, "drizzle")).find((f) => f.startsWith("0002_undo")) ?? "";
  const whole = readFileSync(join(dir, "drizzle", file), "utf8");
  expect(whole).toMatch(/^-- Takes back 0001_removeField\n/);
  write(dir, { [`drizzle/${file}`]: whole.slice(whole.indexOf("\n") + 1) });
  sayTakenBack(dir, 2, migrationsOf(dir, back));
  expect(readFileSync(join(dir, "drizzle", file), "utf8")).toBe(whole);
  // The next start and the next change find the list as the files say it.
  expect(publish(dir, "data")).toBe("");
  await note(dir, START);
  expect(sql(databasePath(dir), "SELECT * FROM dishes")).toEqual([
    { id: 1, name: "Soup", allergens: "fish", note: null },
  ]);
});

/**
 * drizzle-kit's command line as far as a rename uses it: `--custom` writes an empty migration and lists
 * it, and without it there is nothing left to write. The app starts as soon as one is listed.
 */
const COMMAND_LINE = `#!/usr/bin/env node
const fs = require("node:fs"), { spawnSync } = require("node:child_process");
const option = (name, or) => process.argv.includes("--" + name) ? process.argv[process.argv.indexOf("--" + name) + 1] : or;
if (!process.argv.includes("--custom")) process.exit(0);
const out = option("out", "drizzle"), journal = JSON.parse(fs.readFileSync(out + "/meta/_journal.json", "utf8"));
const last = journal.entries.at(-1), at = (idx) => String(idx).padStart(4, "0"), idx = last.idx + 1;
const tag = at(idx) + "_" + option("name");
fs.writeFileSync(out + "/" + tag + ".sql", "-- Custom SQL migration file, put your code below! --\\n");
fs.copyFileSync(out + "/meta/" + at(last.idx) + "_snapshot.json", out + "/meta/" + at(idx) + "_snapshot.json");
journal.entries.push({ idx, version: "6", when: Date.now(), tag, breakpoints: true });
fs.writeFileSync(out + "/meta/_journal.json", JSON.stringify(journal));
spawnSync(process.execPath, ["src/db/index.ts"], { env: { ...process.env, DATA_DIR: "data" } });
`;

test("the app's own start as soon as drizzle-kit's command line lists a rename finds it whole (T5788)", async () => {
  const dir = await project();
  rmSync(join(dir, "node_modules/drizzle-kit/api.js"));
  write(dir, { "node_modules/.bin/drizzle-kit": COMMAND_LINE });
  chmodSync(join(dir, "node_modules/.bin/drizzle-kit"), 0o755);
  await change(dir, { name: "string!", contents: "string" }, renamed, asRename);
  expect(readFileSync(join(dir, "drizzle/0001_renameField.sql"), "utf8")).toContain(
    "RENAME COLUMN",
  );
  expect(publish(dir, "data")).toBe("");
  expect(sql(databasePath(dir), "SELECT * FROM dishes")).toEqual([
    { id: 1, name: "Soup", contents: "fish" },
  ]);
  expect(existsSync(join(dir, "data/.smithable/migrating"))).toBe(false);
});

/** An app whose migrations drizzle-kit's API makes, or its command line. */
async function madeBy(commandLine: boolean): Promise<string> {
  const dir = await project();
  write(dir, { "node_modules/.bin/drizzle-kit": COMMAND_LINE });
  chmodSync(join(dir, "node_modules/.bin/drizzle-kit"), 0o755);
  if (commandLine) rmSync(join(dir, "node_modules/drizzle-kit/api.js"));
  return dir;
}

test.each([
  ["API", false],
  ["command line", true],
])(
  "with drizzle-kit's %s the journal is whole at every moment, and so is all it lists (T5796)",
  async (_, commandLine) => {
    const dir = await madeBy(commandLine);
    const meta = join(dir, "drizzle/meta");
    const found = new Set<string>();
    seen = () => {
      try {
        const { entries } = JSON.parse(readFileSync(join(meta, "_journal.json"), "utf8"));
        for (const { idx, tag } of entries.slice(1)) {
          JSON.parse(readFileSync(join(meta, `000${idx}_snapshot.json`), "utf8"));
          if (!readFileSync(join(dir, "drizzle", `${tag}.sql`), "utf8").includes("RENAME COLUMN"))
            throw new Error(`${tag} is not whole`);
        }
        found.add(`${entries.length} listed`);
      } catch (error) {
        found.add(String(error));
      }
    };
    await change(dir, { name: "string!", contents: "string" }, renamed, asRename);
    seen = undefined;
    expect([...found]).toEqual(["1 listed", "2 listed"]);
    expect(readdirSync(meta).sort()).toEqual([
      "0000_snapshot.json",
      "0001_snapshot.json",
      "_journal.json",
    ]);
  },
);

test.each([
  ["API, and then its command line,", false],
  ["command line", true],
])(
  "where the journal cannot be put in place, what drizzle-kit's %s made is taken away again (T5796)",
  async (_, commandLine) => {
    const dir = await madeBy(commandLine);
    let tries = 0;
    renaming = (to) => {
      if (!to.endsWith("_journal.json")) return;
      tries++;
      throw new Error("no room");
    };
    write(dir, app({ name: "string!", contents: "string" }));
    const plan = { name: "renameField", renames: asRename, apply: true };
    const files = ["smithable.yml", "src/db/schema.ts"];
    await expect(runTools(dir, captureIo(), plan, files)).rejects.toThrow("no room");
    expect(tries).toBe(commandLine ? 1 : 2);
    expect(git(dir, ["status", "--porcelain", "--", "drizzle"]).out).toBe("");
    // Tried again, it goes through.
    renaming = undefined;
    const io = captureIo();
    expect(await runTools(dir, io, plan, files), io.stderr).toBe(0);
    expect(publish(dir, "data")).toBe("");
  },
);

/** A field about to go, and the yes for the records that hold it now (T6248). */
async function agreedTo() {
  const dir = await project();
  write(dir, app({ name: "string!" }));
  const file = join(dir, "data/db/app.db");
  const queries = [
    `SELECT ${heldColumns("allergens")} FROM "dishes" WHERE "allergens" IS NOT NULL ORDER BY "id"`,
  ];
  const plan: MigrationPlan = {
    name: "removeField",
    renames: [],
    apply: true,
    agreed: { queries, held: heldRecords(dir, queries) },
  };
  const io = captureIo();
  const run = () => runTools(dir, io, plan, ["smithable.yml", "src/db/schema.ts"]);
  const values = () => sql(file, "SELECT allergens FROM dishes");
  const journal = readFileSync(join(dir, "drizzle/meta/_journal.json"), "utf8");
  /** Nothing is listed that the app would apply at its next start. */
  const untouched = () => {
    expect(readFileSync(join(dir, "drizzle/meta/_journal.json"), "utf8")).toBe(journal);
    expect(git(dir, ["status", "--porcelain", "--", "drizzle"]).out).toBe("");
  };
  return { dir, file, plan, run, io, values, untouched };
}
const SAVE = "UPDATE dishes SET allergens = 'urgent' WHERE id = 1";

test.each(["here", "in the worker"])(
  "a migration runs for the records the yes was given for, and for no others, %s (T6248)",
  async (where) => {
    if (where === "in the worker") holdSecretsFromJson('{"studioToken":"studio-token-7f3a"}');
    const { file, plan, run, io, values, untouched } = await agreedTo();
    const agreed = plan.agreed;
    plan.agreed = { queries: agreed?.queries ?? [], held: "other records" };
    expect(await run(), io.stderr).toBe(1);
    expect(plan.outcome).toBe("stale");
    expect(values()).toEqual([{ allergens: "fish" }]);
    untouched();
    delete plan.outcome;
    plan.agreed = agreed;
    expect(await run(), io.stderr).toBe(0);
    expect(plan.outcome).toBe("applied");
    expect(() => values()).toThrow("no such column");
    expect(sql(file, "SELECT name FROM dishes")).toHaveLength(1);
  },
);

test("a value saved as the migration is listed stops it, and stays (T6248)", async () => {
  const { file, plan, run, values, untouched } = await agreedTo();
  renaming = (to) => {
    if (!to.endsWith("_journal.json")) return;
    renaming = undefined;
    const app = new DatabaseSync(file);
    app.exec(SAVE);
    app.close();
  };
  expect(await run()).toBe(1);
  expect(renaming).toBeUndefined();
  expect(plan.outcome).toBe("stale");
  expect(values()).toEqual([{ allergens: "urgent" }]);
  untouched();
});

test.each([
  ["string", "int", "'fish'", "'urgent'", "urgent", null],
  [
    "money",
    "string",
    "9007199254740990",
    "9007199254740991",
    9007199254740991,
    "90071992547409.91",
  ],
] as const)(
  "a forward conversion from %s to %s refuses a concurrent save (T6248)",
  async (from, to, original, saved, current, converted) => {
    const dir = await project({ name: "string!", allergens: from });
    const file = databasePath(dir);
    sql(file, `UPDATE dishes SET allergens = ${original} WHERE id = 1`);
    const journal = join(dir, "drizzle/meta/_journal.json");
    const listedBefore = readFileSync(journal, "utf8");
    const ledger = sql(file, "SELECT * FROM __drizzle_migrations");
    const result = app({ name: "string!", allergens: to });
    write(dir, result);
    const before = specAt(dir, "HEAD");
    const after = validateSpec({
      path: "smithable.yml",
      text: result["smithable.yml"],
    }).ir;
    if (!before || !after) throw new Error("the spec was not read");
    const queries = conversionRecords(before, after, {});
    const plan: MigrationPlan = {
      name: "changeField",
      renames: [],
      converts: conversions(before, after, {}),
      apply: true,
      agreed: { queries, held: heldRecords(dir, queries, true), strict: true },
    };
    expect(queries).toHaveLength(1);
    renaming = (path) => {
      if (path !== journal) return;
      renaming = undefined;
      sql(file, `UPDATE dishes SET allergens = ${saved} WHERE id = 1`);
    };
    const io = captureIo();
    const run = () => runTools(dir, io, plan, ["smithable.yml", "src/db/schema.ts"]);
    expect(await run(), io.stderr).toBe(1);
    expect(plan.outcome).toBe("stale");
    expect(sql(file, "SELECT allergens FROM dishes")).toEqual([{ allergens: current }]);
    expect(sql(file, "SELECT * FROM __drizzle_migrations")).toEqual(ledger);
    expect(readFileSync(journal, "utf8")).toBe(listedBefore);
    expect(git(dir, ["status", "--porcelain", "--", "drizzle"]).out).toBe("");
    delete plan.outcome;
    plan.agreed = { queries, held: heldRecords(dir, queries, true), strict: true };
    expect(await run(), io.stderr).toBe(0);
    expect(sql(file, "SELECT allergens FROM dishes")).toEqual([{ allergens: converted }]);
  },
);

test("once the records are compared, no save comes in before the migration is through (T6248)", async () => {
  const { file, plan, run, io } = await agreedTo();
  const tried: string[] = [];
  probe.running = (statement) => {
    if (!statement.includes("DROP COLUMN")) return;
    const app = new DatabaseSync(file, { timeout: 0 });
    try {
      app.exec(SAVE);
      tried.push("saved");
    } catch (error) {
      tried.push((error as Error).message);
    } finally {
      app.close();
    }
  };
  expect(await run(), io.stderr).toBe(0);
  expect(tried).toEqual(["database is locked"]);
  expect(plan.outcome).toBe("applied");
});

test("the app does not apply a migration by itself while its records are being compared (T6248)", async () => {
  const { dir, file, plan, run, values, untouched } = await agreedTo();
  const said: string[] = [];
  seen = () => {
    const journal = readFileSync(join(dir, "drizzle/meta/_journal.json"), "utf8");
    if (said.length || !journal.includes("removeField")) return;
    // The save, and the app starting on what is listed, in the same moment.
    sql(file, SAVE);
    said.push(publish(dir, "data"));
  };
  expect(await run()).toBe(1);
  expect(said).toEqual([expect.stringContaining("locked")]);
  expect(plan.outcome).toBe("stale");
  expect(values()).toEqual([{ allergens: "urgent" }]);
  seen = undefined;
  untouched();
});

test.each(["cut off before it is applied", "refused, and its files cannot be put back"])(
  "a listed migration that was %s is not run by the development start (T6248)",
  async (how) => {
    const { dir, file, plan, run, values } = await agreedTo();
    const save = () => {
      const app = new DatabaseSync(file);
      app.exec(SAVE);
      app.close();
    };
    if (how.startsWith("cut off")) {
      // As a process that is killed leaves it: in the journal, and not in the database.
      const { agreed: _, ...listing } = plan;
      const files = ["smithable.yml", "src/db/schema.ts"];
      expect(await runTools(dir, captureIo(), { ...listing, apply: false }, files)).toBe(0);
      save();
    } else {
      let times = 0;
      renaming = (to) => {
        if (!to.endsWith("_journal.json")) return;
        if (++times > 1) throw new Error("no room");
        save();
      };
      expect(await run()).toBe(1);
      expect(times).toBe(2);
      expect(plan.outcome).toBe("stale");
      renaming = undefined;
    }
    expect(readFileSync(join(dir, "drizzle/meta/_journal.json"), "utf8")).toContain("removeField");
    // The dev server starts again before a next change has put the files back.
    const index = join(dir, "src/db/index.ts");
    const own = readFileSync(index, "utf8");
    writeFileSync(index, own.replaceAll("import.meta.env", "({ DEV: true })"));
    expect(start(dir, "data")).toContain("This version deletes dishes.allergens (1 record), and");
    expect(values()).toEqual([{ allergens: "urgent" }]);
  },
);

test("where the records cannot be compared in the same step, nothing else applies it (T6248)", async () => {
  const { dir, plan, run, io, values, untouched } = await agreedTo();
  write(dir, {
    "node_modules/drizzle-kit/api.js":
      'exports.generateSQLiteDrizzleJson = async () => { throw new Error("no such api"); };',
  });
  expect(await run()).toBe(1);
  expect(plan.outcome).toBe("failed");
  expect(io.stderr).toContain("The migration could not be made here (no such api).");
  expect(io.stderr).toContain("could not be compared and changed in one step");
  expect(io.stderr).not.toContain("pnpm exec");
  expect(values()).toEqual([{ allergens: "fish" }]);
  untouched();
});

test.each([
  ["a column", "ALTER TABLE dishes ADD hint text"],
  ["a trigger", "CREATE TRIGGER hint AFTER INSERT ON dishes BEGIN SELECT 1; END"],
])(
  "an agreed change stops before applying it beside %s added by hand (T6248)",
  async (kind, ddl) => {
    const { file, plan, run, io, values, untouched } = await agreedTo();
    sql(file, ddl);
    const ledger = sql(file, "SELECT * FROM __drizzle_migrations");
    expect(await run(), io.stderr).toBe(1);
    expect(plan.outcome).toBe("failed");
    expect(io.stderr).toContain(
      `Something was added by hand to the development database (${kind})`,
    );
    expect(values()).toEqual([{ allergens: "fish" }]);
    expect(sql(file, "SELECT * FROM __drizzle_migrations")).toEqual(ledger);
    untouched();
  },
);

test("a move that fails once the journal is in place leaves what it lists (T5796)", async () => {
  const dir = await madeBy(true);
  renaming = (to) => {
    if (!to.endsWith("_journal.json")) return;
    cpSync(`${to}.new`, to);
    throw new Error("ended badly");
  };
  write(dir, app({ name: "string!", contents: "string" }));
  const plan = { name: "renameField", renames: asRename, apply: true };
  await expect(
    runTools(dir, captureIo(), plan, ["smithable.yml", "src/db/schema.ts"]),
  ).rejects.toThrow("ended badly");
  renaming = undefined;
  expect(publish(dir, "data")).toBe("");
  expect(sql(databasePath(dir), "SELECT * FROM dishes")).toEqual([
    { id: 1, name: "Soup", contents: "fish" },
  ]);
});

test("an undo whose migration fails leaves the files, the history and the database as they were", async () => {
  const dir = await project();
  await change(dir, { name: "string!" }, removed);
  const head = git(dir, ["rev-parse", "HEAD"]).out;
  // The copy from before the change is not one its migrations can go on from.
  const copies = join(dir, "data/.smithable/snapshots");
  for (const copy of readdirSync(copies))
    sql(join(copies, copy), "UPDATE __drizzle_migrations SET hash = 'another'");
  const io = captureIo();
  const studio: StudioUndoWords = {};
  expect(await undoLatest(dir, io, { studio })).toBe(1);
  expect(studio.output).toBe(
    "The change is still in place. Try Undo again. If the problem continues, report it.",
  );
  expect(io.stderr).toContain("Nothing was undone.");
  expect(git(dir, ["rev-parse", "HEAD"]).out).toBe(head);
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");
  expect(sql(databasePath(dir), "SELECT * FROM dishes")).toEqual([{ id: 1, name: "Soup" }]);
});

test.each([
  ["with a migration", true],
  ["without one", false],
])(
  "an undo %s that Git cannot make for another reason than a clash says what Git said",
  async (_, migrates) => {
    const dir = await project();
    write(dir, { "own.txt": "kept by hand" });
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", "smithable: own"]);
    const blob = git(dir, ["rev-parse", "HEAD:own.txt"]).out;
    rmSync(join(dir, "own.txt"));
    if (migrates) await change(dir, { name: "string!" }, removed);
    else {
      git(dir, ["add", "-A"]);
      git(dir, ["commit", "-q", "-m", "smithable: own gone"]);
    }
    const head = git(dir, ["rev-parse", "HEAD"]).out;
    // The file's old content is gone from the repository, as on a damaged disk.
    rmSync(join(dir, ".git/objects", blob.slice(0, 2), blob.slice(2)), { force: true });
    const io = captureIo();
    const studio: StudioUndoWords = {};
    expect(await undoLatest(dir, io, { yes: true, studio })).toBe(1);
    expect(studio.output).toBe(
      "The change is still in place. Try Undo again. If the problem continues, report it.",
    );
    expect(io.stderr).toContain("Git could not revert it (");
    expect(io.stderr).toContain(blob);
    expect(io.stderr).not.toContain("a later change");
    expect(git(dir, ["rev-parse", "HEAD"]).out).toBe(head);
    expect(git(dir, ["status", "--porcelain"]).out).toBe("");
  },
);

test("an app whose undo of before took the migration away says at its start what is missing", async () => {
  const dir = await project();
  cpSync(join(dir, "data"), join(dir, "live"), { recursive: true });
  await change(dir, { name: "string!" }, removed);
  expect(publish(dir)).toBe("");
  expect(git(dir, ["revert", "--no-edit", "HEAD"]).ok).toBe(true);
  expect(publish(dir)).toContain("no longer has dishes.allergens, which this version reads");
});

const COURSES: Fields = {
  name: "string!",
  course: "{ type: starter | main | dessert, default: none }",
};
/** What the desserts get instead, and what a published app that ran it holds after the undo. */
const VALUES: [string, string, string | null][] = [
  ["another value there is", "main", "main"],
  ["nothing", "", null],
  ["a new name", "sweet", "dessert"],
];
const courses = (file: string) =>
  sql<{ v: unknown }>(file, "SELECT course AS v FROM dishes ORDER BY id").map((r) => r.v);
/** An app with a dessert and a main, a copy of its database, and the change that takes dessert out. */
async function withCourses(to: string) {
  const dir = await project(COURSES);
  const db = new DatabaseSync(databasePath(dir));
  db.exec("UPDATE dishes SET course = 'dessert'; INSERT INTO dishes VALUES (2, 'Stew', 'main')");
  db.close();
  cpSync(join(dir, "data"), join(dir, "live"), { recursive: true });
  const type = `starter | main${to === "sweet" ? " | sweet" : ""}`;
  const fields = { name: "string!", course: `{ type: ${type}, default: none }` };
  const args = { model: "Dish", field: "course", type, renames: [`dessert=${to}`] };
  const make = () => change(dir, fields, { op: "changeField", args });
  return { dir, make, here: databasePath(dir), there: join(dir, "live/db/app.db") };
}

test.each(VALUES)(
  "a choice value whose records get %s: undone, they hold it again (T5801)",
  async (_, to, kept) => {
    const { dir, make, here, there } = await withCourses(to);
    await make();
    expect(courses(here)).toEqual([to || null, "main"]);
    expect(publish(dir)).toBe("");
    const io = captureIo();
    expect(await undoLatest(dir, io), io.stderr).toBe(0);
    expect(io.stdout).toContain("The dev database is back as it was before.");
    expect(courses(here)).toEqual(["dessert", "main"]);
    // A published app that ran the change has only what the records hold.
    expect(publish(dir)).toBe("");
    expect(courses(there)).toEqual([kept, "main"]);
    // Both go on from there.
    await note(dir, COURSES);
    expect([publish(dir), publish(dir, "data")]).toEqual(["", ""]);
    expect(courses(here)).toEqual(["dessert", "main"]);
  },
);

test.each(VALUES)(
  "a choice value whose records get %s, undone before anything is published, loses nothing there",
  async (_, to) => {
    const { dir, make, here, there } = await withCourses(to);
    await make();
    expect(await undoLatest(dir, captureIo())).toBe(0);
    expect(publish(dir)).toBe("");
    expect(courses(there)).toEqual(["dessert", "main"]);
    // The same change made again, and undone again.
    await make();
    expect(courses(here)).toEqual([to || null, "main"]);
    expect(await undoLatest(dir, captureIo())).toBe(0);
    expect(publish(dir)).toBe("");
    expect([courses(here), courses(there)]).toEqual([
      ["dessert", "main"],
      ["dessert", "main"],
    ]);
  },
);

test("the same where drizzle-kit's command line writes the migrations (T5801)", async () => {
  const { dir, make, here, there } = await withCourses("main");
  rmSync(join(dir, "node_modules/drizzle-kit/api.js"));
  write(dir, { "node_modules/.bin/drizzle-kit": COMMAND_LINE });
  chmodSync(join(dir, "node_modules/.bin/drizzle-kit"), 0o755);
  await make();
  expect(courses(here)).toEqual(["main", "main"]);
  const io = captureIo();
  expect(await undoLatest(dir, io), io.stderr).toBe(0);
  expect(publish(dir)).toBe("");
  expect([courses(here), courses(there)]).toEqual([
    ["dessert", "main"],
    ["dessert", "main"],
  ]);
});

test("a choice value whose records cannot get it back is named by the undo, which claims nothing more", async () => {
  // Somebody else's migration stands after the change: the change's own runs again.
  const { dir, make, here } = await withCourses("main");
  await make();
  await pulled(dir, {
    place: "string",
    name: "string!",
    course: "{ type: starter | main, default: none }",
  });
  const says =
    'Records that held these values before the change keep what it gave them: Dish.course "dessert" (now "main").';
  const io = captureIo();
  expect(await undoLatest(dir, io)).toBe(1);
  expect(io.stderr).toContain(`Another migration was written after this change. ${says}`);
  const yes = captureIo();
  expect(await undoLatest(dir, yes, { yes: true }), yes.stderr).toBe(0);
  expect(yes.stdout).toContain(says);
  expect(yes.stdout).not.toContain("back as it was before");
  expect(courses(here)).toEqual(["main", "main"]);
});

test("an earlier change of a choice's values says, before it is undone, what the records keep", async () => {
  const { dir, make } = await withCourses("");
  const sha = await make();
  const placed = {
    place: "string",
    name: "string!",
    course: "{ type: starter | main, default: none }",
  };
  await change(dir, placed, {
    op: "addField",
    args: { model: "Dish", field: "place", type: "string" },
  });
  const io = captureIo();
  expect(await undoChange(dir, io, sha, { check: true }), io.stderr).toBe(0);
  expect(io.stdout).toContain('keep what it gave them: Dish.course "dessert" (now empty).');
});

const retyped = (field: string, type: string, ...renames: string[]) => ({
  op: "changeField",
  args: { model: "Dish", field, type, ...(renames.length ? { renames } : {}) },
});
/** An app published with these records, of which the project's own copy has none; then the change. */
async function served(
  fields: Fields,
  rows: string,
  to: Fields,
  recorded: { op: string; args: Record<string, unknown> },
): Promise<string> {
  const dir = await project(fields);
  cpSync(join(dir, "data"), join(dir, "live"), { recursive: true });
  sql(join(dir, "live/db/app.db"), "DELETE FROM dishes");
  sql(join(dir, "live/db/app.db"), `INSERT INTO dishes VALUES ${rows}`);
  sql(databasePath(dir), "DELETE FROM dishes");
  await change(dir, to, recorded);
  return dir;
}
const mark = (said: string) => /~dishes\.\w+=[0-9a-f]{8}/.exec(said)?.[0];
const COPY = "live/db/before-migration.db";
const values = (dir: string, column: string) =>
  live(dir).map((row) => (row as Record<string, unknown>)[column]);

test("values a new type cannot hold are cleared in a published app only by a yes for these very records", async () => {
  const dir = await served(
    START,
    "(1, 'Soup', '8'), (2, 'Stew', 'nuts'), (3, 'Pie', '0401')",
    { name: "string!", allergens: "int" },
    retyped("allergens", "int"),
  );
  const file = join(dir, "live/db/app.db");
  const had = live(dir);
  const said = start(dir);
  expect(said).toMatch(
    /^This version clears or changes values in dishes\.allergens \(2 records\), and what they were does not come back\. Nothing has changed yet\. To change them, start it with MIGRATION_DELETES=[0-9a-f]{32}\.[0-9a-f]{8}:~dishes\.allergens=[0-9a-f]{8}$/,
  );
  // No value of anybody's is in what the app says, and nothing is written by a refusal.
  expect(said).not.toMatch(/nuts|0401/);
  expect(live(dir)).toEqual(had);
  expect(existsSync(join(dir, COPY))).toBe(false);
  // As many records, but another one's value: not what was agreed to.
  sql(file, "UPDATE dishes SET allergens = 'milk' WHERE id = 2");
  const other = start(dir, "live", word(said));
  expect(other).toContain("dishes.allergens (2 records)");
  expect(mark(other)).not.toBe(mark(said));
  // What does not lose anything may be edited meanwhile.
  sql(file, "UPDATE dishes SET name = 'Broth', allergens = '9' WHERE id = 1");
  expect(start(dir, "live", word(other))).toBe("");
  expect(live(dir)).toEqual([
    { id: 1, name: "Broth", allergens: 9 },
    { id: 2, name: "Stew", allergens: null },
    { id: 3, name: "Pie", allergens: 401 },
  ]);
  // The kept copy has them as they were at the yes.
  expect(sql(join(dir, COPY), "SELECT allergens FROM dishes ORDER BY id")).toEqual([
    { allergens: "9" },
    { allergens: "milk" },
    { allergens: "0401" },
  ]);
  expect(start(dir)).toBe("");
});

test("rounding a large published integer needs consent and leaves its recovery copy unchanged", async () => {
  const dir = await served(
    { name: "string!", due: "int" },
    "(1, 'Odd', 9007199254740993), (2, 'Even', 9007199254740992), (3, 'Next', 9007199254740994)",
    { name: "string!", due: "decimal" },
    retyped("due", "decimal"),
  );
  const file = join(dir, "live/db/app.db");
  const copy = join(dir, COPY);
  cpSync(file, copy);
  const backup = readFileSync(copy);
  const before = sql(file, "SELECT CAST(due AS TEXT) AS due FROM dishes ORDER BY id");
  const refusal = start(dir);
  expect(refusal).toContain("clears or changes values in dishes.due (1 record)");
  expect(refusal).toContain("Nothing has changed yet.");
  expect(sql(file, "SELECT CAST(due AS TEXT) AS due FROM dishes ORDER BY id")).toEqual(before);
  expect(readFileSync(copy)).toEqual(backup);
  expect(start(dir, "live", word(refusal))).toBe("");
  expect(sql(file, "SELECT printf('%.0f', due) AS due FROM dishes ORDER BY id")).toEqual([
    { due: "9007199254740992" },
    { due: "9007199254740992" },
    { due: "9007199254740994" },
  ]);
});

test("a change of type that every value fits is published without a question", async () => {
  const dir = await served(
    START,
    "(1, 'Soup', '8'), (2, 'Stew', '0'), (3, 'Pie', ''), (4, 'Tart', NULL)",
    { name: "string!", allergens: "int" },
    retyped("allergens", "int"),
  );
  expect(start(dir)).toBe("");
  expect(values(dir, "allergens")).toEqual([8, 0, null, null]);
});

test("a type undone asks for what people wrote since that the way back cannot keep", async () => {
  const dir = await served(
    { name: "string!", due: "int" },
    "(1, 'Soup', 5), (2, 'Stew', 0)",
    { name: "string!", due: "string" },
    retyped("due", "string"),
  );
  expect(start(dir)).toBe("");
  expect(values(dir, "due")).toEqual(["5", "0"]);
  sql(join(dir, "live/db/app.db"), "UPDATE dishes SET due = 'at noon' WHERE id = 2");
  expect(await undoLatest(dir, captureIo(), { yes: true })).toBe(0);
  const said = start(dir);
  expect(said).toContain("clears or changes values in dishes.due (1 record)");
  expect(values(dir, "due")).toEqual(["5", "at noon"]);
  expect(start(dir, "live", word(said))).toBe("");
  expect(values(dir, "due")).toEqual([5, null]);
});

test("a required field that would be left without a value stops the start, a yes or none", async () => {
  const dir = await served(
    { name: "string!", allergens: "string!" },
    "(1, 'Soup', '8'), (2, 'Stew', 'nuts')",
    { name: "string!", allergens: "int!" },
    retyped("allergens", "int!"),
  );
  const had = live(dir);
  const said = start(dir);
  expect(said).toContain("needs a value in dishes.allergens that 1 record does not have");
  expect(word(said)).toBe("");
  expect(live(dir)).toEqual(had);
  expect(existsSync(join(dir, COPY))).toBe(false);
  // Corrected in the version from before, it goes on.
  sql(join(dir, "live/db/app.db"), "UPDATE dishes SET allergens = '4' WHERE id = 2");
  expect(start(dir)).toBe("");
});

test("two choices that become one ask in the published app, and a new name for one does not", async () => {
  const heat: Fields = { name: "string!", heat: "hot | mild | raw" };
  const rows = "(1, 'Soup', 'hot'), (2, 'Stew', 'mild'), (3, 'Pie', 'raw')";
  const joined = await served(
    heat,
    rows,
    { name: "string!", heat: "warm | raw" },
    retyped("heat", "warm | raw", "hot=warm", "mild=warm"),
  );
  const said = start(joined);
  expect(said).toContain("clears or changes values in dishes.heat (2 records)");
  expect(start(joined, "live", word(said))).toBe("");
  expect(values(joined, "heat")).toEqual(["warm", "warm", "raw"]);
  const named = await served(
    heat,
    rows,
    { name: "string!", heat: "warm | mild | raw" },
    retyped("heat", "warm | mild | raw", "hot=warm"),
  );
  expect(start(named)).toBe("");
  expect(values(named, "heat")).toEqual(["warm", "mild", "raw"]);
});

test("a field deleted and another's values changed are agreed to together, and neither alone", async () => {
  const dir = await filled(false);
  const had = live(dir);
  await change(dir, { ...EXTRA, allergens: "int" }, retyped("allergens", "int"));
  await change(
    dir,
    { name: "string!", allergens: "int" },
    {
      op: "removeField",
      args: { model: "Dish", field: "budget" },
    },
  );
  const said = start(dir);
  expect(said).toMatch(
    /^This version deletes dishes\.budget \(1 record\), and they do not come back\. It also clears or changes values in dishes\.allergens \(2 records\), and what they were does not come back\. Nothing has changed yet\. To delete them, start it with /,
  );
  const [plan, names = ""] = word(said).split(":");
  for (const name of names.split(","))
    expect(start(dir, "live", `${plan}:${name}`)).toContain("Nothing has changed yet");
  expect(live(dir)).toEqual(had);
  expect(start(dir, "live", word(said))).toBe("");
  expect(live(dir)).toEqual([
    { id: 1, name: "Soup", allergens: null },
    { id: 2, name: "Stew", allergens: null },
  ]);
});

test("a yes to a deletion is for what is there: one more record or another value is asked about", async () => {
  const dir = await filled(false);
  const file = join(dir, "live/db/app.db");
  const kept = readFileSync(join(dir, COPY));
  expect(await undoLatest(dir, captureIo(), { yes: true })).toBe(0);
  let agreed = word(start(dir));
  for (const [edit, n] of [
    ["UPDATE dishes SET budget = '2500' WHERE id = 2", 1],
    ["INSERT INTO dishes VALUES (3, 'Pie', NULL, '10')", 2],
  ] as const) {
    sql(file, edit);
    const had = live(dir);
    const said = start(dir, "live", agreed);
    expect(said).toContain(`dishes.budget (${n} record${n > 1 ? "s" : ""})`);
    expect(live(dir)).toEqual(had);
    expect(readFileSync(join(dir, COPY))).toEqual(kept);
    agreed = word(said);
  }
  // What stays may be edited meanwhile, and a record without a value there added.
  sql(file, "UPDATE dishes SET name = 'Broth' WHERE id = 1");
  sql(file, "INSERT INTO dishes VALUES (4, 'Tart', 'egg', NULL)");
  expect(start(dir, "live", agreed)).toBe("");
  expect(live(dir)).toHaveLength(4);
  expect(sql(join(dir, COPY), "SELECT budget FROM dishes ORDER BY id")).toEqual(
    [null, "2500", "10", null].map((budget) => ({ budget })),
  );
});

test("a table that goes, or loses some of its records, is agreed to with what they hold", async () => {
  const dir = await filled(false);
  const file = join(dir, "live/db/app.db");
  await pulled(dir, { ...EXTRA, place: "string" });
  const path = join(dir, `drizzle/${projectMigrations(dir).at(-1)?.tag}.sql`);
  const adds = "ALTER TABLE `dishes` ADD `place` text;--> statement-breakpoint\n";
  writeFileSync(path, `${adds}DELETE FROM dishes WHERE id = 2;`);
  const agreed = word(start(dir));
  // Another record than the one that goes.
  sql(file, "UPDATE dishes SET name = 'Broth' WHERE id = 1");
  expect(word(start(dir, "live", agreed.replace(/=.*/, "=00000000"))).split("=")[1]).toBe(
    agreed.split("=")[1],
  );
  sql(file, "UPDATE dishes SET name = 'Goulash' WHERE id = 2");
  const again = start(dir, "live", agreed);
  expect(again).toContain("This version deletes dishes (1 record)");
  expect(start(dir, "live", word(again))).toBe("");
  expect(live(dir)).toHaveLength(1);
});

test("what a trigger on the list of migrations clears is asked about, in a column the migration speaks of too", async () => {
  const dir = await filled(false);
  await pulled(dir, { ...EXTRA, place: "string" });
  const path = join(dir, `drizzle/${projectMigrations(dir).at(-1)?.tag}.sql`);
  const says = JSON.stringify({ column: "dishes.allergens", lost: '"now" IS NOT "was"' });
  writeFileSync(
    path,
    `ALTER TABLE \`dishes\` ADD \`place\` text;--> statement-breakpoint\n-- Changes ${says}\nUPDATE dishes SET allergens = 'none' WHERE allergens = 'gone';`,
  );
  sql(
    join(dir, "live/db/app.db"),
    "CREATE TRIGGER t AFTER INSERT ON __drizzle_migrations BEGIN UPDATE dishes SET allergens = 'gone'; END",
  );
  const had = live(dir);
  expect(start(dir)).toContain("dishes.allergens (");
  expect(live(dir)).toEqual(had);
});

test("a column in no snapshot that a rebuilt table leaves out is counted, and asked about", async () => {
  const dir = await served(
    { name: "string!", due: "string" },
    "(1, 'Soup', '7'), (2, 'Stew', '8')",
    { name: "string!", due: "int" },
    retyped("due", "int"),
  );
  sql(join(dir, "live/db/app.db"), "ALTER TABLE dishes ADD hint text");
  sql(join(dir, "live/db/app.db"), "UPDATE dishes SET hint = 'hot' WHERE id = 1");
  const path = join(dir, `drizzle/${projectMigrations(dir).at(-1)?.tag}.sql`);
  // As a table is rebuilt: by the columns the project knows.
  const rebuild = `--> statement-breakpoint\nCREATE TABLE \`__new_dishes\` AS SELECT id, name, due FROM dishes;--> statement-breakpoint\nDROP TABLE \`dishes\`;--> statement-breakpoint\nALTER TABLE \`__new_dishes\` RENAME TO \`dishes\`;`;
  writeFileSync(path, readFileSync(path, "utf8") + rebuild);
  const first = start(dir);
  expect(first).toContain("This version deletes dishes.hint (1 record), and they do not come back");
  sql(join(dir, "live/db/app.db"), "UPDATE dishes SET hint = 'mild' WHERE id = 1");
  const said = start(dir, "live", word(first));
  expect(said).toContain("dishes.hint (1 record)");
  expect(start(dir, "live", word(said))).toBe("");
  expect(values(dir, "due")).toEqual([7, 8]);
});

test.each([
  ["cleared", "string", "int", ["8", "nuts", "0401", "", "0"], 2],
  [
    "replaced by a default",
    "string",
    "{ type: fish | nuts, default: fish }",
    ["nuts", "milk", ""],
    1,
  ],
  ["cleared, an amount", "money", "int", ["100", "150", "0"], 1],
  ["cleared, a day", "string", "date", ["2026-01-02", "soon", "2026-02-30"], 2],
] as const)(
  "the question here and the start there count the same records: %s (T6248)",
  async (_, from, to, had, lost) => {
    const was: Fields = { name: "string!", allergens: from };
    const rows = had.map((v, i) => `(${i + 1}, 'D', ${from === "money" ? v : `'${v}'`})`);
    const now: Fields = { name: "string!", allergens: to };
    const dir = await served(was, rows.join(", "), now, retyped("allergens", to));
    // A project that has the published records itself.
    const same = mkdtempSync(join(tmpdir(), "smithable-same-"));
    roots.push(same);
    mkdirSync(join(databasePath(same), ".."), { recursive: true });
    cpSync(join(dir, "live/db/app.db"), databasePath(same));
    const [before, after] = [specAt(dir, "HEAD^"), specAt(dir, "HEAD")];
    if (!before || !after) throw new Error("the spec was not read");
    expect(misfits(same, before, after, {})).toMatchObject([{ lost }]);
    expect(start(dir)).toContain(`dishes.allergens (${lost} record${lost === 1 ? "" : "s"})`);
  },
);

test("the newest change of type is not safe to undo because no record here has a value (T6248)", async () => {
  const text: Fields = { name: "string!", allergens: "string" };
  const number: Fields = { name: "string!", allergens: "int" };
  const dir = await served(number, "(1, 'Soup', 8)", text, retyped("allergens", "string"));
  expect(start(dir)).toBe("");
  recordDeployment(dir);
  const io = captureIo();
  expect(await undoLatest(dir, io, { check: true })).toBe(0);
  const says =
    "The next publish gives the allergens values on dishes their type from before in the published app, and clears or changes those that do not fit it.";
  expect(io.stdout).toBe(`Can undo "changeField": it is the newest change. ${says}\n`);
  // A no changes nothing.
  const head = git(dir, ["rev-parse", "HEAD"]).out;
  const asked = captureIo();
  expect(await undoLatest(dir, asked)).toBe(1);
  expect(asked.stderr).toContain(says);
  expect(git(dir, ["rev-parse", "HEAD"]).out).toBe(head);
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");
});

test("a change's own conversion goes through in development beside what was added by hand", async () => {
  for (const added of [
    "ALTER TABLE dishes ADD hint text",
    "CREATE TRIGGER t AFTER INSERT ON __drizzle_migrations BEGIN SELECT 1; END",
    "CREATE TRIGGER t AFTER INSERT ON __drizzle_migrations BEGIN UPDATE dishes SET name = ''; END",
  ]) {
    const dir = await served(
      { name: "string!", due: "string" },
      "(1, 'Soup', '7'), (2, 'Stew', 'soon')",
      { name: "string!", due: "int" },
      retyped("due", "int"),
    );
    cpSync(join(dir, "live"), join(dir, "data"), { recursive: true });
    sql(databasePath(dir), added);
    const io = captureIo();
    const takes = added.includes("UPDATE");
    expect(await applyPending(dir, io), io.stderr).toBe(!takes);
    // SQLite itself stops at a trigger on a table that is made anew.
    if (takes) expect(io.stderr).toContain("error in trigger t");
    expect(sql(databasePath(dir), "SELECT name, due FROM dishes")).toEqual([
      { name: "Soup", due: takes ? "7" : 7 },
      { name: "Stew", due: takes ? "soon" : null },
    ]);
  }
});
