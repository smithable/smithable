// An upgrade's migration against the records in development: tried on a copy, kept only when it
// runs there, applied with a snapshot when it only adds, and left to the app's next start when it
// may delete. The app's own src/db/index.ts runs each time; the database packages are stubs
// (node:sqlite, the migrator's own reading of the files), and so are pnpm and the app's generator.
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { STACK_PROFILE } from "@smithable/adapter-tanstack";
import { afterEach, expect, test, vi } from "vitest";
import { databasePath } from "./database.js";
import { ensureRepository, git } from "./git.js";
import { recoverCutOff } from "./op-recovery.js";
import { startApp } from "./pending-first.js";
import { stopWorkers } from "./project-worker.js";
import { STUBS } from "./test-app-packages.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { undoLatest } from "./undo.js";
import { upgrade } from "./upgrade.js";
import { beginRecords } from "./upgrade-records.js";

/** The migration the upgrade writes. */
let writes = "";
/** What a test does once it is written, before the type check. */
let written: ((dir: string) => void) | undefined;
vi.mock(import("./generate.js"), async (original) => ({
  ...(await original()),
  generate: async (dir, _io, flags) => {
    const journal = join(dir, "drizzle/meta/_journal.json");
    const { entries, ...rest } = JSON.parse(readFileSync(journal, "utf8"));
    const n = `000${entries.length}`;
    const more = { ...entries[0], idx: entries.length, when: 200, tag: `${n}_upgrade` };
    flags.writes?.change([
      { path: join(dir, `drizzle/${n}_upgrade.sql`), data: writes },
      { path: journal, data: JSON.stringify({ ...rest, entries: [...entries, more] }) },
      {
        path: join(dir, `drizzle/meta/${n}_snapshot.json`),
        data: snapshot(`id${n}`, "allergens", "note"),
      },
      { path: join(dir, "src/db/schema.ts"), data: schema("allergens", "note") },
    ]);
    written?.(dir);
    return 0;
  },
}));

