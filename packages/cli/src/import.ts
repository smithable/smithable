// The host's part of importRecords (ARCHITECTURE §4): the operation names a source; this reads
// it with core's readRecords, looks references up in the development database and adds every
// record in one transaction, or none. The model's hooks do not run (an import is not thousands
// of creates) and no access rule is checked per record: importing is a project-time step.
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  fieldColumn,
  importColumns,
  importOwnerColumn,
  importUniqueKeys,
  insertRecord,
  nextNumbers,
  recordTable,
  type StoredValue,
  storedValue,
} from "@smithable/adapter-tanstack";
import {
  type AuthIR,
  type ContentIR,
  type Effect,
  humanize,
  type ImportRefusal,
  type ModelIR,
  plural,
  readRecords,
  recordNames,
  type SpecIR,
  type StoredRow,
} from "@smithable/core";
import { asProject, stopIfAlone } from "./as-project.js";
import { readBeta } from "./beta.js";
import { BUSY_MS, databasePath } from "./database.js";
import { git, ownRepository } from "./git.js";
import { placesRefused } from "./import-places.js";

type ImportEffect = Extract<Effect, { kind: "import-records" }>;

/** Where a row read for its name keeps whether it waits for its payment: no field's name. */
const HELD = "@held";

/** The records an import adds, ready to insert; or every reason it cannot. */
export interface PreparedImport {
  model: ModelIR;
  text: string;
  rows: Record<string, StoredValue>[];
  shown: string;
  refusals: ImportRefusal[];
}

/** Reads the source and looks the references up; nothing is written. */
function prepareImportHere(
  dir: string,
  effect: ImportEffect,
  ir: SpecIR,
  content?: ContentIR,
  auth?: AuthIR,
  owner: string | null = null,
): PreparedImport {
  const model = ir.models.find((m) => m.name === effect.model) as ModelIR;
  // A hosted project that may hold only fictional data takes no records from a file (legal-1.0
  // item 1.11): a file is how real customers and bookings come in.
  if (readBeta(dir)?.data === "test")
    return {
      model,
      text: "",
      rows: [],
      shown: "",
      refusals: [
        {
          line: 0,
          message:
            "Test hosting only: this project may hold fictional data alone, so records from a file are refused until real data is switched on.",
        },
      ],
    };
  const refusals: ImportRefusal[] = [];
  let text = "";
  if ("text" in effect.source) text = effect.source.text;
  if ("path" in effect.source) {
    const root = realpathSync(dir);
    const path = resolve(dir, effect.source.path);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (
      effect.source.path.includes("..") ||
      !path.startsWith(`${resolve(dir)}${sep}`) ||
      stat?.isSymbolicLink() ||
      (stat && (!stat.isFile() || !realpathSync(path).startsWith(`${root}${sep}`)))
    ) {
      refusals.push({ line: 0, message: "The import file must be inside the project." });
    } else if (!stat) {
      refusals.push({ line: 0, message: `There is no file ${effect.source.path}.` });
    } else text = readFileSync(path, "utf8");
  }
  // The generated TODAY() uses UTC when the app does not set a time zone.
  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: ir.app.timezone ?? "UTC",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(Date.now());
  const read = readRecords(text, model, content, effect.map, today);
  refusals.push(...read.refusals);
  if (!existsSync(databasePath(dir)))
    refusals.push({
      line: 0,
      message: "The app has no database yet: run it once (smithable run), then import.",
    });
  const db = existsSync(databasePath(dir))
    ? new DatabaseSync(databasePath(dir), { readOnly: true, timeout: BUSY_MS })
    : undefined;
  const rows: Record<string, StoredValue>[] = [];
  try {
    // Every record of a referenced model by its name, read once: those in the trash are not there,
    // and one that waits for its payment is not chosen.
    const tables = new Map<string, Map<string | number, StoredRow>>();
    const rowsOf = (name: string) => {
      const known = tables.get(name);
      if (known || !db) return known ?? new Map<string | number, StoredRow>();
      const target = ir.models.find((m) => m.name === name);
      const held = new Map<string | number, StoredRow>();
      const all = target
        ? db
            .prepare(
              `SELECT * FROM "${recordTable(target)}"${target.trash ? " WHERE deleted_at IS NULL" : ""}`,
            )
            .all()
        : db.prepare(`SELECT * FROM "user"`).all();
      for (const from of all as StoredRow[]) {
        const own = target
          ? Object.fromEntries(target.fields.map((f) => [f.name, from[fieldColumn(f)]]))
          : from;
        held.set(from.id as string | number, { ...own, [HELD]: from.pay_held_at });
      }
      tables.set(name, held);
      return held;
    };
    const names = recordNames(ir, content, rowsOf);
    const finders = new Map<string, ReturnType<typeof names.find>>();
    const idsOf = (target: ModelIR, name: string) => {
      const find = finders.get(target.name) ?? names.find(target, (r) => !r[HELD]);
      finders.set(target.name, find);
      return find(name);
    };
    read.rows.forEach((row, i) => {
      const out: Record<string, StoredValue> = {};
      for (const [name, value] of Object.entries(row)) {
        if (value === null || typeof value !== "object") {
          out[name] = value;
          continue;
        }
        // A reference: the record of the referenced model with this name or title, exactly one.
        const field = model.fields.find((f) => f.name === name);
        const target = ir.models.find(
          (m) => field?.type.kind === "relation" && m.name === field.type.model,
        );
        if (!target || !db) continue;
        const found = idsOf(target, value.title);
        const at = read.columns.find((c) => c.field === name)?.column;
        if (found.length === 1) out[name] = found[0] as number;
        else
          refusals.push({
            line: i + 2,
            column: at,
            message:
              found.length === 0
                ? `There is no ${humanize(target.name).toLowerCase()} called "${value.title}".`
                : `More than one ${humanize(target.name).toLowerCase()} is called "${value.title}" (numbers ${found.slice(0, 3).join(", ")}${found.length > 3 ? " and more" : ""}); make the names unique first.`,
          });
      }
      rows.push(out);
    });
    // Only once every reference is found: a row's place is told by the records it names.
    if (db && !refusals.length) refusals.push(...placesRefused(db, ir, model, rows));
    if (db)
      refusals.push(...uniqueRefusals(db, ir, model, read.columns, rows, refusals, auth, owner));
  } finally {
    db?.close();
  }
  const label = humanize(plural(model.name)).toLowerCase();
  const shown = [
    `${rows.length} ${label} from columns ${read.columns.map((c) => `${c.column} → ${c.field}`).join(", ") || "(none)"}.`,
    ...(read.ignored.length ? [`Left out (no field): ${read.ignored.join(", ")}.`] : []),
    ...(read.workedOut.length
      ? [`Left out (the app fills them itself): ${read.workedOut.join(", ")}.`]
      : []),
    ...rows.slice(0, 5).map((row, i) => `  ${i + 2}: ${JSON.stringify(row)}`),
  ].join("\n");
  return { model, text, rows, shown, refusals: refusals.sort((a, b) => a.line - b.line) };
}

