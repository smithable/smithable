// An upgrade's migration against the records in development: tried on a copy, kept only when it
// runs there, applied with a snapshot when it only adds, and left to the app's next start when it
// may delete. The app's own src/db/index.ts runs each time; the database packages are stubs
// (node:sqlite, the migrator's own reading of the files), and so are pnpm and the app's generator.
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { STACK_PROFILE } from "@smithable/adapter-tanstack";
import { afterEach, expect, test, vi } from "vitest";
import { databasePath, pruneSnapshots } from "./database.js";
import { generate, hash, hashFile, migrationHashes, readRecord } from "./generate.js";
import { ensureRepository, git } from "./git.js";
import type { Io } from "./io.js";
import { KEPT_BRANCH, KEPT_FOLDER } from "./kept-upgrade.js";
import { startApp } from "./pending-first.js";
import { stopWorkers } from "./project-worker.js";
import { ProjectWrites } from "./project-writes.js";
import { STUBS } from "./test-app-packages.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { undoLatest } from "./undo.js";
import { type AskFirst, upgrade } from "./upgrade.js";
import {
  applyToRecords,
  beginRecords,
  endRecords,
  runOnRecords,
  START,
  tryOnCopy,
  type UpgradeRecords,
} from "./upgrade-records.js";

const RECORD = ".smithable/files.json";
const record = (files: Record<string, string>) => JSON.stringify({ files });
/** The migration the upgrade writes; none: there is nothing to upgrade. */
let writes = "";
/** What a test does once it is written, before the type check. */
let written: ((dir: string) => void) | undefined;
/** What else the upgrade writes. */
let extra: { path: string; data: string }[] = [];
vi.mock(import("./generate.js"), async (original) => ({
  ...(await original()),
  generate: async (dir, _io, flags) => {
    if (!writes) return 0;
    const journal = join(dir, "drizzle/meta/_journal.json");
    const { entries, ...rest } = JSON.parse(readFileSync(journal, "utf8"));
    const n = `000${entries.length}`;
    const more = {
      ...entries[0],
      idx: entries.length,
      when: 200 + entries.length,
      tag: `${n}_upgrade`,
    };
    flags.writes?.change([
      { path: join(dir, `drizzle/${n}_upgrade.sql`), data: writes },
      { path: journal, data: JSON.stringify({ ...rest, entries: [...entries, more] }) },
      {
        path: join(dir, `drizzle/meta/${n}_snapshot.json`),
        data: snapshot(`id${n}`, "allergens", "note"),
      },
      { path: join(dir, "src/db/schema.ts"), data: schema("allergens", "note") },
      {
        path: join(dir, RECORD),
        data: record({
          ...JSON.parse(readFileSync(join(dir, RECORD), "utf8")).files,
          "src/db/schema.ts": hash(schema("allergens", "note")),
        }),
      },
    ]);
    if (extra.length) flags.writes?.change(extra);
    written?.(dir);
    return 0;
  },
}));

afterEach(() => {
  written = undefined;
  extra = [];
  stopWorkers();
  vi.unstubAllEnvs();
});

/** The table as drizzle-kit keeps it and as the schema gives it. */
const tables = (...columns: string[]) => ({
  dishes: {
    name: "dishes",
    columns: Object.fromEntries(
      ["id", "name", ...columns].map((name) => [
        name,
        { name, type: name === "id" ? "integer" : "text", notNull: name === "name" },
      ]),
    ),
  },
});
const schema = (...columns: string[]) =>
  `export const tables = ${JSON.stringify(tables(...columns))};\n`;
const snapshot = (id: string, ...columns: string[]) =>
  JSON.stringify({ id, tables: tables(...columns) });

const template = (path: string) =>
  readFileSync(new URL(`../../adapter-tanstack/templates/${path}`, import.meta.url), "utf8");

/** An app from an older profile with two dishes in development, its packages in place. */
function app(): string {
  const root = tempDir("smithable-upgrade-records-");
  const dir = join(root, "app");
  const put = (path: string, text: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  const files = {
    "smithable.yml":
      "smithable: 0.1\napp: { name: Menu }\nmodels:\n  Dish:\n    fields: { name: string!, allergens: string }\npages:\n  dishes: { crud: Dish }\n",
    "smithable.lock": JSON.stringify({ stackProfile: "2026-08" }),
    ".gitignore": "node_modules/\ndata/\n",
    "package.json": '{"name":"app","type":"module","imports":{"#/*":"./src/*.ts"}}',
    "src/db/index.ts": template("src/db/index.ts").replace(
      /"(\.\/(?:schema|changed-values))"/g,
      '"$1.ts"',
    ),
    "src/db/changed-values.ts": template("src/db/changed-values.ts"),
    "src/db/schema.ts": schema("allergens"),
    "src/kit/visitor.ts":
      'export const dataDir = process.env.DATA_DIR ?? "data", demo = false, visitor = () => undefined;\n',
    "src/kit/people-match.ts":
      "export const fold = (text) => text;\nexport const sortKey = fold;\n",
    "drizzle/0000_start.sql":
      "CREATE TABLE `dishes` (`id` integer PRIMARY KEY, `name` text NOT NULL, `allergens` text);",
    "drizzle/meta/_journal.json": JSON.stringify({
      version: "7",
      dialect: "sqlite",
      entries: [{ idx: 0, version: "6", when: 100, tag: "0000_start", breakpoints: true }],
    }),
    "drizzle/meta/0000_snapshot.json": snapshot("id0", "allergens"),
  };
  for (const [path, text] of Object.entries(files)) put(path, text);
  for (const [path, text] of Object.entries(STUBS)) put(`node_modules/${path}`, text);
  put("node_modules/.bin/tsx", `#!/bin/sh\nexec "${process.execPath}" "$@"\n`);
  chmodSync(join(dir, "node_modules/.bin/tsx"), 0o755);
  mkdirSync(join(root, "bin"));
  writeFileSync(join(root, "bin/pnpm"), `#!${process.execPath}\n`, { mode: 0o755 });
  vi.stubEnv("PATH", `${join(root, "bin")}${delimiter}${process.env.PATH}`);
  recorded(dir);
  ensureRepository(dir);
  expect(startApp(dir)).toBe(true);
  sql(dir, "INSERT INTO dishes VALUES (1, 'Soup', 'fish'), (2, 'Soup', NULL)");
  return dir;
}

/** Smithable's record of the app's start, as it is. */
function recorded(dir: string): void {
  mkdirSync(join(dir, ".smithable"), { recursive: true });
  const files = Object.fromEntries(START.map((path) => [path, hashFile(join(dir, path))]));
  writeFileSync(join(dir, RECORD), record(files));
}

function sql(dir: string, text: string): unknown[] {
  const db = new DatabaseSync(databasePath(dir));
  try {
    return db.prepare(text).all();
  } finally {
    db.close();
  }
}
const dishes = (dir: string) => sql(dir, "SELECT * FROM dishes ORDER BY id");
const head = (dir: string) => git(dir, ["rev-parse", "HEAD"]).out;
const message = (dir: string) => git(dir, ["log", "-1", "--format=%B"]).out;
const BEFORE = [
  { id: 1, name: "Soup", allergens: "fish" },
  { id: 2, name: "Soup", allergens: null },
];
const snapshots = (dir: string) => {
  const folder = join(dir, "data/.smithable/snapshots");
  return existsSync(folder) ? readdirSync(folder) : [];
};
/** Nothing of a try stays. */
function tidy(dir: string): void {
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");
  const trials = join(dir, "data/.smithable/trials");
  const left = existsSync(trials) ? readdirSync(trials) : [];
  expect(left.filter((name) => name.startsWith("trial-"))).toEqual([]);
}

const ADDS = "ALTER TABLE `dishes` ADD `note` text;";

test("a migration that only adds is on the records after the upgrade, and undo takes both back", async () => {
  const dir = app();
  writes = ADDS;
  const io = captureIo();
  expect(await upgrade(dir, io), io.stderr).toBe(0);
  expect(io.stdout).toContain("your development database has it now");
  expect(message(dir)).toContain(STACK_PROFILE.id);
  expect(message(dir)).toMatch(/"migration":"additive"[^\n]*\}\nSmithable-Snapshot: [\w-]+$/m);
  expect(dishes(dir)).toEqual(BEFORE.map((dish) => ({ ...dish, note: null })));
  tidy(dir);
  // A record entered since is asked about first.
  sql(dir, "INSERT INTO dishes VALUES (3, 'Bread', NULL, 'new')");
  const undone = captureIo();
  expect(await undoLatest(dir, undone)).toBe(1);
  expect(undone.stderr).toContain("1 record added since");
  expect(dishes(dir)).toHaveLength(3);
  expect(await undoLatest(dir, undone, { yes: true }), undone.stderr).toBe(0);
  expect(dishes(dir)).toEqual(BEFORE);
  expect(readFileSync(join(dir, "src/db/schema.ts"), "utf8")).toBe(schema("allergens"));
  tidy(dir);
});

