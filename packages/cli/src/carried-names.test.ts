// What the kit keeps about a kind or a field, on a real database: a rename carries it along, and
// an upgrade carries what renames made before that left behind.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  NAMING_TABLES,
  renameColumnSql,
  renameModelInSnapshot,
  renameModelSql,
} from "@smithable/adapter-tanstack";
import { OWN_COLUMNS, type SpecIR, validateSpec } from "@smithable/core";
import { expect, test, vi } from "vitest";
import { leftBehind, leftNames, namesRecord } from "./carried-names.js";
import { migrationKind } from "./fixes.js";
import { ensureRepository, git } from "./git.js";
import { recordDeployment, releaseReview } from "./release-review.js";
import { tempDir } from "./test-dir.js";

const KIT = `
CREATE TABLE audit_log (id INTEGER PRIMARY KEY, action TEXT, model TEXT, record_id INTEGER, fields TEXT, details TEXT);
CREATE TABLE file_reviews (id INTEGER PRIMARY KEY, model TEXT, record_id INTEGER, field TEXT, file TEXT, state TEXT);
CREATE TABLE uploads (id INTEGER PRIMARY KEY, file TEXT, model TEXT, field TEXT);
CREATE TABLE outgoing_mail (id INTEGER PRIMARY KEY, model TEXT, record_id INTEGER);
CREATE TABLE mail_threads (id INTEGER PRIMARY KEY, model TEXT, record_id INTEGER);
CREATE TABLE sequences (key TEXT PRIMARY KEY, last INTEGER NOT NULL);`;

function database(tables: string): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec(KIT + tables);
  return db;
}

/** The schema as drizzle-kit keeps it, as far as a rename reads it; `trash`: the tables with one. */
function snapshot(db: DatabaseSync, trash: string[] = []): string {
  const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
  const tables = names.map(({ name }) => {
    const columns = db.prepare(`SELECT name FROM pragma_table_info('${name}')`).all();
    return [
      name,
      {
        name,
        columns: Object.fromEntries(columns.map((c) => [c.name, c])),
        indexes: trash.includes(String(name)) ? marksIndex(String(name)) : {},
      },
    ];
  });
  return JSON.stringify({ tables: Object.fromEntries(tables) });
}

const marksIndex = (table: string) => {
  const name = `${table}_deleted_with`;
  return { [name]: { name, columns: ["deleted_with"], isUnique: false } };
};

const rows = (db: DatabaseSync, sql: string) =>
  db
    .prepare(sql)
    .all()
    .map((r) => ({ ...r }));
const run = (db: DatabaseSync, sql: string[]) => {
  for (const s of sql) db.exec(s);
};

test("a renamed kind keeps its waiting files, uploads, mail, threads, numbers and history", () => {
  const db = database(`
CREATE TABLE items (id INTEGER PRIMARY KEY, updated_at INTEGER);
INSERT INTO file_reviews VALUES (1, 'Item', 7, 'photos', 'a.webp', 'pending'), (2, 'Other', 7, 'photos', 'b.webp', 'pending');
INSERT INTO uploads VALUES (1, 'a.webp', 'Item', 'photos');
INSERT INTO outgoing_mail VALUES (1, 'Item', 7), (2, NULL, NULL);
INSERT INTO mail_threads VALUES (1, 'Item', 7);
INSERT INTO sequences VALUES ('Item.number', 9), ('Item.number:u1', 4), ('Itemised.number', 2);
INSERT INTO audit_log VALUES
  (1, 'changed', 'Item', 7, '["photos"]', NULL),
  (2, 'merged', 'Buyer', 1, NULL, '{"moved":[{"model":"Item","key":"buyerId","ids":[7]},{"model":"Other","key":"buyerId","ids":[1]}],"trashed":[{"model":"Item","id":8}],"cleared":[]}');`);
  run(db, renameModelSql(snapshot(db), "Item", "Lot"));
  expect(rows(db, "SELECT id, model, state FROM file_reviews ORDER BY id")).toEqual([
    { id: 1, model: "Lot", state: "pending" },
    { id: 2, model: "Other", state: "pending" },
  ]);
  for (const table of ["uploads", "mail_threads"])
    expect(rows(db, `SELECT model FROM ${table}`), table).toEqual([{ model: "Lot" }]);
  expect(rows(db, "SELECT model FROM outgoing_mail ORDER BY id")).toEqual([
    { model: "Lot" },
    { model: null },
  ]);
  expect(rows(db, "SELECT key, last FROM sequences ORDER BY key")).toEqual([
    { key: "Itemised.number", last: 2 },
    { key: "Lot.number", last: 9 },
    { key: "Lot.number:u1", last: 4 },
  ]);
  const [changed, merged] = rows(db, "SELECT model, details FROM audit_log ORDER BY id");
  expect(changed?.model).toBe("Lot");
  expect(JSON.parse(String(merged?.details))).toEqual({
    moved: [
      { model: "Lot", key: "buyerId", ids: [7] },
      { model: "Other", key: "buyerId", ids: [1] },
    ],
    trashed: [{ model: "Lot", id: 8 }],
    cleared: [],
  });
});