afterEach(() => {
  written = undefined;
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
    "src/kit/people-match.ts": "export const fold = (text) => text;\n",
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
  ensureRepository(dir);
  expect(startApp(dir)).toBe(true);
  sql(dir, "INSERT INTO dishes VALUES (1, 'Soup', 'fish'), (2, 'Soup', NULL)");
  return dir;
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
/** Nothing of a try stays: no copy to try on, and no marker of a change cut off. */
function tidy(dir: string): void {
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");
  expect(existsSync(join(dir, "data/.smithable/trials"))).toBe(false);
  expect(existsSync(join(dir, ".git/smithable-op-in-progress.json"))).toBe(false);
}

const ADDS = "ALTER TABLE `dishes` ADD `note` text;";

test("a migration that only adds is on the records after the upgrade, and undo takes both back", async () => {
  const dir = app();
  writes = ADDS;
  // From its first write a cut-off upgrade can be put back.
  written = () =>
    expect(readFileSync(join(dir, ".git/smithable-op-in-progress.json"), "utf8")).toContain(
      '"snapshot":true',
    );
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

test("a migration the records refuse stops the upgrade: files and records are as they were", async () => {
  const dir = app();
  writes = "CREATE UNIQUE INDEX `dishes_name` ON `dishes` (`name`);";
  const before = head(dir);
  const io = captureIo();
  expect(await upgrade(dir, io)).toBe(1);
  expect(io.stderr).toContain("fails on the records in your development database");
  expect(io.stderr).toContain("they are as they were");
  expect(head(dir)).toBe(before);
  expect(existsSync(join(dir, "drizzle/0001_upgrade.sql"))).toBe(false);
  expect(dishes(dir)).toEqual(BEFORE);
  expect(startApp(dir)).toBe(true);
  tidy(dir);
});

test.each([
  ["deletes a column", "ALTER TABLE `dishes` DROP COLUMN `allergens`;", "asks first: it deletes"],
  [
    "changes rows beside what it adds",
    `${ADDS}--> statement-breakpoint\nUPDATE \`dishes\` SET \`note\` = 'x';`,
    "next starts",
  ],
])("one that %s is tried and left to the app's next start", async (_, text, says) => {
  const dir = app();
  writes = text;
  const io = captureIo();
  expect(await upgrade(dir, io), io.stderr).toBe(0);
  expect(io.stdout).toContain(says);
  expect(dishes(dir)).toEqual(BEFORE);
  tidy(dir);
  const ran = startApp(dir);
  if (typeof ran === "object") {
    // What the start asks about is not run by an undo either.
    expect(await undoLatest(dir, io, { yes: true })).toBe(1);
    expect(dishes(dir)).toEqual(BEFORE);
    expect(startApp(dir, ran.word)).toBe(true);
  }
  expect(dishes(dir)).not.toEqual(BEFORE);
  // Undone after the start: what it deleted or changed is back from the snapshot.
  const undone = captureIo();
  expect(await undoLatest(dir, undone, { yes: true }), undone.stderr).toBe(0);
  expect(dishes(dir)).toEqual(BEFORE);
  expect(readFileSync(join(dir, "src/db/schema.ts"), "utf8")).toBe(schema("allergens"));
  tidy(dir);
});

test("an upgrade that fails after the running app took the migration in puts the records back", async () => {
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
  expect(io.stderr).toContain("as it was before the upgrade");
  expect(dishes(dir)).toEqual(BEFORE);
  // What was entered meanwhile is in the copy that is named.
  const copy = /kept in the copy (failed-[\w-]+)\./.exec(io.stderr)?.[1];
  const kept = new DatabaseSync(join(dir, `data/.smithable/snapshots/${copy}.db`));
  expect(kept.prepare("SELECT count(*) AS n FROM dishes").get()).toEqual({ n: 3 });
  kept.close();
  tidy(dir);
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

/** The app's start with a data folder of its own choosing. */
function always(dir: string, folder: string): void {
  const visitor = join(dir, "src/kit/visitor.ts");
  const text = readFileSync(visitor, "utf8").replace(
    'process.env.DATA_DIR ?? "data"',
    JSON.stringify(folder),
  );
  writeFileSync(visitor, text);
  git(dir, ["commit", "-qam", "A data folder of its own choosing"]);
}
const CHANGES = "UPDATE `dishes` SET `name` = 'x';";

test("a start that ignores DATA_DIR is tried on the copy all the same", async () => {
  const dir = app();
  writes = CHANGES;
  always(dir, "data");
  const io = captureIo();
  expect(await upgrade(dir, io), io.stderr).toBe(0);
  // Not put back: never changed.
  expect(io.stderr).not.toContain("as it was before");
  expect(io.stdout).toContain("gets it when the app next starts");
  expect(dishes(dir)).toEqual(BEFORE);
  tidy(dir);
});

test("one that names the database by its full path stops the upgrade, which puts it back", async () => {
  const dir = app();
  writes = CHANGES;
  always(dir, join(dir, "data"));
  const io = captureIo();
  expect(await upgrade(dir, io)).toBe(1);
  expect(io.stderr).toContain("did not open the copy");
  expect(dishes(dir)).toEqual(BEFORE);
  tidy(dir);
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

test("a commit that Git refuses puts the records back with the files", async () => {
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
  expect(dishes(dir)).toEqual(BEFORE);
  tidy(dir);
});

test("an upgrade that is killed after its migration ran is put back by the next change", () => {
  const dir = app();
  const { id } = beginRecords(dir);
  expect(id).toMatch(/^[\w-]+$/);
  sql(dir, ADDS);
  writeFileSync(join(dir, "drizzle/0001_upgrade.sql"), ADDS);
  expect(recoverCutOff(dir)).toContain("cut off");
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

test("a failure on the records themselves leaves them and the files as they were", async () => {
  const dir = app();
  writes = ADDS;
  // The copy takes it; the database itself does not, as with a disk that is full by then.
  const index = join(dir, "src/db/index.ts");
  const started = readFileSync(index, "utf8");
  writeFileSync(index, `if (!process.env.DATA_DIR) throw new Error("no room");\n${started}`);
  // Something made by hand: the app's own start applies it, not this process.
  sql(dir, "CREATE TRIGGER mine AFTER DELETE ON dishes BEGIN SELECT 1; END");
  git(dir, ["commit", "-qam", "An app that cannot start"]);
  const before = head(dir);
  const io = captureIo();
  expect(await upgrade(dir, io)).toBe(1);
  expect(io.stderr).toContain("Migrating the development database failed");
  expect(head(dir)).toBe(before);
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
