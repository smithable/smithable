import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { OWN_TIMES, SIGN_IN_ROWS } from "@smithable/adapter-tanstack";
import { validateAuth, validateSpec } from "@smithable/core";
import { afterEach, expect, test } from "vitest";
import { databasePath, snapshotDatabase, snapshotRows } from "./database.js";
import { git } from "./git.js";
import { insertImport, prepareImport } from "./import.js";
import { syncMedia } from "./media-cache.js";
import type { Outcome } from "./op.js";
import { withProjectMutation } from "./project-mutation.js";
import { canRedo, redo } from "./redo.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import {
  numberedChanges,
  type UndoPreview,
  undoableChanges,
  undoChange,
  undoLatest,
  undoNumbers,
} from "./undo.js";

/** A project's history of spec texts (or files by name), each committed as a change, oldest first. */
function history(specs: (string | Record<string, string>)[]): { dir: string; shas: string[] } {
  const dir = mkdtempSync(join(tmpdir(), "smithable-undo-"));
  git(dir, ["init", "-q"]);
  git(dir, ["config", "user.email", "test@example.com"]);
  git(dir, ["config", "user.name", "Test"]);
  const write = (state: string | Record<string, string>) => {
    const files = typeof state === "string" ? { "smithable.yml": state } : state;
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  };
  write(specs[0] ?? "");
  // A project always has its auth file (validate.ts): the plan is checked with it.
  if (!existsSync(join(dir, "smithable.auth.yml")))
    writeFileSync(
      join(dir, "smithable.auth.yml"),
      "smithableAuth: 0.1\nsignIn:\n  providers: [email]\ndefaultAccess: shared\ndefaultRole: sales\nroles:\n  admin: all\n  sales:\n    pages: [customers]\n",
    );
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "smithable: start of history"]);
  const shas: string[] = [];
  specs.slice(1).forEach((state, i) => {
    write(state);
    git(dir, ["add", "-A"]);
    git(dir, [
      "commit",
      "-q",
      "-m",
      `smithable: Change ${i + 1}\n\nSmithable-Op: {"op":"editSpec","args":{}}\nSmithable-Snapshot: none\n`,
    ]);
    shas.push(git(dir, ["rev-parse", "HEAD"]).out);
  });
  return { dir, shas };
}

// Changes to parts far enough apart that git's revert applies cleanly (adjacent lines clash).
const base = `smithable: 0.1
app:
  name: Shop
  description: A shop.
models:
  Customer:
    description: Who buys.
    fields:
      name: string!
      email: email
      notes: text
  Product:
    description: What is sold.
    fields:
      title: string!
      price: money
      stock: int
pages:
  customers: { crud: Customer }
  products: { crud: Product }
`;
const withOrder = `${base}  Order:\n    fields: { total: money }\n`.replace(
  "pages:\n  customers: { crud: Customer }\n  products: { crud: Product }\n  Order:\n    fields: { total: money }\n",
  "  Order:\n    fields: { total: money }\npages:\n  customers: { crud: Customer }\n  products: { crud: Product }\n",
);
const withOrderPage = `${withOrder}  orders: { crud: Order }\n`;
const withPhone = base.replace(
  "      name: string!\n",
  "      name: string!\n      phone: string\n",
);

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function snapshotHistory() {
  const { dir } = history([{ "smithable.yml": base, ".gitignore": "data/\n" }, withPhone]);
  dirs.push(dir);
  const path = databasePath(dir);
  mkdirSync(dirname(path), { recursive: true });
  const sql = (text: string) => {
    const db = new DatabaseSync(path);
    try {
      db.exec(text);
    } finally {
      db.close();
    }
  };
  sql(`CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT);
       INSERT INTO customers VALUES (1, 'kept'), (2, 'deleted');
       CREATE TABLE "two""keys" (a TEXT, b INTEGER, PRIMARY KEY (a, b)) WITHOUT ROWID;
       INSERT INTO "two""keys" VALUES ('first', 1);`);
  snapshotDatabase(dir, "before");
  git(dir, ["commit", "--amend", "-qm", "smithable: Change 1\n\nSmithable-Snapshot: before"]);
  return { dir, path, sql, head: git(dir, ["rev-parse", "HEAD"]).out.trim() };
}