test("what an earlier kind of the new name left is not taken for the renamed one's", () => {
  const db = database(`
CREATE TABLE items (id INTEGER PRIMARY KEY, updated_at INTEGER);
INSERT INTO file_reviews VALUES (1, 'Lot', 7, 'photos', 'old.webp', 'approved'), (2, 'Item', 7, 'photos', 'a.webp', 'pending');
INSERT INTO sequences VALUES ('Lot.number', 50), ('Item.number', 9);`);
  run(db, renameModelSql(snapshot(db), "Item", "Lot"));
  expect(rows(db, "SELECT file FROM file_reviews WHERE model = 'Lot'")).toEqual([
    { file: "a.webp" },
  ]);
  expect(rows(db, "SELECT last FROM sequences WHERE key = 'Lot.number'")).toEqual([{ last: 9 }]);
});

const TRASH = "id INTEGER PRIMARY KEY, deleted_at INTEGER, deleted_with TEXT, updated_at INTEGER";
const marksOf = (db: DatabaseSync, table: string) =>
  rows(db, `SELECT deleted_with FROM ${table} ORDER BY id`).map((r) => r.deleted_with);

test("what went to the trash with a record of a renamed kind still goes with it", () => {
  const db = database(`
CREATE TABLE items (${TRASH});
CREATE TABLE loans (${TRASH});
CREATE TABLE notes (id INTEGER PRIMARY KEY, deleted_with TEXT, updated_at INTEGER);
INSERT INTO items VALUES (1, 5, NULL, 1), (2, 5, 'Item:1', 1), (3, 5, 'Loan:4', 1);
INSERT INTO loans VALUES (1, 5, 'Item:1', 1), (2, NULL, NULL, 1), (3, 5, 'Itemised:1', 1), (4, 5, 'Lot:1', 1);
INSERT INTO notes VALUES (1, 'Item: the red one', 1);`);
  run(db, renameModelSql(snapshot(db, ["items", "loans"]), "Item", "Lot"));
  expect(marksOf(db, "lots")).toEqual([null, "Lot:1", "Loan:4"]);
  // One an earlier kind of the new name left is not this one's.
  expect(marksOf(db, "loans")).toEqual(["Lot:1", null, "Itemised:1", "Lot (removed):1"]);
  // A field of the owner's own is left as it is.
  expect(marksOf(db, "notes")).toEqual(["Item: the red one"]);
});

test("two kinds that change names keep each its own marks", () => {
  const db = database(`
CREATE TABLE items (${TRASH});
CREATE TABLE lots (${TRASH});
INSERT INTO items VALUES (1, 5, 'Lot:7', 1);
INSERT INTO lots VALUES (1, 5, 'Item:8', 1);`);
  let schema = snapshot(db, ["items", "lots"]);
  for (const [from, to] of [
    ["Item", "ItemPassing0"],
    ["Lot", "Item"],
    ["ItemPassing0", "Lot"],
  ] as const) {
    run(db, renameModelSql(schema, from, to));
    schema = renameModelInSnapshot(schema, from, to);
  }
  expect(marksOf(db, "lots")).toEqual(["Item:7"]);
  expect(marksOf(db, "items")).toEqual(["Lot:8"]);
});