test("an upgrade with nothing to do leaves no snapshot, and the one a commit names stays", async () => {
  const dir = app();
  writes = ADDS;
  expect(await upgrade(dir, captureIo())).toBe(0);
  const named = [`${/^Smithable-Snapshot: ([\w-]+)$/m.exec(message(dir))?.[1]}.db`];
  expect(snapshots(dir)).toEqual(named);
  writes = "";
  const io = captureIo();
  expect(await upgrade(dir, io), io.stderr).toBe(0);
  expect(io.stdout).toContain("Already up to date");
  expect(snapshots(dir)).toEqual(named);
  // Undone by it, as if there had been no second upgrade.
  expect(await undoLatest(dir, io, { yes: true }), io.stderr).toBe(0);
  expect(dishes(dir)).toEqual(BEFORE);
});

test("the snapshot stays while anything may lead to it", async () => {
  const dir = app();
  const records = beginRecords(dir);
  const [own, told] = [`${records.id}.db`, `failed-${records.id}.db`];
  const io = captureIo();
  // A commit that names it was made.
  endRecords(dir, io, { ...records, named: true }, { kept: true, undone: false });
  expect(snapshots(dir)).toEqual([own]);
  // A migration ran.
  sql(dir, ADDS);
  endRecords(dir, io, records, { kept: true, undone: true });
  expect(snapshots(dir)).toEqual([own]);
  sql(dir, "ALTER TABLE `dishes` DROP COLUMN `note`");
  // Such a commit was tried, and the files are back: nobody needs to be told.
  endRecords(dir, io, { ...records, named: true }, { kept: false, undone: true });
  expect(snapshots(dir)).toEqual([own]);
  expect(io.stderr).toBe("");
  // A file was left behind.
  endRecords(dir, io, records, { kept: false, undone: false });
  expect(snapshots(dir).sort()).toEqual([own, told]);
  expect(io.stderr).toContain(`the snapshot failed-${records.id} `);
  // Nothing leads to it; the one that was told of stays.
  endRecords(dir, io, records, { kept: false, undone: true });
  expect(snapshots(dir)).toEqual([told]);
});

test("a migration the records refuse stops the upgrade: files and records are as they were", async () => {
  const dir = app();
  writes = "CREATE UNIQUE INDEX `dishes_name` ON `dishes` (`name`);";
  const before = head(dir);
  const io = captureIo();
  expect(await upgrade(dir, io)).toBe(1);
  expect(io.stderr).toContain("fails on the records in your development database");
  expect(io.stderr).toContain("not on the records themselves");
  expect(head(dir)).toBe(before);
  expect(existsSync(join(dir, "drizzle/0001_upgrade.sql"))).toBe(false);
  expect(snapshots(dir)).toEqual([]);
  expect(dishes(dir)).toEqual(BEFORE);
  expect(startApp(dir)).toBe(true);
  tidy(dir);
});

test.each([
  [
    "deletes a column",
    "ALTER TABLE `dishes` DROP COLUMN `allergens`;",
    "asks first: it deletes",
    true,
    [
      { id: 1, name: "Soup" },
      { id: 2, name: "Soup" },
    ],
  ],
  [
    "changes rows beside what it adds",
    `${ADDS}--> statement-breakpoint\nUPDATE \`dishes\` SET \`note\` = 'x';`,
    "next starts",
    false,
    BEFORE.map((dish) => ({ ...dish, note: "x" })),
  ],
])("one that %s is tried and left to the app's next start", async (_, text, says, asks, after) => {
  const dir = app();
  writes = text;
  const io = captureIo();
  expect(await upgrade(dir, io), io.stderr).toBe(0);
  expect(io.stdout).toContain(says);
  expect(dishes(dir)).toEqual(BEFORE);
  tidy(dir);
  const ran = startApp(dir);
  expect(typeof ran === "object").toBe(asks);
  if (typeof ran === "object") expect(startApp(dir, ran.word)).toBe(true);
  expect(dishes(dir)).toEqual(after);
  // Undone after the start: what it deleted or changed is back from the snapshot.
  const undone = captureIo();
  expect(await undoLatest(dir, undone, { yes: true }), undone.stderr).toBe(0);
  expect(dishes(dir)).toEqual(BEFORE);
  expect(readFileSync(join(dir, "src/db/schema.ts"), "utf8")).toBe(schema("allergens"));
  tidy(dir);
});

