import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { tempDir } from "./test-dir.js";

test("expired upload cleanup cannot unlink while another connection holds the writer lock", async () => {
  const root = tempDir("receipt-cleanup-");
  const path = join(root, "app.db");
  const blob = join(root, "upload.txt");
  writeFileSync(blob, "original");
  const raw = new DatabaseSync(path);
  const blocker = new DatabaseSync(path);
  raw.exec(
    "PRAGMA journal_mode=WAL; PRAGMA busy_timeout=0; CREATE TABLE uploads(id INTEGER PRIMARY KEY, file TEXT, model TEXT, at INTEGER, attached INTEGER NOT NULL DEFAULT 0); INSERT INTO uploads(id,file,model,at) VALUES(1,'upload.txt','Document',0),(2,'Older/held.txt','Older',0)",
  );
  type Condition = { sql: string; args: (string | number)[] };
  const compare =
    (op: string) =>
    (column: string, value: string | number | Date | boolean): Condition => ({
      sql: `${column} ${op} ?`,
      args: [
        value instanceof Date
          ? value.getTime()
          : typeof value === "boolean"
            ? Number(value)
            : value,
      ],
    });
  const and = (...conditions: Condition[]): Condition => ({
    sql: conditions.map((c) => `(${c.sql})`).join(" AND "),
    args: conditions.flatMap((c) => c.args),
  });
  const db = {
    select: () => ({
      from: () => ({
        where: (c: Condition) => ({
          all: () => raw.prepare(`SELECT * FROM uploads WHERE ${c.sql}`).all(...c.args),
          get: () => raw.prepare(`SELECT * FROM uploads WHERE ${c.sql}`).get(...c.args),
        }),
      }),
    }),
    delete: () => ({
      where: (c: Condition) => ({
        run: () => raw.prepare(`DELETE FROM uploads WHERE ${c.sql}`).run(...c.args),
      }),
    }),
    transaction: (fn: (tx: unknown) => unknown, options?: { behavior: string }) => {
      raw.exec(options?.behavior === "immediate" ? "BEGIN IMMEDIATE" : "BEGIN");
      try {
        const result = fn(db);
        raw.exec("COMMIT");
        return result;
      } catch (error) {
        raw.exec("ROLLBACK");
        throw error;
      }
    },
  };
  const source = stripTypeScriptTypes(
    readFileSync(
      new URL("../../adapter-tanstack/templates/src/kit/receipts.server.ts", import.meta.url),
      "utf8",
    )
      .replace(/^import[\s\S]*?;\n/gm, "")
      .replace(/\bexport /g, "")
      .replace('await import("#/generated/uploads")', "{UPLOADS: injectedUploads}")
      .replace(/import\.meta\.env\.SSR/g, "false"),
  );
  // The orphan pass reads uploads/<model>/: one file old and unnamed by any receipt (gone with
  // the sweep), one old but kept by a record (stays), one too new to judge (stays).
  const uploadsRoot = join(root, "uploads");
  mkdirSync(join(uploadsRoot, "Document"), { recursive: true });
  mkdirSync(join(uploadsRoot, "Older"));
  writeFileSync(join(uploadsRoot, "Older", "held.txt"), "held");
  for (const [name, day] of [
    ["orphan.txt", 0.5],
    ["kept.txt", 0.5],
    ["fresh.txt", 1.5],
    ["renamed.txt", 0.5],
  ] as const) {
    writeFileSync(join(uploadsRoot, "Document", name), name);
    const at = new Date(day * 86400000);
    utimesSync(join(uploadsRoot, "Document", name), at, at);
  }
  const sweep = new Function(
    "db",
    "uploads",
    "eq",
    "gt",
    "lte",
    "and",
    "deleteFile",
    "injectedUploads",
    "readdirSync",
    "statSync",
    "join",
    "uploadsDir",
    `${source}; return sweepUploads;`,
  )(
    db,
    { id: "id", file: "file", at: "at", attached: "attached" },
    compare("="),
    compare(">"),
    compare("<="),
    and,
    (stored: { file: string }) =>
      unlinkSync(stored.file === "upload.txt" ? blob : join(uploadsRoot, stored.file)),
    {
      Document: {
        file: {
          data: {
            uses: (file: string) => {
              expect(() => blocker.exec("BEGIN IMMEDIATE")).toThrow(/locked/);
              return file === "Document/kept.txt";
            },
          },
        },
      },
      // Once called Document, or Older: its files are in the folders they were stored in.
      Paper: {
        file: {
          data: { uses: (file: string) => /^(Document\/renamed|Older\/held)\.txt$/.test(file) },
        },
      },
    },
    readdirSync,
    statSync,
    join,
    () => uploadsRoot,
  ) as (now: number) => Promise<number>;
  try {
    blocker.exec("BEGIN IMMEDIATE");
    await expect(sweep(2 * 86400000)).rejects.toThrow(/locked/);
    expect(existsSync(blob)).toBe(true);
    expect(raw.prepare("SELECT count(*) AS n FROM uploads").get()?.n).toBe(2);
    blocker.exec("ROLLBACK");
    // The expired receipt's file, and the old orphan; the kept and the fresh file stay.
    expect(await sweep(2 * 86400000)).toBe(2);
    expect(existsSync(blob)).toBe(false);
    expect(existsSync(join(uploadsRoot, "Document", "orphan.txt"))).toBe(false);
    expect(existsSync(join(uploadsRoot, "Document", "kept.txt"))).toBe(true);
    expect(existsSync(join(uploadsRoot, "Document", "fresh.txt"))).toBe(true);
    // A renamed kind's record still has these, one of them under a receipt from before.
    expect(existsSync(join(uploadsRoot, "Document", "renamed.txt"))).toBe(true);
    expect(existsSync(join(uploadsRoot, "Older", "held.txt"))).toBe(true);
    expect(raw.prepare("SELECT count(*) AS n FROM uploads").get()?.n).toBe(0);
  } finally {
    if (blocker.isTransaction) blocker.exec("ROLLBACK");
    blocker.close();
    raw.close();
  }
});