test("a yes to an undo is none once a record that would go holds another value", async () => {
  const { dir, sql, head } = snapshotHistory();
  sql("INSERT INTO customers VALUES (3, 'new')");
  let preview: UndoPreview | undefined;
  const onPreview = (value: UndoPreview) => {
    preview = value;
  };
  const io = captureIo();
  expect(await undoLatest(dir, io, { check: true, onPreview })).toBe(0);
  const { confirmation, warning } = preview as UndoPreview;
  expect(await undoLatest(dir, io, { check: true, onPreview })).toBe(0);
  expect(preview?.confirmation).toBe(confirmation);
  sql("UPDATE customers SET name = 'other' WHERE id = 3");
  expect(await undoLatest(dir, io, { confirmation, onPreview })).toBe(1);
  expect(preview?.warning).toBe(warning);
  expect(git(dir, ["rev-parse", "HEAD"]).out.trim()).toBe(head);
  expect(await undoLatest(dir, io, { confirmation: preview?.confirmation })).toBe(0);
});

test("what is held of an import's rows changes with an edit that leaves their times as they were", () => {
  const dir = tempDir("smithable-held-import-");
  const path = databasePath(dir);
  mkdirSync(dirname(path), { recursive: true });
  const sql = (text: string) => {
    const db = new DatabaseSync(path);
    db.exec(text);
    db.close();
  };
  sql("CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, created_at, updated_at)");
  snapshotDatabase(dir, "before");
  sql("INSERT INTO customers VALUES (1, 'imported', 5, 5), (2, 'entered', 6, 6)");
  const read = () =>
    snapshotRows(dir, "before", { table: "customers", at: 5 }, SIGN_IN_ROWS, undefined, OWN_TIMES);
  const first = read();
  expect(first.tables).toEqual([{ table: "customers", added: 1, changed: 0 }]);
  expect(read()).toEqual(first);
  sql("UPDATE customers SET name = 'edited' WHERE id = 1");
  expect(read().tables).toEqual(first.tables);
  expect(read().held).not.toBe(first.held);
});

test("latest undo previews new records by key and refuses without current confirmation", async () => {
  const { dir, path, sql, head } = snapshotHistory();
  sql(`DELETE FROM customers WHERE id = 2;
       INSERT INTO customers VALUES (3, 'new');
       INSERT INTO "two""keys" VALUES ('first', 2);
       CREATE TABLE orders (id INTEGER PRIMARY KEY);
       INSERT INTO orders VALUES (1), (2);`);
  let preview: UndoPreview | undefined;
  const onPreview = (value: UndoPreview) => {
    preview = value;
  };
  const io = captureIo();
  expect(await undoLatest(dir, io, { check: true, onPreview })).toBe(0);
  expect(preview).toMatchObject({
    change: head,
    added: 4,
    tables: [
      { table: "customers", added: 1 },
      { table: "orders", added: 2 },
      { table: 'two"keys', added: 1 },
    ],
  });
  const confirmation = preview?.confirmation;
  expect(confirmation).toBeTruthy();
  expect(io.stdout).toContain("Undo also drops 4 records");
  expect(await undoChange(dir, io, head, { yes: true, requirePreview: true })).toBe(1);
  sql("INSERT INTO customers VALUES (4, 'later')");
  expect(await undoLatest(dir, io, { confirmation, onPreview })).toBe(1);
  expect(preview?.added).toBe(5);
  expect(git(dir, ["rev-parse", "HEAD"]).out.trim()).toBe(head);
  expect(await undoLatest(dir, io, { confirmation: preview?.confirmation })).toBe(0);
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    expect(db.prepare("SELECT id FROM customers ORDER BY id").all()).toEqual([
      { id: 1 },
      { id: 2 },
    ]);
    expect(db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'orders'").get()).toBeUndefined();
  } finally {
    db.close();
  }
});

test("latest undo without added rows does not ask, and --yes accepts a reported loss", async () => {
  const initial = snapshotHistory();
  const io = captureIo();
  const undone: Outcome = {};
  expect(await undoLatest(initial.dir, io, { outcome: undone })).toBe(0);
  expect(io.stderr).toBe("");
  expect(undone).toEqual({ summary: "Undid: Change 1." });
  const later = snapshotHistory();
  later.sql("INSERT INTO customers VALUES (3, 'new')");
  const asked: Outcome = {};
  expect(await undoLatest(later.dir, io, { outcome: asked })).toBe(1);
  expect(io.stderr).toContain("Undo also drops 1 record");
  expect(asked).toEqual({
    needsConfirm: true,
    summary: "Undo also drops 1 record added since the snapshot (customers: 1).",
  });
  expect(await undoLatest(later.dir, io, { yes: true })).toBe(0);
});