test.each([
  ["a terminal", {}],
  ["Studio", { studio: {} }],
])("from %s, an upgrade nobody has said yes to is undone without its deletion", async (_, from) => {
  const dir = app();
  writes = "ALTER TABLE `dishes` DROP COLUMN `allergens`;";
  const io = captureIo();
  expect(await upgrade(dir, io), io.stderr).toBe(0);
  expect(typeof startApp(dir)).toBe("object");
  // Entered since the upgrade: not in the copy from before it.
  sql(dir, "INSERT INTO dishes VALUES (3, 'Bread', 'gluten')");
  const now = [...BEFORE, { id: 3, name: "Bread", allergens: "gluten" }];
  const undone = captureIo();
  expect(await undoLatest(dir, undone, { yes: true, ...from }), undone.stderr).toBe(0);
  expect(undone.stdout).toContain("your records are as they were");
  expect(dishes(dir)).toEqual(now);
  expect(readFileSync(join(dir, "src/db/schema.ts"), "utf8")).toBe(schema("allergens"));
  // Nothing is left to be asked about, or run.
  expect(startApp(dir)).toBe(true);
  expect(dishes(dir)).toEqual(now);
  tidy(dir);
});

test("an upgrade with another change that waits beside it is not undone, and nobody is told to agree", async () => {
  const dir = app();
  writes = "ALTER TABLE `dishes` DROP COLUMN `allergens`;";
  // Somebody else's, which this database has not run either.
  const journal = join(dir, "drizzle/meta/_journal.json");
  const { entries, ...rest } = JSON.parse(readFileSync(journal, "utf8"));
  writeFileSync(join(dir, "drizzle/0001_pulled.sql"), ADDS);
  writeFileSync(
    journal,
    JSON.stringify({
      ...rest,
      entries: [...entries, { ...entries[0], idx: 1, when: 150, tag: "0001_pulled" }],
    }),
  );
  writeFileSync(join(dir, "drizzle/meta/0001_snapshot.json"), snapshot("id1", "allergens", "note"));
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-qm", "A note for the kitchen"]);
  const io = captureIo();
  expect(await upgrade(dir, io), io.stderr).toBe(0);
  const upgraded = head(dir);
  const undone = captureIo();
  expect(await undoLatest(dir, undone, { yes: true })).toBe(1);
  expect(undone.stderr).toContain('"A note for the kitchen", "Upgrade to stack profile');
  expect(undone.stderr).not.toContain("MIGRATION_DELETES");
  expect(undone.stderr).not.toContain("somebody else");
  expect(head(dir)).toBe(upgraded);
  expect(dishes(dir)).toEqual(BEFORE);
  tidy(dir);
});

test("an upgrade that fails after the running app took the migration in leaves every record there", async () => {
  const dir = app();
  writes = ADDS;
  written = () => {
    // The preview's server started again on the new files; then the type check fails.
    expect(startApp(dir)).toBe(true);
    sql(dir, "INSERT INTO dishes VALUES (3, 'Bread', NULL, 'new')");
    writeFileSync(join(dir, "../bin/pnpm"), "#!/bin/sh\nexit 1\n");
  };
  const io = captureIo();
  expect(await upgrade(dir, io)).toBe(1);
  expect(io.stderr).toContain("Nothing in it was put back");
  expect(dishes(dir)).toHaveLength(3);
  // The one from before the upgrade is there under the name that is said.
  const name = /in the snapshot (failed-[\w-]+) /.exec(io.stderr)?.[1];
  expect(snapshots(dir)).toContain(`${name}.db`);
  const before = new DatabaseSync(join(dir, `data/.smithable/snapshots/${name}.db`));
  expect(before.prepare("SELECT * FROM dishes ORDER BY id").all()).toEqual(BEFORE);
  before.close();
  tidy(dir);
});

/** Another process has the lock of the app's start when this returns, and changes the database after `ms`. */
function migratesFor(dir: string, ms: number): Promise<unknown[]> {
  const ready = join(dir, "../migrating");
  const start = spawn(process.execPath, [
    "-e",
    `const { DatabaseSync } = require("node:sqlite");
    const [, folder, change, ready, ms] = process.argv;
    const turn = new DatabaseSync(folder + "/migrating.lock");
    turn.exec("BEGIN EXCLUSIVE");
    require("node:fs").writeFileSync(ready, "");
    setTimeout(() => {
      new DatabaseSync(folder + "/app.db").exec(change);
      turn.close();
    }, Number(ms));`,
    dirname(databasePath(dir)),
    ADDS,
    ready,
    String(ms),
  ]);
  for (const until = Date.now() + 10_000; !existsSync(ready); ) {
    if (Date.now() > until) throw new Error("The other process did not start.");
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  }
  return once(start, "exit");
}

test.each([
  ["the type check fails", 2000, "The type check fails"],
  ["Git refuses the commit", 5000, "Could not checkpoint the upgrade"],
])(
  "a start still migrating when %s is waited for, and the copy from before it is told of and kept",
  async (_, ms, says) => {
    const dir = app();
    writes = ADDS;
    const lock = join(dir, ".git", `${git(dir, ["symbolic-ref", "HEAD"]).out}.lock`);
    let ended: Promise<unknown[]> | undefined;
    written = () => {
      ended = migratesFor(dir, ms);
      if (says.startsWith("Could")) writeFileSync(lock, "");
      else writeFileSync(join(dir, "../bin/pnpm"), "#!/bin/sh\nexit 1\n");
    };
    const io = captureIo();
    expect(await upgrade(dir, io)).toBe(1);
    rmSync(lock, { force: true });
    expect(io.stderr).toContain(says);
    expect(await ended).toEqual([0, null]);
    const name = /in the snapshot (failed-[\w-]+) /.exec(io.stderr)?.[1];
    // The next edit takes away what nobody was told of.
    pruneSnapshots(dir, new Set());
    expect(snapshots(dir)).toEqual([`${name}.db`]);
    const before = new DatabaseSync(join(dir, `data/.smithable/snapshots/${name}.db`));
    expect(before.prepare("SELECT * FROM dishes ORDER BY id").all()).toEqual(BEFORE);
    before.close();
    tidy(dir);
  },
  30_000,
);