test("a renamed field keeps its waiting files, uploads, numbers and history", () => {
  const db = database(`
CREATE TABLE items (id INTEGER PRIMARY KEY, photos TEXT, buyer_id INTEGER, updated_at INTEGER);
INSERT INTO file_reviews VALUES (1, 'Item', 7, 'photos', 'a.webp', 'pending'), (2, 'Other', 7, 'photos', 'b.webp', 'pending');
INSERT INTO uploads VALUES (1, 'a.webp', 'Item', 'photos');
INSERT INTO sequences VALUES ('Item.photos', 9), ('Item.photos:u1', 4), ('Item.photosTaken', 2), ('Item.pictures', 12);
INSERT INTO audit_log VALUES
  (1, 'changed', 'Item', 7, '["title","photos"]', NULL),
  (2, 'changed', 'Other', 7, '["photos"]', NULL),
  (3, 'merged', 'Item', 7, NULL, '{"moved":[{"model":"Item","key":"buyerId"}],"before":{"photos":["a"],"title":null},"after":{"photos":null}}');`);
  run(db, renameColumnSql(snapshot(db), "Item", "photos", "pictures"));
  expect(rows(db, "SELECT field FROM file_reviews ORDER BY id")).toEqual([
    { field: "pictures" },
    { field: "photos" },
  ]);
  expect(rows(db, "SELECT field FROM uploads")).toEqual([{ field: "pictures" }]);
  // Of two counters the one ahead, so no number is given twice.
  expect(rows(db, "SELECT key, last FROM sequences ORDER BY key")).toEqual([
    { key: "Item.photosTaken", last: 2 },
    { key: "Item.pictures", last: 12 },
    { key: "Item.pictures:u1", last: 4 },
  ]);
  expect(rows(db, "SELECT fields FROM audit_log WHERE id < 3 ORDER BY id")).toEqual([
    { fields: '["title","pictures"]' },
    { fields: '["photos"]' },
  ]);
  const details = () =>
    JSON.parse(String(rows(db, "SELECT details FROM audit_log WHERE id = 3")[0]?.details));
  expect(details()).toEqual({
    moved: [{ model: "Item", key: "buyerId" }],
    before: { pictures: ["a"], title: null },
    after: { pictures: null },
  });
  run(db, renameColumnSql(snapshot(db), "Item", "buyer", "client", true));
  expect(details().moved).toEqual([{ model: "Item", key: "clientId" }]);
});

/** An app whose migrations were made in turn: each one's SQL, and the schema it left. */
function project(steps: { sql: string; tables: Record<string, string[]> }[]): string {
  const dir = tempDir("carried-names-");
  mkdirSync(join(dir, "drizzle", "meta"), { recursive: true });
  const put = (path: string, data: string) => writeFileSync(join(dir, "drizzle", path), data);
  const kit = {
    audit_log: ["model", "fields", "details"],
    file_reviews: ["model", "field"],
  };
  steps.forEach(({ sql, tables }, i) => {
    put(`000${i}_m.sql`, sql);
    const all = Object.entries({ ...kit, ...tables }).map(([name, columns]) => [
      name,
      {
        name,
        columns: Object.fromEntries(columns.map((c) => [c, { name: c }])),
        indexes: columns.includes("deleted_with") ? marksIndex(name) : {},
      },
    ]);
    put(`meta/000${i}_snapshot.json`, JSON.stringify({ tables: Object.fromEntries(all) }));
  });
  const entries = steps.map((_, idx) => ({ idx, tag: `000${idx}_m` }));
  put("meta/_journal.json", JSON.stringify({ entries }));
  return dir;
}