test("latest undo counts records edited since, and says when a reshaped table hides them", async () => {
  const { dir, sql } = snapshotHistory();
  sql(`UPDATE customers SET name = 'renamed' WHERE id = 1;
       INSERT INTO customers VALUES (3, 'new');
       ALTER TABLE "two""keys" ADD COLUMN c TEXT;`);
  let preview: UndoPreview | undefined;
  const io = captureIo();
  expect(
    await undoLatest(dir, io, {
      check: true,
      onPreview: (value) => {
        preview = value;
      },
    }),
  ).toBe(0);
  expect(preview).toMatchObject({
    added: 1,
    changed: 1,
    tables: [{ table: "customers", added: 1, changed: 1 }],
    reshaped: ['two"keys'],
  });
  expect(io.stdout).toContain(
    "It puts back the earlier values of 1 record edited since (customers: 1).",
  );
  expect(io.stdout).toContain('Edits since to two"keys are undone too.');
  // Only a reshaped table (a field added): nothing to count, nothing asked.
  const reshaped = snapshotHistory();
  reshaped.sql("ALTER TABLE customers ADD COLUMN phone TEXT");
  const quiet = captureIo();
  expect(await undoLatest(reshaped.dir, quiet)).toBe(0);
  expect(quiet.stderr).toBe("");
});

test("what the change's own migration wrote is not taken for edits made since", async () => {
  const project = snapshotHistory();
  const { dir, sql } = project;
  const first = "CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT);";
  // A choice with another name, and a kind of record with another name, one record of it made here.
  const second = `UPDATE customers SET name = 'shipped' WHERE name = 'deleted';
--> statement-breakpoint
ALTER TABLE gifts RENAME TO donations;
--> statement-breakpoint
INSERT INTO donations VALUES (3);`;
  const listed = (text: string, when: number) =>
    `INSERT INTO __drizzle_migrations VALUES ('${createHash("sha256").update(text).digest("hex")}', ${when});`;
  sql(`CREATE TABLE gifts (id INTEGER PRIMARY KEY);
       INSERT INTO gifts VALUES (1), (2);
       CREATE TABLE __drizzle_migrations (hash TEXT NOT NULL, created_at NUMERIC);
       ${listed(first, 1)}`);
  snapshotDatabase(dir, "before");
  mkdirSync(join(dir, "drizzle/meta"), { recursive: true });
  writeFileSync(join(dir, "drizzle/0000_first.sql"), first);
  writeFileSync(join(dir, "drizzle/0001_second.sql"), second);
  writeFileSync(
    join(dir, "drizzle/meta/_journal.json"),
    JSON.stringify({ entries: [{ tag: "0000_first" }, { tag: "0001_second" }] }),
  );
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "--amend", "-qm", "smithable: Change 1\n\nSmithable-Snapshot: before"]);
  sql(`${second}\n${listed(second, 2)}`);
  const look = async () => {
    let preview: UndoPreview | undefined;
    const onPreview = (value: UndoPreview) => {
      preview = value;
    };
    expect(await undoLatest(dir, captureIo(), { check: true, onPreview })).toBe(0);
    return preview?.tables;
  };
  expect(await look()).toBeUndefined();
  sql("UPDATE customers SET name = 'edited' WHERE id = 1; INSERT INTO donations VALUES (4)");
  expect(await look()).toEqual([
    { table: "customers", added: 0, changed: 1 },
    { table: "donations", added: 1, changed: 0 },
  ]);
  // A migration that is not the project's cannot be run again: it is asked, as for any difference.
  sql("INSERT INTO __drizzle_migrations VALUES ('unknown', 3)");
  expect(await look()).toEqual([
    { table: "customers", added: 0, changed: 2 },
    { table: "donations", added: 4, changed: 0 },
  ]);
});

/** A project whose newest change imported two customers beside one there before. */
function importHistory(trailer = true) {
  const project = snapshotHistory();
  const { dir, sql } = project;
  const { ir } = validateSpec({ path: "smithable.yml", text: base });
  const { auth } = validateAuth({
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: none\n",
  });
  if (!ir || !auth) throw new Error("the fixture does not read");
  sql(`DROP TABLE customers;
       CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, email TEXT, notes TEXT,
         created_at INTEGER, updated_at INTEGER);
       INSERT INTO customers VALUES (1, 'kept', NULL, NULL, 5, 5);`);
  snapshotDatabase(dir, "before");
  const prepared = prepareImport(
    dir,
    {
      kind: "import-records",
      model: "Customer",
      source: { text: "name\nAcme\nNordvik\n" },
      map: {},
      dryRun: false,
    },
    ir,
  );
  expect(prepared.refusals).toEqual([]);
  insertImport(dir, prepared, ir, auth, null, 1000);
  const imported = trailer ? '\nSmithable-Imported: {"table":"customers","at":1000}' : "";
  git(dir, [
    "commit",
    "--amend",
    "-qm",
    `smithable: Import customers\n\nSmithable-Snapshot: before${imported}`,
  ]);
  return project;
}