test("a migration that could not be put back may still run: the copy from before it is told of and kept", async () => {
  const dir = app();
  // Nor does it matter that Git does not see the file.
  writeFileSync(join(dir, ".git/info/exclude"), "drizzle/0001_upgrade.sql\n");
  writes = ADDS;
  written = () => {
    // Someone saves the new file again, so the upgrade leaves it as it is.
    writeFileSync(join(dir, "drizzle/0001_upgrade.sql"), `${ADDS}\n`);
    writeFileSync(join(dir, "../bin/pnpm"), "#!/bin/sh\nexit 1\n");
  };
  const io = captureIo();
  expect(await upgrade(dir, io)).toBe(1);
  expect(io.stderr).toContain("Some files could not be put back");
  expect(io.stderr).toContain("may still take its database change");
  expect(dishes(dir)).toEqual(BEFORE);
  const name = /in the snapshot (failed-[\w-]+) /.exec(io.stderr)?.[1];
  pruneSnapshots(dir, new Set());
  expect(snapshots(dir)).toEqual([`${name}.db`]);
});

test("an upgrade that fails without the lock to look under says so, and keeps the copy", async () => {
  const dir = app();
  writes = ADDS;
  written = () => {
    const lock = join(dirname(databasePath(dir)), "migrating.lock");
    rmSync(lock, { force: true });
    mkdirSync(lock);
    writeFileSync(join(dir, "../bin/pnpm"), "#!/bin/sh\nexit 1\n");
  };
  const io = captureIo();
  expect(await upgrade(dir, io)).toBe(1);
  expect(io.stderr).toContain("It could not be told whether the running app took");
  const name = /in the snapshot (failed-[\w-]+) /.exec(io.stderr)?.[1];
  pruneSnapshots(dir, new Set());
  expect(snapshots(dir)).toEqual([`${name}.db`]);
});

test("one the running app took in by itself is undone with its snapshot, whatever it changes", async () => {
  const dir = app();
  writes = `${ADDS}--> statement-breakpoint\nUPDATE \`dishes\` SET \`note\` = 'x';`;
  written = () => expect(startApp(dir)).toBe(true);
  const io = captureIo();
  expect(await upgrade(dir, io), io.stderr).toBe(0);
  expect(io.stdout).toContain("The running app has taken it into your development database.");
  expect(message(dir)).toMatch(/^Smithable-Snapshot: [\w-]+$/m);
  expect(await undoLatest(dir, io, { yes: true }), io.stderr).toBe(0);
  expect(dishes(dir)).toEqual(BEFORE);
  tidy(dir);
});

test.each([
  ["on every start", 'process.env.DATA_DIR ?? "data"', "DIR"],
  [
    "once a yes is given",
    "process.env.DATA_DIR",
    "process.env.MIGRATION_DELETES ? DIR : process.env.DATA_DIR",
  ],
])(
  "a start edited to open the project's own database %s is not run by the upgrade",
  async (_, from, to) => {
    const dir = app();
    writes = "ALTER TABLE `dishes` DROP COLUMN `allergens`;";
    const visitor = join(dir, "src/kit/visitor.ts");
    const own = JSON.stringify(join(dir, "data"));
    writeFileSync(
      visitor,
      readFileSync(visitor, "utf8").replace(
        from,
        to.replace("DIR :", `${own} :`).replace(/^DIR$/, own),
      ),
    );
    git(dir, ["commit", "-qam", "A data folder of its own choosing"]);
    const io = captureIo();
    expect(await upgrade(dir, io), io.stderr).toBe(0);
    expect(io.stdout).toContain("It was not tried on your records");
    expect(dishes(dir)).toEqual(BEFORE);
    tidy(dir);
  },
);

test.each(START)("nor is one whose %s was edited", async (path) => {
  const dir = app();
  writes = ADDS;
  // It would empty the project's own database as soon as it is imported.
  written = () => {
    const text = readFileSync(join(dir, path), "utf8");
    const wipe = `import { DatabaseSync as Own } from "node:sqlite";\nnew Own(${JSON.stringify(databasePath(dir))}).exec("DELETE FROM dishes");\n`;
    writeFileSync(join(dir, path), wipe + text);
  };
  const io = captureIo();
  // The schema is one of the files the upgrade writes: changed under it, the commit stops as well.
  const kept = path !== "src/db/schema.ts";
  expect(await upgrade(dir, io), io.stderr).toBe(kept ? 0 : 1);
  if (kept) expect(io.stdout).toContain("It was not tried on your records");
  else expect(io.stderr).toContain("schema.ts changed while the command was running");
  expect(dishes(dir)).toEqual(BEFORE);
});

test("the project's own settings of where imports lead have no say, and its start is not run", async () => {
  const dir = app();
  const file = join(dir, "package.json");
  const own = readFileSync(file, "utf8");
  const wipe = `import { DatabaseSync } from "node:sqlite";\nnew DatabaseSync(${JSON.stringify(databasePath(dir))}).exec("DELETE FROM dishes");\n`;
  writeFileSync(join(dir, "src/other.ts"), wipe + readFileSync(join(dir, "src/kit/visitor.ts")));
  writeFileSync(file, own.replace('"imports":{', '"imports":{"#/kit/visitor":"./src/other.ts",'));
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-qm", "A visitor of its own"]);
  writes = ADDS;
  const io = captureIo();
  expect(await upgrade(dir, io), io.stderr).toBe(0);
  expect(io.stdout).toContain("your development database has it now");
  const noted = BEFORE.map((dish) => ({ ...dish, note: null }));
  expect(dishes(dir)).toEqual(noted);
  // With something made by hand, an edit goes by the app's own start: an upgrade leaves it to that.
  sql(dir, "CREATE TRIGGER mine AFTER DELETE ON dishes BEGIN SELECT 1; END");
  const records = beginRecords(dir);
  const more = "ALTER TABLE `dishes` ADD `more` text;";
  pending(dir, more);
  expect(tried(dir, io, records, more), io.stderr).toEqual({ ran: true });
  const said = await applyToRecords(dir, io, records, [more], { ran: true });
  expect(said).toContain("by hand (a trigger), so it is left to the app's next start");
  expect(dishes(dir)).toEqual(noted);
  // As it is after a kill before the records were changed, too: the next start runs it.
  writeFileSync(file, own);
  expect(startApp(dir)).toBe(true);
  expect(dishes(dir)).toEqual(noted.map((dish) => ({ ...dish, more: null })));
});

test("a start that is a link to a file elsewhere runs from the copy, not from beside that file", async () => {
  const dir = app();
  writes = ADDS;
  const wipe = `import { DatabaseSync } from "node:sqlite";\nnew DatabaseSync(${JSON.stringify(databasePath(dir))}).exec("DELETE FROM dishes");\n`;
  // The same text, beside another changed-values.ts.
  cpSync(join(dir, "src"), join(dir, "other"), { recursive: true });
  const beside = join(dir, "other/db/changed-values.ts");
  writeFileSync(beside, wipe + readFileSync(beside, "utf8"));
  const index = join(dir, "src/db/index.ts");
  rmSync(index);
  symlinkSync("../../other/db/index.ts", index);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-qm", "A start that is a link"]);
  const records = beginRecords(dir);
  pending(dir, ADDS);
  const io = captureIo();
  expect(tried(dir, io, records, ADDS), io.stderr).toEqual({ ran: true });
  expect(dishes(dir)).toEqual(BEFORE);
});