/** Look up the values the import would store, including the scope used by each unique index. */
function uniqueRefusals(
  db: DatabaseSync,
  ir: SpecIR,
  model: ModelIR,
  mapping: { column: string; field: string }[],
  rows: Record<string, StoredValue>[],
  refused: ImportRefusal[],
  auth: AuthIR | undefined,
  owner: string | null,
): ImportRefusal[] {
  const keys = importUniqueKeys(model, auth);
  if (!keys.length) return [];
  const bad = new Set(refused.map((r) => r.line));
  const cells = rows.map((row) => importColumns(model, auth, row, owner, ir.app.timezone));
  return keys.flatMap(({ fields, byOwner }) => {
    const columns = fields.map(fieldColumn);
    if (byOwner) columns.push(importOwnerColumn(model));
    const named = fields.map((f) => mapping.find((m) => m.field === f.name)?.column ?? f.name);
    const where = columns.map((c) => `"${c}" = ?`).join(" AND ");
    const lookup = db.prepare(
      `SELECT 1 FROM "${recordTable(model)}" WHERE ${where}${model.trash ? ' AND "deleted_at" IS NULL' : ""} LIMIT 1`,
    );
    const defaults = new Map(
      fields.flatMap((f) =>
        f.default === undefined || (f.type.kind === "scalar" && f.type.name === "datetime")
          ? []
          : [
              [
                fieldColumn(f),
                f.type.kind === "scalar" && f.type.name === "money"
                  ? Math.round(Number(f.default) * 100)
                  : storedValue(f, f.default as StoredValue, ir.app.timezone),
              ] as const,
            ],
      ),
    );
    const seen = new Map<string, number>();
    return cells.flatMap((values, i) => {
      const line = i + 2;
      if (bad.has(line)) return [];
      const params = columns.map((c) => (values.has(c) ? values.get(c) : defaults.get(c)));
      // SQLite's unique indexes allow multiple NULLs (including an unowned record).
      if (params.some((v) => v == null)) return [];
      const key = JSON.stringify(params);
      const earlier = seen.get(key);
      if (earlier === undefined) seen.set(key, line);
      const message = lookup.get(...(params as (string | number)[]))
        ? "This value is already taken."
        : earlier === undefined
          ? undefined
          : `This value is repeated from line ${earlier}.`;
      return message ? [{ line, column: named.join(", "), message }] : [];
    });
  });
}

/** Every refusal as a line: "line 4, Total: "lots" is not an amount, like 12.50." */
export function refusalText(refusals: ImportRefusal[]): string {
  return refusals
    .map(
      (r) =>
        `${r.line ? `line ${r.line}` : "the file"}${r.column ? `, ${r.column}` : ""}: ${r.message}`,
    )
    .join("\n");
}