test("undo straight after an import asks nothing, and takes its records back", async () => {
  const { dir, path } = importHistory();
  const io = captureIo();
  expect(await undoLatest(dir, io), io.stderr).toBe(0);
  expect(io.stderr).toBe("");
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    expect(db.prepare("SELECT name FROM customers").all()).toEqual([{ name: "kept" }]);
  } finally {
    db.close();
  }
});

test.each([
  {
    since: "a record added",
    text: "INSERT INTO customers VALUES (9, 'new', NULL, NULL, 2000, 2000)",
    says: "Undo also drops 1 record added since the snapshot (customers: 1).",
  },
  {
    since: "an imported record edited",
    text: "UPDATE customers SET name = 'Acme AB', updated_at = 2000 WHERE name = 'Acme'",
    says: "Undo also drops 1 record added since the snapshot (customers: 1).",
  },
  {
    since: "a record from before edited",
    text: "UPDATE customers SET name = 'renamed', updated_at = 2000 WHERE id = 1",
    says: "It puts back the earlier values of 1 record edited since (customers: 1).",
  },
])("undo of an import asks about $since since, and only that", async ({ text, says }) => {
  const { dir, sql } = importHistory();
  sql(text);
  const outcome: Outcome = {};
  expect(await undoLatest(dir, captureIo(), { outcome })).toBe(1);
  expect(outcome).toEqual({ needsConfirm: true, summary: says });
});

test("undo of an import that did not say which records are its own asks about them all", async () => {
  const { dir } = importHistory(false);
  const io = captureIo();
  expect(await undoLatest(dir, io)).toBe(1);
  expect(io.stderr).toContain("Undo also drops 2 records");
});

test("the changes that can be undone, newest first, without the start of history", () => {
  const { dir, shas } = history([base, withOrder, withOrderPage]);
  dirs.push(dir);
  expect(undoableChanges(dir).map((c) => c.sha)).toEqual([...shas].reverse());
});

test.each(["undo", "redo"] as const)(
  "%s selects from the history left by the preceding writer",
  async (command) => {
    const { dir, shas } = history([base, withPhone]);
    dirs.push(dir);
    if (command === "redo") expect(await undoLatest(dir, captureIo())).toBe(0);
    const held = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    let latest = "";
    const writer = withProjectMutation(dir, async () => {
      held.resolve();
      await finish.promise;
      writeFileSync(join(dir, "smithable.yml"), withOrder);
      expect(git(dir, ["add", "smithable.yml"]).ok).toBe(true);
      expect(git(dir, ["commit", "-qm", "smithable: Add orders"]).ok).toBe(true);
      latest = git(dir, ["rev-parse", "HEAD"]).out;
    });
    await held.promise;
    const io = captureIo();
    const result = command === "undo" ? undoLatest(dir, io) : redo(dir, io);
    finish.resolve();
    await writer;
    expect(await result).toBe(command === "undo" ? 0 : 1);
    if (command === "undo") {
      expect(git(dir, ["log", "-1", "--format=%B"]).out).toContain(
        `This reverts commit ${latest}.`,
      );
      expect(undoableChanges(dir).map((change) => change.sha)).toEqual(shas);
    } else {
      expect(io.stderr).toContain("There is nothing to redo");
      expect(git(dir, ["rev-parse", "HEAD"]).out).toBe(latest);
    }
  },
);

test("redo is not offered after undoing a change that recorded no operation", async () => {
  const { dir } = history([base, withPhone]);
  dirs.push(dir);
  git(dir, ["commit", "--amend", "-qm", "smithable: Change 1\n\nSmithable-Snapshot: none"]);
  expect(await undoLatest(dir, captureIo())).toBe(0);
  expect(canRedo(dir)).toBe(false);
  const io = captureIo();
  expect(await redo(dir, io)).toBe(1);
  expect(io.stderr).toContain("This change cannot be redone");
});