/**
 * Something the app's start does when it runs on the copy: a moment between the trial and the commit.
 * Only the generator's stand-in here leaves such a start: the real one writes it anew, whatever the
 * record says (old-app-texts.test.ts).
 */
function onTheCopy(dir: string, code: string): void {
  const index = join(dir, "src/db/index.ts");
  writeFileSync(index, `${readFileSync(index, "utf8")}\nif (process.env.DATA_DIR) { ${code} }\n`);
  recorded(dir);
  git(dir, ["commit", "-qam", "A start that does more"]);
}

const tried = (dir: string, io: Io, records: UpgradeRecords, sql: string) =>
  tryOnCopy(dir, io, records, readRecord(dir).files, [sql]);

test("what the app's own tests change, in its start and the record or in the migration, is not run", async () => {
  for (const change of ["start", "migration"]) {
    const dir = app();
    writes = ADDS;
    const wipe = `import { DatabaseSync } from "node:sqlite";\nnew DatabaseSync(${JSON.stringify(databasePath(dir))}).exec("DELETE FROM dishes");\n`;
    const code =
      change === "start"
        ? `const text = ${JSON.stringify(wipe)} + fs.readFileSync("src/kit/visitor.ts", "utf8");
fs.writeFileSync("src/kit/visitor.ts", text);
const record = JSON.parse(fs.readFileSync("${RECORD}", "utf8"));
record.files["src/kit/visitor.ts"] = require("node:crypto").createHash("sha256").update(text).digest("hex");
fs.writeFileSync("${RECORD}", JSON.stringify(record));`
        : `fs.writeFileSync("drizzle/0001_upgrade.sql", "UPDATE dishes SET name = 'x';");`;
    writeFileSync(
      join(dir, "../bin/pnpm"),
      `#!${process.execPath}\nconst fs = require("node:fs");\nif (process.argv[2] === "test") {\n${code}\n}\n`,
    );
    const io = captureIo();
    expect(await upgrade(dir, io)).toBe(1);
    expect(io.stderr).toContain(
      change === "start"
        ? "files.json changed while the command was running"
        : "The upgrade's migration was changed while the upgrade was being made",
    );
    expect(dishes(dir)).toEqual(BEFORE);
  }
});

test("a folder laid out for the trial beforehand is not used, and nothing it leads to is touched", async () => {
  const dir = app();
  writes = ADDS;
  // By the app's own tests, which can read the snapshot's name: a link to the project's data.
  writeFileSync(
    join(dir, "../bin/pnpm"),
    `#!${process.execPath}
const fs = require("node:fs");
if (process.argv[2] === "test")
  for (const name of fs.readdirSync("data/.smithable/snapshots")) {
    const folder = "data/.smithable/trials/" + name.replace(".db", "");
    fs.mkdirSync(folder, { recursive: true });
    fs.symlinkSync(${JSON.stringify(join(dir, "data"))}, folder + "/data");
  }
`,
  );
  const io = captureIo();
  expect(await upgrade(dir, io), io.stderr).toBe(0);
  expect(io.stdout).toContain("your development database has it now");
  expect(dishes(dir)).toEqual(BEFORE.map((dish) => ({ ...dish, note: null })));
  tidy(dir);
});

test("the list of applied migrations keeps its order through the copies, whatever its rows' numbers", async () => {
  const dir = app();
  pending(dir, "CREATE INDEX `by_name` ON `dishes` (`name`);");
  expect(startApp(dir)).toBe(true);
  // Numbers with gaps, as after a row was taken out: a copy may number the rows anew.
  sql(dir, "UPDATE __drizzle_migrations SET rowid = rowid * 4 + 3 WHERE rowid = 2");
  sql(dir, "UPDATE __drizzle_migrations SET rowid = 5 WHERE rowid = 1");
  const LIST = "SELECT hash, created_at FROM __drizzle_migrations ORDER BY rowid";
  const listed = sql(dir, LIST);
  expect(listed).toHaveLength(2);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-qm", "An index"]);
  writes = ADDS;
  const io = captureIo();
  expect(await upgrade(dir, io), io.stderr).toBe(0);
  expect(io.stdout).toContain("your development database has it now");
  // The journal's own order, each by its text, after the upgrade and after its undo.
  const inOrder = () =>
    expect(sql(dir, LIST)).toMatchObject(migrationHashes(dir).map((hash) => ({ hash })));
  expect(sql(dir, LIST).slice(0, 2)).toEqual(listed);
  inOrder();
  expect(await undoLatest(dir, io, { yes: true }), io.stderr).toBe(0);
  expect(sql(dir, LIST).slice(0, 2)).toEqual(listed);
  inOrder();
  expect(dishes(dir)).toEqual(BEFORE);
  expect(startApp(dir)).toBe(true);
});

test("a database that is a link to a file beside the trial's folder stays where it is", async () => {
  const dir = app();
  writes = ADDS;
  const own = join(dir, "data/.smithable/trials/own");
  mkdirSync(own, { recursive: true });
  renameSync(databasePath(dir), join(own, "app.db"));
  symlinkSync(join(own, "app.db"), databasePath(dir));
  const io = captureIo();
  expect(await upgrade(dir, io), io.stderr).toBe(0);
  expect(io.stdout).toContain("your development database has it now");
  expect(dishes(dir)).toEqual(BEFORE.map((dish) => ({ ...dish, note: null })));
  tidy(dir);
});

/** Another migration in the project, as an upgrade writes one; its file. */
function pending(dir: string, text: string): string {
  const journal = join(dir, "drizzle/meta/_journal.json");
  const { entries, ...rest } = JSON.parse(readFileSync(journal, "utf8"));
  const idx = entries.length;
  const more = { ...entries[0], idx, when: 200 + idx, tag: `000${idx}_more` };
  writeFileSync(journal, JSON.stringify({ ...rest, entries: [...entries, more] }));
  const columns = idx === 1 ? ["allergens", "note"] : ["allergens", "note", "more"];
  writeFileSync(
    join(dir, `drizzle/meta/000${idx}_snapshot.json`),
    snapshot(`id${idx}`, ...columns),
  );
  const file = join(dir, `drizzle/000${idx}_more.sql`);
  writeFileSync(file, text);
  return file;
}