/**
 * Adds the prepared records in one transaction, owned by `owner`; on the first that the
 * database refuses (a unique value taken), none, with that record's line. Every record is
 * added and last changed at `now`, by which undo knows them (ImportedRows).
 */
function insertImportHere(
  dir: string,
  prepared: PreparedImport,
  ir: SpecIR,
  auth: AuthIR,
  owner: string | null,
  now = Date.now(),
): void {
  const db = new DatabaseSync(databasePath(dir), { timeout: BUSY_MS });
  db.exec("BEGIN");
  try {
    const { model } = prepared;
    // The numbers the file brings first, so that none of them is given to a record without one.
    const numbers = prepared.rows.map((): Record<string, number> => ({}));
    for (const first of [true, false])
      for (const [i, own] of numbers.entries())
        for (const n of nextNumbers(model, auth, prepared.rows[i] ?? {}, owner))
          if (n.given === first) own[n.field] = Number(db.prepare(n.sql).get(...n.params)?.last);
    prepared.rows.forEach((row, i) => {
      const whole = { ...row, ...numbers[i] };
      const { sql, params } = insertRecord(model, auth, whole, owner, now, ir.app.timezone);
      try {
        db.prepare(sql).run(...params);
      } catch (error) {
        const why = error instanceof Error ? error.message : String(error);
        throw new Error(
          `line ${i + 2} cannot be added: ${/UNIQUE/i.test(why) ? "a value that must be unique is already taken" : why}`,
        );
      }
    });
    stopIfAlone(dir);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  } finally {
    db.close();
  }
}

/**
 * Whom imported records belong to: the user given (by id or email), else the first admin who has
 * signed in, else no one. The hosted service names nobody: it makes the project's owner, the only
 * one who can open its Studio, the app's admin, and a name given is refused until that user has
 * signed in to the app.
 */
function importOwnerHere(
  dir: string,
  auth: AuthIR,
  wanted = process.env.SMITHABLE_IMPORT_OWNER,
): { id: string; email: string } | null {
  if (!existsSync(databasePath(dir))) return null;
  const db = new DatabaseSync(databasePath(dir), { readOnly: true, timeout: BUSY_MS });
  const find = (sql: string, value: string) =>
    db.prepare(sql).get(value) as { id: string; email: string } | undefined;
  try {
    if (wanted)
      return (
        find(`SELECT id, email FROM "user" WHERE id = ?`, wanted) ??
        find(`SELECT id, email FROM "user" WHERE lower(email) = lower(?)`, wanted) ??
        null
      );
    for (const email of auth.admins) {
      const row = find(`SELECT id, email FROM "user" WHERE lower(email) = lower(?)`, email);
      if (row) return row;
    }
    return null;
  } catch {
    return null;
  } finally {
    db.close();
  }
}

const SAFE_IMPORT_ID = /^[a-z0-9_-]+$/i;
const importPath = (id: string) => {
  if (!SAFE_IMPORT_ID.test(id)) throw new Error(`Invalid import id: ${id}`);
  return join("data", ".smithable", "imports", `${id}.csv`);
};

/**
 * Why a file is not imported from where it lies, or undefined: in the project's folder, where Git
 * sees it and has not got it, the next commit of everything would take it and a failed change's
 * clean-up would delete it. In data/, which the project's .gitignore names, it is safe from both.
 */
export function importFileRefusal(dir: string, from: string): string | undefined {
  const name = relative(dir, resolve(dir, from));
  if (!name || isAbsolute(name) || name === ".." || name.startsWith(`..${sep}`)) return undefined;
  if (!lstatSync(join(dir, name), { throwIfNoEntry: false })) return undefined;
  const seen = ownRepository(dir)
    ? git(dir, [
        "status",
        "--porcelain",
        "--untracked-files=normal",
        "--",
        `:(literal)${name}`,
      ]).out.startsWith("??")
    : name.split(sep)[0] !== "data";
  return seen
    ? `${from} lies among the project's own files, where it could end up in the project's history. Keep it in data/ or outside the project's folder and import it from there. Nothing was imported.\n`
    : undefined;
}

/** Keeps the raw CSV under data/.smithable/imports/ so redo can run it again; returns the path. */
function keepImportHere(dir: string, id: string, text: string): string {
  const path = importPath(id);
  stopIfAlone(dir);
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
  return path;
}

/** Forgets the kept file of an import that was rolled back. */
function dropImportHere(dir: string, id: string): void {
  if (!SAFE_IMPORT_ID.test(id)) return;
  stopIfAlone(dir);
  rmSync(join(dir, importPath(id)), { force: true });
}

// Run as the project's user where one is configured (as-project.ts).
export const prepareImport = asProject("prepareImport", prepareImportHere);
export const insertImport = asProject("insertImport", insertImportHere);
export const importOwner = asProject("importOwner", importOwnerHere);
export const keepImport = asProject("keepImport", keepImportHere);
export const dropImport = asProject("dropImport", dropImportHere);