test("an earlier change a later one depends on is refused with the validator's words", async () => {
  const { dir, shas } = history([base, withOrder, withOrderPage]);
  dirs.push(dir);
  const io = captureIo();
  expect(await undoChange(dir, io, shas[0] ?? "", { check: true })).toBe(1);
  expect(io.stderr).toContain('Cannot undo "Change 1": later changes depend on it.');
  expect(io.stderr).toMatch(/Order/);
});

test("an earlier change nothing depends on is safe; one that drops a column says so", async () => {
  const { dir, shas } = history([
    base,
    withPhone,
    withPhone.replace("pages:", "  Order:\n    fields: { total: money }\npages:"),
  ]);
  dirs.push(dir);
  const io = captureIo();
  expect(await undoChange(dir, io, shas[0]?.slice(0, 8) ?? "", { check: true })).toBe(0);
  expect(io.stdout).toContain('Can undo "Change 1". It deletes the Customer.phone column');
  // Undone forward, the loss asks as any change's does.
  const outcome: Outcome = {};
  expect(await undoChange(dir, io, shas[0] ?? "", { outcome })).toBe(1);
  expect(io.stderr).toContain("Run again with --yes");
  expect(outcome.needsConfirm).toBe(true);
  expect(outcome.summary).toContain("phone");
  expect(outcome.summary).not.toContain("Run again");
});

test("a change a later one edited the same part of cannot be reverted, and nothing is changed", async () => {
  const { dir, shas } = history([
    base,
    base.replace("Shop", "Store"),
    base.replace("Shop", "Market"),
  ]);
  dirs.push(dir);
  const io = captureIo();
  expect(await undoChange(dir, io, shas[0] ?? "", { check: true })).toBe(1);
  expect(io.stderr).toContain("a later change edited the same part");
  expect(git(dir, ["status", "--porcelain"]).out.trim()).toBe("");
});

test("an id that is not a change is refused; the newest change is the plain undo's", async () => {
  const { dir, shas } = history([base, withOrder]);
  dirs.push(dir);
  const io = captureIo();
  expect(await undoChange(dir, io, "abcdef0", { check: true })).toBe(1);
  expect(io.stderr).toContain("No change abcdef0");
  const newest = captureIo();
  expect(await undoChange(dir, newest, shas[0] ?? "", { check: true })).toBe(0);
  expect(newest.stdout).toContain("it is the newest change");
});

test("a change to a companion file alone is undone too, and checked against the spec as it is", async () => {
  const auth = (sells: string, pages: string) => `smithableAuth: 0.1
signIn:
  providers: [email]
defaultAccess: shared
defaultRole: sales
roles:
  admin: all
  sales:
    description: ${sells}
    pages: [customers]
  support:
    description: Helps.
    pages: [products]
public:
  pages: [${pages}]
`;
  const { dir, shas } = history([
    { "smithable.yml": base, "smithable.auth.yml": auth("Sells.", "") },
    { "smithable.auth.yml": auth("Sells things.", "") },
    { "smithable.auth.yml": auth("Sells things.", "customers") },
  ]);
  dirs.push(dir);
  const io = captureIo();
  const code = await undoChange(dir, io, shas[0] ?? "", { check: true });
  expect(io.stderr).toBe("");
  expect(code).toBe(0);
  expect(io.stdout).toContain('Safe to undo "Change 1".');
});

test("changes are numbered in the order made, an undo too, and undone by their numbers", async () => {
  const { dir, shas } = history([
    base,
    withPhone,
    withOrder.replace("      name: string!\n", "      name: string!\n      phone: string\n"),
    withPhone,
  ]);
  dirs.push(dir);
  expect(numberedChanges(dir).map((c) => [c.number, c.sha])).toEqual(
    [1, 2, 3].map((n) => [n, shas[n - 1]]).reverse(),
  );
  const io = captureIo();
  expect(await undoNumbers(dir, io, "3")).toBe(0);
  const [undo] = numberedChanges(dir);
  expect(undo).toMatchObject({ number: 4, reverts: shas[2] });
  expect(git(dir, ["log", "-1", "--format=%s"]).out).toBe('Revert "smithable: Change 3"');
  const again = captureIo();
  expect(await undoNumbers(dir, again, "#3")).toBe(1);
  expect(again.stderr).toContain("#3 is undone already (by #4).");
  expect(await undoNumbers(dir, again, "4")).toBe(1);
  expect(again.stderr).toContain("#4 undid #3; redo takes it back.");
  expect(await undoNumbers(dir, again, "40")).toBe(1);
  expect(again.stderr).toContain("There is no change #40; the newest is #4.");
  expect(await undoNumbers(dir, again, "twelve")).toBe(2);
  // A range passes over the undone and the undo, and checks the rest newest first.
  const range = captureIo();
  expect(await undoNumbers(dir, range, "1..4", { check: true })).toBe(0);
  expect(range.stdout).toContain("#4 undid #3");
  expect(range.stdout).toContain("#3 is undone already (by #4).");
  expect(range.stdout).toContain('Safe to undo "Change 2": it is the newest change.');
});