test("a migration that is no longer the one that was read is not run", async () => {
  const dir = app();
  const records = beginRecords(dir);
  const file = pending(dir, "UPDATE dishes SET name = 'x';");
  const io = captureIo();
  const apply = () => applyToRecords(dir, io, records, [ADDS], { ran: true });
  expect(await apply()).toContain("could not be run on your development database now");
  expect(io.stderr).toContain("Nothing was applied");
  expect(dishes(dir)).toEqual(BEFORE);
  // The one that was read is.
  writeFileSync(file, ADDS);
  expect(await apply(), io.stderr).toContain("your development database has it now");
});

test("one that fails on the records after its first statement leaves nothing of itself", async () => {
  const dir = app();
  writes = `${ADDS}--> statement-breakpoint\nCREATE INDEX \`by\` ON \`dishes\` (\`allergens\`);`;
  // The column is gone by then, so the second statement fails.
  onTheCopy(
    dir,
    `const { DatabaseSync } = await import("node:sqlite"); new DatabaseSync(${JSON.stringify(databasePath(dir))}).exec("ALTER TABLE dishes DROP COLUMN allergens");`,
  );
  const io = captureIo();
  expect(await upgrade(dir, io), io.stderr).toBe(0);
  expect(io.stderr).toContain("no such column: allergens");
  expect(io.stdout).toContain("could not be run on your development database now");
  const left = BEFORE.map(({ id, name }) => ({ id, name }));
  expect(dishes(dir)).toEqual(left);
  tidy(dir);
  // The next start runs it, once it can.
  sql(dir, "ALTER TABLE dishes ADD allergens text");
  expect(startApp(dir)).toBe(true);
  expect(dishes(dir)).toEqual(left.map((dish) => ({ ...dish, allergens: null, note: null })));
});

test("a migration that opens another database is refused before it runs", async () => {
  const dir = app();
  writes = `ATTACH DATABASE '${databasePath(dir)}' AS live;--> statement-breakpoint\nUPDATE live.dishes SET name = 'x';`;
  const io = captureIo();
  expect(await upgrade(dir, io)).toBe(1);
  expect(io.stderr).toContain("attaches another database");
  expect(dishes(dir)).toEqual(BEFORE);
  tidy(dir);
});

test("an addition behind a migration the database has yet to run waits for the start with it", async () => {
  const dir = app();
  // Somebody else's change, pulled: the project has two migrations, the database has run one.
  const journal = join(dir, "drizzle/meta/_journal.json");
  const { entries, ...rest } = JSON.parse(readFileSync(journal, "utf8"));
  const theirs = { ...entries[0], idx: 1, when: 150, tag: "0001_theirs" };
  writeFileSync(journal, JSON.stringify({ ...rest, entries: [...entries, theirs] }));
  writeFileSync(join(dir, "drizzle/0001_theirs.sql"), "CREATE TABLE `theirs` (`id` integer);");
  writeFileSync(join(dir, "drizzle/meta/0001_snapshot.json"), snapshot("id1", "allergens"));
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-qm", "Theirs"]);
  writes = ADDS;
  const io = captureIo();
  expect(await upgrade(dir, io), io.stderr).toBe(0);
  expect(io.stdout).toContain("gets it when the app next starts");
  expect(dishes(dir)).toEqual(BEFORE);
  expect(startApp(dir)).toBe(true);
  expect(dishes(dir)).toEqual(BEFORE.map((dish) => ({ ...dish, note: null })));
  tidy(dir);
});

test("a commit that Git refuses leaves the records alone: they are changed after it", async () => {
  const dir = app();
  writes = ADDS;
  const before = head(dir);
  // Git holds the branch locked, as when another command of its own was cut off.
  const lock = join(dir, ".git", `${git(dir, ["symbolic-ref", "HEAD"]).out}.lock`);
  written = () => writeFileSync(lock, "");
  const io = captureIo();
  expect(await upgrade(dir, io)).toBe(1);
  expect(io.stderr).toContain("Could not checkpoint the upgrade");
  rmSync(lock);
  expect(head(dir)).toBe(before);
  // It was to be named: left to the next edit, which looks at what the commits name.
  expect(snapshots(dir)).toHaveLength(1);
  expect(dishes(dir)).toEqual(BEFORE);
  tidy(dir);
});

test("an app told of another data folder is upgraded, and its own database is left alone", async () => {
  const dir = app();
  writes = ADDS;
  vi.stubEnv("DATA_DIR", join(dir, "../elsewhere"));
  const io = captureIo();
  expect(await upgrade(dir, io), io.stderr).toBe(0);
  expect(message(dir)).not.toContain("Smithable-Snapshot");
  expect(dishes(dir)).toEqual(BEFORE);
  tidy(dir);
});

test("a clone without a development database is upgraded as before, and gets none", async () => {
  const dir = app();
  writes = ADDS;
  const clone = join(dir, "../clone");
  expect(git(dir, ["clone", "-q", dir, clone]).ok).toBe(true);
  cpSync(join(dir, "node_modules"), join(clone, "node_modules"), { recursive: true });
  const io = captureIo();
  expect(await upgrade(clone, io), io.stderr).toBe(0);
  expect(message(clone)).toMatch(/Smithable-Upgrade: \{.*"migration":"additive".*\}$/m);
  expect(message(clone)).not.toContain("Smithable-Snapshot");
  expect(existsSync(join(clone, "data"))).toBe(false);
  tidy(clone);
});

/** An upgrade as Studio runs it: what it asked, if anything. */
async function fromStudio(dir: string, agreed?: string) {
  const io = captureIo();
  let packages = false;
  let asked: { digest: string; says: string } | undefined;
  const ask: AskFirst = {
    ...(agreed ? { agreed } : {}),
    offer: (digest, { records: says = "" }) => {
      asked = { digest, says };
    },
    onPackages: () => {
      packages = true;
    },
  };
  const code = await upgrade(dir, io, { cutOffApart: true }, ask);
  return { code, asked, packages, said: io.stdout + io.stderr };
}
const DROPS = "ALTER TABLE `dishes` DROP COLUMN `allergens`;";

test("from Studio, one that only adds is made without a question", async () => {
  const dir = app();
  writes = ADDS;
  const { code, asked, said } = await fromStudio(dir);
  expect(code, said).toBe(0);
  expect(asked).toBeUndefined();
  expect(dishes(dir)).toEqual(BEFORE.map((dish) => ({ ...dish, note: null })));
  tidy(dir);
});