test("receipt creation fences cleanup and rejects a deduplicated file lost before registration", () => {
  const root = tempDir("receipt-registration-");
  const path = join(root, "app.db"),
    blob = join(root, "blob.txt");
  const raw = new DatabaseSync(path),
    other = new DatabaseSync(path);
  raw.exec("PRAGMA journal_mode=WAL;CREATE TABLE receipts(value TEXT)");
  const db = {
    transaction<T>(fn: () => T, options: { behavior: string }) {
      raw.exec(options.behavior === "immediate" ? "BEGIN IMMEDIATE" : "BEGIN");
      try {
        const result = fn();
        raw.exec("COMMIT");
        return result;
      } catch (error) {
        raw.exec("ROLLBACK");
        throw error;
      }
    },
    insert: () => ({
      values: (value: { file: string }) => ({
        run: () => raw.prepare("INSERT INTO receipts VALUES(?)").run(value.file),
      }),
    }),
  };
  const source = stripTypeScriptTypes(
    readFileSync(
      new URL("../../adapter-tanstack/templates/src/kit/receipts.server.ts", import.meta.url),
      "utf8",
    )
      .replace(/^import[\s\S]*?;\n/gm, "")
      .replace(/\bexport /g, "")
      .replace(/import\.meta\.env\.SSR/g, "false"),
  );
  const kit = new Function(
    "db",
    "uploads",
    "hasUpload",
    "BadInput",
    "w",
    "randomBytes",
    `${source};return {receiptFor,storeUpload};`,
  )(
    db,
    {},
    () => {
      expect(() => other.exec("BEGIN IMMEDIATE")).toThrow(/locked/);
      return existsSync(blob);
    },
    Error,
    { fileNotUploaded: "missing upload" },
    () => ({ toString: () => "receipt" }),
  ) as {
    receiptFor: (u: string, m: string, f: string, file: string) => string;
    storeUpload: (
      u: string,
      m: string,
      f: string,
      uses: (file: string) => boolean,
      store: () => { file: string },
    ) => { file: string; receipt: string };
  };
  try {
    expect(() => kit.receiptFor("alice", "Document", "file", "blob.txt")).toThrow("missing upload");
    expect(raw.prepare("SELECT count(*) AS n FROM receipts").get()?.n).toBe(0);
    writeFileSync(blob, "saved bytes");
    expect(kit.receiptFor("alice", "Document", "file", "blob.txt")).toBe("receipt");
    expect(raw.prepare("SELECT count(*) AS n FROM receipts").get()?.n).toBe(1);
    other.exec("BEGIN IMMEDIATE");
    let stored = false;
    expect(() =>
      kit.storeUpload(
        "alice",
        "Document",
        "file",
        () => false,
        () => {
          stored = true;
          return { file: "blob.txt" };
        },
      ),
    ).toThrow(/locked/);
    expect(stored).toBe(false);
    other.exec("ROLLBACK");
    const saved = kit.storeUpload(
      "alice",
      "Document",
      "file",
      () => false,
      () => {
        expect(() => other.exec("BEGIN IMMEDIATE")).toThrow(/locked/);
        writeFileSync(blob, "fenced stored bytes");
        return { file: "blob.txt" };
      },
    );
    expect(saved.receipt).toBe("receipt");
    expect(readFileSync(blob, "utf8")).toBe("fenced stored bytes");
  } finally {
    other.close();
    raw.close();
  }
});

test("a merge's file check takes a file one of the merged records had, and still refuses a stranger's (T2863)", () => {
  const source = stripTypeScriptTypes(
    readFileSync(
      new URL("../../adapter-tanstack/templates/src/kit/receipts.server.ts", import.meta.url),
      "utf8",
    )
      .replace(/^import[\s\S]*?;\n/gm, "")
      .replace(/\bexport /g, "")
      .replace(/import\.meta\.env\.SSR/g, "false"),
  );
  class BadInput extends Error {}
  const acceptFiles = new Function("hasUpload", "BadInput", "w", `${source}; return acceptFiles;`)(
    () => false,
    BadInput,
    { fileNotUploaded: "not uploaded" },
  ) as (viewer: null, model: string, field: string, value: unknown, before?: unknown) => unknown;
  const kept = { file: "kept.webp" };
  const other = { file: "other.webp" };
  // What the merge gives as before: the photo of every merged record.
  expect(acceptFiles(null, "item", "photo", other, [kept, other])).toEqual(other);
  // The kept record alone, as before T2863: the other record's photo looked like a new upload.
  expect(() => acceptFiles(null, "item", "photo", other, kept)).toThrow("not uploaded");
  expect(() =>
    acceptFiles(null, "item", "photo", { file: "stranger.webp" }, [kept, other]),
  ).toThrow("not uploaded");
});