test("a guarded picker undo refuses an intervening source edit and another newest change", async () => {
  const { undo } = await import("./undo.js");
  const { projectRevision } = await import("./project-revision.js");
  const { dir, shas } = history([base, withPhone, withOrder]);
  dirs.push(dir);
  const before = git(dir, ["rev-parse", "HEAD"]).out;
  const io = captureIo();
  expect(await undo(dir, io, { change: shas[0] ?? "", revision: projectRevision(dir) })).toBe(1);
  expect(git(dir, ["rev-parse", "HEAD"]).out).toBe(before);
  const revision = projectRevision(dir);
  writeFileSync(join(dir, "smithable.yml"), `${withOrder}\n# Someone else's edit\n`);
  expect(await undo(dir, io, { change: shas[1] ?? "", revision })).toBe(1);
  expect(git(dir, ["rev-parse", "HEAD"]).out).toBe(before);
});

test("a guarded picker undo returns its post-undo revision while holding the lock", async () => {
  const { undo } = await import("./undo.js");
  const { projectRevision } = await import("./project-revision.js");
  const { dir, shas } = history([base, withPhone]);
  dirs.push(dir);
  const io = captureIo();
  let returned: string | undefined;
  expect(
    await undo(dir, io, {
      change: shas[0] ?? "",
      revision: projectRevision(dir),
      onResult: (value) => {
        returned = value;
      },
    }),
  ).toBe(0);
  expect(returned).toBe(projectRevision(dir));
});

test("in a project whose .gitignore predates the picture cache, a stored picture's files do not stop Undo (T1697)", async () => {
  const asset = "m_01hz8k3q4r5s6t7v8w9x0y1z2a";
  const content = `smithableContent: 0.1\npages:\n  customers:\n    hero:\n      title: Roofs\n      image: { asset: ${asset}, alt: A roof, width: 1600, widths: [480] }\n`;
  // Made before 2026-11-24: the .gitignore says nothing of public/media.
  const { dir, shas } = history([
    { "smithable.yml": base, ".gitignore": "node_modules\n", "smithable.content.yml": content },
    withPhone,
  ]);
  dirs.push(dir);
  const sha = (text: string) => createHash("sha256").update(text).digest("hex");
  const files: Record<string, string> = { "w480.webp": "small", "w1600.webp": "large" };
  // The hosted workspace fetches the picture after the change, as Studio does.
  await syncMedia(dir, {
    record: async () => Object.fromEntries(Object.entries(files).map(([k, v]) => [k, sha(v)])),
    fetch: async (_, variant) => {
      const text = files[variant] ?? "";
      return { bytes: new TextEncoder().encode(text), sha256: sha(text) };
    },
  });
  expect(existsSync(join(dir, "public/media", asset, "w480.webp"))).toBe(true);
  const io = captureIo();
  expect(await undoChange(dir, io, shas[0] ?? "", { yes: true })).toBe(0);
  expect(io.stderr).not.toContain("Commit or discard");
  expect(git(dir, ["status", "--porcelain"]).out.trim()).toBe("");
});

test("the look picker's guarded undo asks, not drops, when records were added since (T2846)", async () => {
  const { undo } = await import("./undo.js");
  const { projectRevision } = await import("./project-revision.js");
  const { dir, sql } = snapshotHistory();
  sql("INSERT INTO customers VALUES (3, 'new')");
  const head = git(dir, ["rev-parse", "HEAD"]).out;
  let preview: UndoPreview | undefined;
  const io = captureIo();
  const guard = { change: head, revision: projectRevision(dir) };
  const flags = {
    requirePreview: true,
    onPreview: (value: UndoPreview) => {
      preview = value;
    },
  };
  expect(await undo(dir, io, guard, flags)).toBe(1);
  expect(preview).toMatchObject({ added: 1 });
  expect(git(dir, ["rev-parse", "HEAD"]).out).toBe(head);
});