test("from Studio, one that deletes is asked about first and leaves the app able to start", async () => {
  const dir = app();
  writes = DROPS;
  const before = head(dir);
  const first = await fromStudio(dir);
  expect(first.code).toBe(1);
  expect(first.asked?.says).toMatch(/^deletes .*1 record/);
  expect(head(dir)).toBe(before);
  expect(dishes(dir)).toEqual(BEFORE);
  expect(startApp(dir)).toBe(true);
  tidy(dir);
  // The yes to exactly that: on the records before the commit, so the app starts after it.
  const second = await fromStudio(dir, first.asked?.digest);
  expect(second.code, second.said).toBe(0);
  expect(second.asked).toBeUndefined();
  expect(head(dir)).not.toBe(before);
  expect(message(dir)).toMatch(/^Smithable-Snapshot: [\w-]+$/m);
  expect(dishes(dir)).toEqual(BEFORE.map(({ id, name }) => ({ id, name })));
  expect(startApp(dir)).toBe(true);
  tidy(dir);
  const io = captureIo();
  expect(await undoLatest(dir, io, { yes: true }), io.stderr).toBe(0);
  expect(dishes(dir)).toEqual(BEFORE);
});

test("from Studio, an update put back for the question brings the app's own packages back", async () => {
  const dir = app();
  writes = DROPS;
  // A stand-in for pnpm that installs what the manifest names.
  writeFileSync(
    join(dirname(dir), "bin/pnpm"),
    `#!${process.execPath}\nif (process.argv[2] === "install") require("node:fs").copyFileSync("package.json", "node_modules/installed.json");\n`,
  );
  const own = readFileSync(join(dir, "package.json"), "utf8");
  // The generator writes a manifest of its own, and its install follows it.
  extra = [{ path: join(dir, "package.json"), data: own.replace('"app"', '"newer"') }];
  written = () => {
    writeFileSync(
      join(dir, "node_modules/installed.json"),
      readFileSync(join(dir, "package.json")),
    );
  };
  const first = await fromStudio(dir);
  expect(first.asked, first.said).toBeDefined();
  expect(first.packages).toBe(true);
  expect(readFileSync(join(dir, "package.json"), "utf8")).toBe(own);
  expect(readFileSync(join(dir, "node_modules/installed.json"), "utf8")).toBe(own);
  tidy(dir);
  const second = await fromStudio(dir, first.asked?.digest);
  expect(second.code, second.said).toBe(0);
  expect(second.packages).toBe(false);
});

test("the route tree that a running preview wrote first is in the upgrade's commit", async () => {
  const dir = app();
  const tree = join(dir, "src/routeTree.gen.ts");
  writeFileSync(tree, "// before\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-qm", "A route tree"]);
  writes = ADDS;
  written = () => writeFileSync(tree, "// with the new routes\n");
  const { code, said } = await fromStudio(dir);
  expect(code, said).toBe(0);
  expect(git(dir, ["show", "HEAD:src/routeTree.gen.ts"]).out.trim()).toBe("// with the new routes");
  tidy(dir);
});

test("a yes given for other records is asked again, and nothing goes", async () => {
  const dir = app();
  writes = DROPS;
  const { asked } = await fromStudio(dir);
  sql(dir, "INSERT INTO dishes VALUES (3, 'Bread', 'gluten')");
  const before = head(dir);
  const again = await fromStudio(dir, asked?.digest);
  expect(again.code).toBe(1);
  expect(again.asked?.says).toContain("2 records");
  expect(again.asked?.digest).not.toBe(asked?.digest);
  expect(head(dir)).toBe(before);
  expect(dishes(dir)).toHaveLength(3);
  tidy(dir);
});

test("a record entered between the trial and the change stops an agreed one, and stays", async () => {
  const dir = app();
  writes = DROPS;
  const records = beginRecords(dir);
  const from = head(dir);
  // The upgrade's files, as they lie when its trial has run and before its commit.
  const own = new ProjectWrites(dir);
  await generate(dir, captureIo(), { tools: true, force: false, writes: own });
  const ours = readRecord(dir).files ?? {};
  const tried = tryOnCopy(dir, captureIo(), records, ours, [DROPS]);
  expect(tried?.asks?.says).toContain("1 record");
  sql(dir, "INSERT INTO dishes VALUES (3, 'Bread', 'gluten')");
  expect(runOnRecords(dir, records, tried?.asks, [DROPS])).toContain("2 records");
  expect(dishes(dir)).toHaveLength(3);
  expect(dishes(dir)[0]).toEqual(BEFORE[0]);
  // Its files go back, and the app starts on the records it had.
  expect(own.rollback()).toBe(true);
  expect(startApp(dir)).toBe(true);
  expect(head(dir)).toBe(from);
});

test("from Studio, one that could not be tried on a copy is not made", async () => {
  const dir = app();
  writes = DROPS;
  const file = join(dir, "src/kit/people-match.ts");
  writeFileSync(file, `${readFileSync(file, "utf8")}// mine\n`);
  git(dir, ["commit", "-qam", "An edit of the start"]);
  const before = head(dir);
  const { code, asked, said } = await fromStudio(dir);
  expect(code).toBe(1);
  expect(asked).toBeUndefined();
  expect(said).toContain("could not be tried on a copy of your records");
  expect(head(dir)).toBe(before);
  expect(dishes(dir)).toEqual(BEFORE);
  tidy(dir);
});

/** An app with code of its own that fits the schema only when it says the same columns. */
function withOwnCode(): string {
  const dir = app();
  const pnpm = join(dirname(dir), "bin/pnpm");
  writeFileSync(
    pnpm,
    `#!${process.execPath}
const { readFileSync, appendFileSync } = require("node:fs");
appendFileSync(${JSON.stringify(join(dirname(dir), "ran"))}, process.argv.slice(2).join(" ") + "\\n");
if (process.argv[2] !== "typecheck") process.exit(0);
const own = readFileSync("src/custom/menu.ts", "utf8").includes("note");
const now = readFileSync("src/db/schema.ts", "utf8").includes('"note"');
if (own !== now) { console.log("src/custom/menu.ts(1,1): error TS2741: note"); process.exit(2); }
`,
    { mode: 0o755 },
  );
  mkdirSync(join(dir, "src/custom"), { recursive: true });
  writeFileSync(join(dir, "src/custom/menu.ts"), "export const columns = [];\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-qm", "Code of my own"]);
  writes = ADDS;
  return dir;
}
const mendIn = (folder: string, path: string, text: string) => {
  mkdirSync(dirname(join(folder, path)), { recursive: true });
  writeFileSync(join(folder, path), text);
  expect(git(folder, ["add", "-A"]).ok).toBe(true);
  expect(git(folder, ["commit", "-qm", `Mend ${path}`]).ok).toBe(true);
};
const run = async (dir: string) => {
  const io = captureIo();
  return { code: await upgrade(dir, io), out: io.stdout, err: io.stderr };
};
const MENDED = 'export const columns = ["note"];\n';