function spec(models: string): SpecIR {
  const { ir, diagnostics } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1\napp: { name: Shop }\nmodels:\n${models}`,
  });
  if (!ir) throw new Error(JSON.stringify(diagnostics));
  return ir;
}
const LOT = spec("  Lot:\n    fields:\n      title: string!\n      pictures: pictures\n");

const START = { sql: "CREATE TABLE `items` (`id` integer);", tables: { items: ["id", "photos"] } };
const KIND = {
  sql: "ALTER TABLE `items` RENAME TO `lots`;--> statement-breakpoint\nUPDATE `audit_log` SET `model` = 'Lot' WHERE `model` = 'Item';",
  tables: { lots: ["id", "photos"] },
};
const FIELD = {
  sql: "ALTER TABLE `lots` RENAME COLUMN `photos` TO `pictures`;\n",
  tables: { lots: ["id", "pictures"] },
};

test("an upgrade carries what earlier renames of a kind and then its field left behind, once", () => {
  const dir = project([START, KIND, FIELD]);
  const { sql, names, unsure } = leftBehind(dir, LOT);
  expect(names).toEqual(["Lot (once Item)", "Lot.pictures (once photos)"]);
  expect(unsure).toEqual([]);
  const db = database(
    "CREATE TABLE lots (id INTEGER PRIMARY KEY, pictures TEXT, updated_at INTEGER);INSERT INTO file_reviews VALUES (1, 'Item', 7, 'photos', 'a.webp', 'pending');",
  );
  run(db, sql);
  expect(rows(db, "SELECT model, field, state FROM file_reviews")).toEqual([
    { model: "Lot", field: "pictures", state: "pending" },
  ]);
  // The build before runs on it as well: it looks the rows up by these names already.
  const joined = sql.join("\n--> statement-breakpoint\n");
  expect(migrationKind([joined], sql)).toBe("additive");
  expect(migrationKind([joined])).toBe("destructive");
  const after = project([START, KIND, FIELD, { sql: joined, tables: FIELD.tables }]);
  expect(leftBehind(after, LOT)).toEqual({ sql: [], names: [], unsure: [] });
});

test("an upgrade carries the marks a rename left that carried the rest, once", () => {
  const trash = ["id", "deleted_at", "deleted_with", "updated_at"];
  const [items, lots] = [
    { items: trash, loans: trash },
    { lots: trash, loans: trash },
  ];
  const start = { ...START, tables: items };
  // As a rename was written when it carried the kit's rows and no marks.
  const kind = {
    sql: KIND.sql.replace("UPDATE", "-- The rows the app keeps about it follow.\nUPDATE"),
    tables: lots,
  };
  const { sql, names, unsure } = leftBehind(project([start, kind]), LOT);
  expect([names, unsure]).toEqual([["Lot (once Item)"], []]);
  expect(sql.join()).not.toContain("`model`");
  const db = database(`
CREATE TABLE lots (${TRASH});
CREATE TABLE loans (${TRASH});
INSERT INTO loans VALUES (1, 5, 'Item:1', 1), (2, 5, 'Lot:2', 1);`);
  run(db, sql);
  expect(marksOf(db, "loans")).toEqual(["Lot:1", "Lot:2"]);
  const joined = sql.join("\n--> statement-breakpoint\n");
  expect(migrationKind([joined], sql)).toBe("additive");
  const none = { sql: [], names: [], unsure: [] };
  expect(leftBehind(project([start, kind, { sql: joined, tables: lots }]), LOT)).toEqual(none);
  // An upgrade that carried the rest and no marks has not done this.
  const older = {
    sql: "-- Rows kept under names from before earlier renames.\nSELECT 1;",
    tables: lots,
  };
  expect(leftBehind(project([start, kind, older]), LOT).sql).toEqual(sql);
  // Where no kind has a trash any more there are none; and a rename that carried them is done.
  const bare = { lots: ["id"], loans: ["id"] };
  expect(leftBehind(project([start, kind, { sql: "SELECT 1;", tables: bare }]), LOT)).toEqual(none);
  const now = renameModelSql(
    JSON.stringify({
      tables: {
        loans: { name: "loans", columns: { deleted_with: {} }, indexes: marksIndex("loans") },
      },
    }),
    "Item",
    "Lot",
  );
  const whole = { sql: [kind.sql, ...now].join("--> statement-breakpoint\n"), tables: lots };
  expect(leftBehind(project([start, whole]), LOT)).toEqual(none);
});

test("a kind renamed before its field was, and twice, ends under today's name", () => {
  const dir = project([
    START,
    {
      sql: "ALTER TABLE `items` RENAME COLUMN `photos` TO `pictures`;\n",
      tables: { items: ["id", "pictures"] },
    },
    {
      sql: "ALTER TABLE `items` RENAME TO `goods`;--> statement-breakpoint\nUPDATE `audit_log` SET `model` = 'Good' WHERE `model` = 'Item';",
      tables: { goods: ["id", "pictures"] },
    },
    {
      sql: "ALTER TABLE `goods` RENAME TO `lots`;--> statement-breakpoint\nUPDATE `audit_log` SET `model` = 'Lot' WHERE `model` = 'Good';",
      tables: { lots: ["id", "pictures"] },
    },
  ]);
  const { sql } = leftBehind(dir, LOT);
  const db = database(
    "INSERT INTO file_reviews VALUES (1, 'Item', 7, 'photos', 'a.webp', 'pending'), (2, 'Good', 8, 'pictures', 'b.webp', 'pending');",
  );
  run(db, sql);
  expect(rows(db, "SELECT model, field FROM file_reviews ORDER BY id")).toEqual([
    { model: "Lot", field: "pictures" },
    { model: "Lot", field: "pictures" },
  ]);
});

test("an old name that stands for something else again is left alone, and said", () => {
  const again = {
    sql: "CREATE TABLE `items` (`id` integer);",
    tables: { ...KIND.tables, items: ["id"] },
  };
  expect(leftBehind(project([START, KIND, again]), LOT)).toEqual({
    sql: [],
    names: [],
    unsure: ["Lot (once Item)"],
  });
  const field = {
    sql: "ALTER TABLE `lots` ADD `photos` text;",
    tables: { lots: ["id", "pictures", "photos"] },
  };
  expect(leftBehind(project([KIND, FIELD, field]), LOT).unsure).toEqual([
    "Lot.pictures (once photos)",
  ]);
});

test("an upgrade ends the links to records trashed or removed while the names were apart", () => {
  const tables = {
    sent_documents: ["id", "model", "record_id"],
    record_links: ["id", "kind", "document_id", "model", "record_id", "ended_at", "ended"],
  };
  const lots = ["id", "photos", "deleted_at", "updated_at"];
  const links = (columns: string[]) => {
    const { sql } = leftBehind(
      project([START, { sql: KIND.sql, tables: { ...tables, lots: columns } }]),
      LOT,
    );
    const db = database(`
CREATE TABLE lots (id INTEGER PRIMARY KEY, deleted_at INTEGER, updated_at INTEGER);
CREATE TABLE sent_documents (id INTEGER PRIMARY KEY, model TEXT NOT NULL, record_id INTEGER NOT NULL);
CREATE TABLE record_links (id INTEGER PRIMARY KEY, kind TEXT, document_id INTEGER REFERENCES sent_documents(id) ON DELETE CASCADE, model TEXT, record_id INTEGER, ended_at INTEGER, ended TEXT);
PRAGMA foreign_keys = OFF;
INSERT INTO lots VALUES (1, NULL, 1), (2, 5, 1);
INSERT INTO sent_documents VALUES (1, 'Item', 1), (2, 'Item', 2), (3, 'Item', 3), (4, 'Other', 3);
INSERT INTO record_links VALUES
  (1, 'view', 1, NULL, NULL, NULL, NULL), (2, 'view', 2, NULL, NULL, NULL, NULL),
  (3, 'view', 3, NULL, NULL, NULL, NULL), (4, 'view', 4, NULL, NULL, NULL, NULL),
  (5, 'pay', NULL, 'Item', 1, NULL, NULL), (6, 'pay', NULL, 'Item', 2, NULL, NULL),
  (7, 'pay', NULL, 'Item', 3, NULL, NULL), (8, 'pay', NULL, 'Other', 3, NULL, NULL),
  (9, 'view', 2, NULL, NULL, 7, 'withdrawn');`);
    run(db, sql);
    expect(rows(db, "SELECT * FROM pragma_foreign_key_check")).toEqual([]);
    expect(rows(db, "SELECT id FROM sent_documents ORDER BY id").map((r) => r.id)).toEqual([
      1, 2, 4,
    ]);
    // In milliseconds, as the app writes a time.
    const ended = rows(db, "SELECT ended_at FROM record_links WHERE ended = 'trashed'");
    for (const { ended_at } of ended)
      expect(Math.abs(Number(ended_at) - Date.now())).toBeLessThan(60_000);
    return rows(db, "SELECT id, ended FROM record_links ORDER BY id").map((r) => [r.id, r.ended]);
  };
  expect(links(lots)).toEqual([
    [1, null],
    [2, "trashed"],
    [4, null],
    [5, null],
    [6, "trashed"],
    [8, null],
    [9, "withdrawn"],
  ]);
  // A kind without a trash: only what is gone.
  expect(links(["id", "updated_at"]).filter(([, ended]) => ended === "trashed")).toEqual([]);
});

test("a name renamed away and back is right already, and a missing file is not guessed about", () => {
  const back = {
    sql: "ALTER TABLE `lots` RENAME TO `items`;--> statement-breakpoint\nUPDATE `audit_log` SET `model` = 'Item' WHERE `model` = 'Lot';",
    tables: START.tables,
  };
  const { sql, unsure } = leftBehind(
    project([START, KIND, back]),
    spec("  Item:\n    fields:\n      title: string!\n"),
  );
  expect(unsure).toEqual([]);
  // What was written while it was a lot.
  expect(sql.join()).toContain("SET `model` = 'Item' WHERE `model` = 'Lot'");
  expect(sql.join()).not.toContain("WHERE `model` = 'Item'");
  const dir = project([START, KIND, FIELD, { sql: "SELECT 1;", tables: FIELD.tables }]);
  rmSync(join(dir, "drizzle/meta/0002_snapshot.json"));
  expect(leftBehind(dir, LOT)).toEqual({
    sql: [],
    names: [],
    unsure: ["Lot (once Item)", "Lot.pictures (once photos)"],
  });
});

test("a rename that carried its rows leaves nothing for an upgrade", () => {
  const tables = { items: ["id", "photos", "updated_at"] };
  const before = JSON.stringify({
    tables: {
      items: { name: "items", columns: {}, indexes: {} },
      audit_log: { columns: { model: {} } },
    },
  });
  const sql = renameModelSql(before, "Item", "Lot").join("--> statement-breakpoint\n");
  expect(
    leftBehind(
      project([
        { ...START, tables },
        { sql, tables: KIND.tables },
      ]),
      LOT,
    ),
  ).toEqual({
    sql: [],
    names: [],
    unsure: [],
  });
});

test("the names an upgrade left are told to the owner afterwards, by later upgrades' records too", () => {
  const again = {
    sql: "CREATE TABLE `items` (`id` integer);",
    tables: { ...FIELD.tables, items: ["id"] },
  };
  const dir = project([START, KIND, FIELD, again]);
  ensureRepository(dir);
  const upgraded = (did: object) =>
    git(dir, [
      "commit",
      "--allow-empty",
      "-m",
      `smithable: Upgrade\n\nSmithable-Upgrade: ${JSON.stringify({ from: "1", to: "2", ...did })}`,
    ]);
  expect(leftNames(dir)).toEqual([]);
  upgraded(namesRecord({ names: [], unsure: [] }));
  expect(leftNames(dir)).toEqual([]);
  // The kind's old name stands for another now; its field's is known, and carried.
  const found = leftBehind(dir, LOT);
  expect(namesRecord(found)).toEqual({
    carried: ["Lot.pictures (once photos)"],
    left: ["Lot (once Item)"],
  });
  upgraded(namesRecord(found));
  expect(releaseReview(dir).leftNames).toEqual(["Lot (once Item)"]);
  // The next one no longer looks at them: what the last one left still is.
  upgraded(namesRecord({ names: [], unsure: [] }));
  expect(leftNames(dir)).toEqual(["Lot (once Item)"]);
});

test("the names an upgrade left are told until the app is published after it, hosted or not", () => {
  const app = () => {
    const dir = project([START, KIND]);
    // What a publish records of the app: its spec.
    writeFileSync(join(dir, "smithable.yml"), "smithable: 0.1\napp:\n  name: Lots\n");
    ensureRepository(dir);
    return dir;
  };
  const commit = (dir: string, message: string) => {
    expect(git(dir, ["commit", "--allow-empty", "-m", message]).ok).toBe(true);
    return git(dir, ["rev-parse", "HEAD"]).out.trim();
  };
  const upgrade = `smithable: Upgrade\n\nSmithable-Upgrade: ${JSON.stringify({ left: ["Lot (once Item)"] })}`;
  const told = (dir: string, hosted = false) => releaseReview(dir, { hosted }).leftNames;
  // Published from here: the record says when.
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() - 60_000 });
  try {
    const dir = app();
    recordDeployment(dir);
    vi.useRealTimers();
    commit(dir, upgrade);
    expect(told(dir)).toEqual(["Lot (once Item)"]);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 60_000 });
    recordDeployment(dir);
    expect(told(dir)).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
  // Hosted: the service says which version was reviewed and whether that one is live.
  const dir = app();
  const before = git(dir, ["rev-parse", "HEAD"]).out.trim();
  const upgraded = commit(dir, upgrade);
  const says = (reviewed: string | null, production: string) => {
    mkdirSync(join(dir, "data/.smithable"), { recursive: true });
    const release = {
      url: "https://smithable.example/release",
      reviewed,
      staging: "confirmed",
      production,
    };
    writeFileSync(join(dir, "data/.smithable/beta.json"), JSON.stringify({ release }));
    return told(dir, true);
  };
  expect(told(dir, true)).toEqual(["Lot (once Item)"]);
  expect(says(before, "live")).toEqual(["Lot (once Item)"]);
  expect(says(upgraded, "todo")).toEqual(["Lot (once Item)"]);
  expect(says(upgraded, "live")).toEqual([]);
  commit(dir, "Another change");
  expect(says(upgraded, "live")).toEqual([]);
});

test("an app with no migrations yet has nothing to carry", () => {
  expect(leftBehind(tempDir("carried-names-none-"), LOT)).toEqual({
    sql: [],
    names: [],
    unsure: [],
  });
});

test("every table of the kit that names a kind or a field is one a rename carries along", () => {
  const src = new URL("../../adapter-tanstack/src/", import.meta.url);
  const naming: Record<string, { field?: true }> = {};
  for (const file of readdirSync(src).filter((f) => /^[\w-]+\.ts$/.test(f)))
    for (const [, table, columns] of readFileSync(new URL(file, src), "utf8").matchAll(
      /sqliteTable\(\s*"(\w+)",\s*\{([\s\S]*?)\n\s*\}/g,
    ))
      if (/^\s*model: text\(/m.test(columns as string))
        naming[table as string] = /^\s*field: text\(/m.test(columns as string)
          ? { field: true }
          : {};
      // One that names a field alone could not be carried: which kind's is not said.
      else expect(columns, table).not.toMatch(/^\s*field: text\(/m);
  expect(naming).toEqual(NAMING_TABLES);
});

test("of the columns the app keeps on a record, only the mark of its group names a kind", () => {
  // A new one: does it hold a kind's or a field's name? Then a rename carries it, as the mark.
  expect(Object.values(OWN_COLUMNS).flatMap((part) => Object.keys(part))).toEqual([
    "ownerId",
    "deletedAt",
    "deletedBy",
    "deletedWith",
    "windowFrom",
    "windowUntil",
    "payHeldAt",
  ]);
});