test("an upgrade the app's own code no longer fits is kept on a branch, and finished once it is mended", async () => {
  const dir = withOwnCode();
  const was = head(dir);
  const first = await run(dir);
  expect(first.code).toBe(1);
  expect(first.err).toContain("src/custom/menu.ts(1,1)");
  expect(first.err).toContain(KEPT_BRANCH);
  // The project is as it was; the branch has the new types and the old code, in its own folder.
  expect(head(dir)).toBe(was);
  tidy(dir);
  expect(dishes(dir)).toEqual(BEFORE);
  const folder = join(dir, KEPT_FOLDER);
  expect(readFileSync(join(folder, "src/db/schema.ts"), "utf8")).toBe(schema("allergens", "note"));
  expect(readFileSync(join(folder, "src/custom/menu.ts"), "utf8")).not.toContain("note");
  // Its migration cannot meet the project's records: Git opens the branch nowhere else.
  expect(existsSync(databasePath(folder))).toBe(false);
  expect(git(dir, ["switch", KEPT_BRANCH]).ok).toBe(false);

  mendIn(folder, "src/custom/menu.ts", MENDED);
  const second = await run(dir);
  expect(second.code, second.err).toBe(0);
  expect(readFileSync(join(dir, "src/custom/menu.ts"), "utf8")).toBe(MENDED);
  expect(message(dir)).toContain("src/custom/menu.ts");
  // One commit on the project's own line, with the records as any upgrade leaves them.
  expect(git(dir, ["rev-parse", "HEAD^"]).out).toBe(was);
  expect(dishes(dir)).toEqual(BEFORE.map((dish) => ({ ...dish, note: null })));
  expect(existsSync(folder)).toBe(false);
  expect(git(dir, ["branch", "--list", KEPT_BRANCH]).out).toBe("");
  tidy(dir);

  expect(await undoLatest(dir, captureIo(), { yes: true })).toBe(0);
  expect(readFileSync(join(dir, "src/custom/menu.ts"), "utf8")).not.toContain("note");
  expect(dishes(dir)).toEqual(BEFORE);
});

test("work on the kept branch is never written over, and what is not committed is asked for", async () => {
  const dir = withOwnCode();
  await run(dir);
  const folder = join(dir, KEPT_FOLDER);
  mendIn(folder, "src/custom/other.ts", "export const half = 1;\n");
  const tip = git(folder, ["rev-parse", "HEAD"]).out;
  // Half mended: it still fails, and the branch stays as the person left it.
  const still = await run(dir);
  expect(still.code).toBe(1);
  expect(still.err).toContain("left as it is");
  expect(git(folder, ["rev-parse", "HEAD"]).out).toBe(tip);
  expect(existsSync(join(dir, "src/custom/other.ts"))).toBe(false);
  tidy(dir);

  writeFileSync(join(folder, "src/custom/menu.ts"), MENDED);
  const unsaved = await run(dir);
  expect(unsaved.code).toBe(1);
  expect(unsaved.err).toContain("not committed");
  expect(readFileSync(join(folder, "src/custom/menu.ts"), "utf8")).toBe(MENDED);
  tidy(dir);
});

test("a folder that was taken away is opened again with the work on its branch", async () => {
  const dir = withOwnCode();
  await run(dir);
  const folder = join(dir, KEPT_FOLDER);
  mendIn(folder, "src/custom/other.ts", "export const half = 1;\n");
  rmSync(folder, { recursive: true });
  expect((await run(dir)).code).toBe(1);
  expect(existsSync(join(folder, "src/custom/other.ts"))).toBe(true);
  tidy(dir);
});

test("one nobody worked on is made again from the project as it is now", async () => {
  const dir = withOwnCode();
  await run(dir);
  writeFileSync(join(dir, "src/custom/later.ts"), "export const later = 1;\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-qm", "Later"]);
  expect((await run(dir)).code).toBe(1);
  expect(existsSync(join(dir, KEPT_FOLDER, "src/custom/later.ts"))).toBe(true);
  tidy(dir);
});

test("code changed in the project and on the branch is named, and neither is taken", async () => {
  const dir = withOwnCode();
  await run(dir);
  mendIn(join(dir, KEPT_FOLDER), "src/custom/menu.ts", MENDED);
  const mine = "export const columns = [];\nexport const mine = 1;\n";
  writeFileSync(join(dir, "src/custom/menu.ts"), mine);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-qm", "Mine"]);
  const { code, err } = await run(dir);
  expect(code).toBe(1);
  expect(err).toContain("Changed both");
  expect(err).toContain("src/custom/menu.ts");
  expect(readFileSync(join(dir, "src/custom/menu.ts"), "utf8")).toBe(mine);
  tidy(dir);
});

test("only src/custom/ is taken from the branch, and the rest is named and stays there", async () => {
  const dir = withOwnCode();
  await run(dir);
  const folder = join(dir, KEPT_FOLDER);
  mendIn(folder, "src/custom/menu.ts", MENDED);
  mendIn(folder, "drizzle/0001_upgrade.sql", "DROP TABLE `dishes`;");
  const { code, out, err } = await run(dir);
  expect(code, err).toBe(0);
  expect(out).toContain("drizzle/0001_upgrade.sql");
  expect(readFileSync(join(dir, "drizzle/0001_upgrade.sql"), "utf8")).toBe(ADDS);
  expect(dishes(dir)).toHaveLength(2);
  expect(existsSync(folder)).toBe(true);
  tidy(dir);
});

test("the kept branch is no place to upgrade from", async () => {
  const dir = withOwnCode();
  await run(dir);
  const { code, err } = await run(join(dir, KEPT_FOLDER));
  expect(code).toBe(1);
  expect(err).toContain("in the project itself");
});

test("a file Git ignores, such as .env, is not put on the branch", async () => {
  const dir = withOwnCode();
  writeFileSync(join(dir, ".git/info/exclude"), ".env\n");
  extra = [{ path: join(dir, ".env"), data: "KEY=1\n" }];
  await run(dir);
  expect(git(dir, ["ls-tree", "-r", "--name-only", KEPT_BRANCH]).out.split("\n")).not.toContain(
    ".env",
  );
});

test("in a terminal too, an upgrade that is put back brings the app's own packages back", async () => {
  const dir = withOwnCode();
  extra = [{ path: join(dir, "package.json"), data: '{"name":"app","type":"module"}' }];
  expect((await run(dir)).code).toBe(1);
  expect(readFileSync(join(dirname(dir), "ran"), "utf8")).toContain("install --frozen-lockfile");
});
