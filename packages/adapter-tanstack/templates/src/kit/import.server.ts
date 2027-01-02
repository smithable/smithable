// Smithable app kit: an import's server side (A 238). Every row is read as the form would store
// it and goes through the model's own create, so the write checks and the viewer's access apply
// to each; the rows that cannot go in are named by line and column, the rest go in. The import
// is one line in the activity log (who, the file's name, how many; the new records' ids for the
// undo, never their values), added to in each record's own transaction, so one that stopped on the
// way has what went in. For 24 hours a person with delete access can take it back: into the trash where
// the model has one, otherwise only the records nobody has changed since, the rest named. The
// person may choose the field each column fills; the preview then binds the file and that choice
// with a digest only this server makes, and the import goes in only with the digest of the same
// file and choice.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { setImmediate } from "node:timers/promises";
import { and, desc, eq, gt, sql } from "drizzle-orm";
import { db } from "#/db";
import { auditLog } from "#/db/schema";
import { AccessDenied, allows, Conflict, personOf, type Rule, type Viewer } from "./access";
import { audit } from "./audit.server";
import { convertCell, type ImportRefusal, type Lookup, otherOrder, planImport } from "./import";
import { log } from "./log.server";
import { mailMode } from "./mail";
import type { ModelUi } from "./model";
import { BadInput, inUseFacts, refusalText, takenField } from "./refusal";
import { w } from "./words";

const DAY = 24 * 60 * 60 * 1000;
/** Ids in one statement: under SQLite's limit on a statement's values. */
const PART = 500;
const undoing = new Set<number>();
/** The key of this server's preview digests: a restart asks for a new preview. */
const DIGEST_KEY = randomBytes(32);

/** Yield between rows so one import cannot keep the event loop busy for its whole run. */
async function forEachImportRow<T>(rows: T[], read: (i: number, row: T) => Promise<void>) {
  let started = performance.now();
  for (const [i, row] of rows.entries()) {
    if (performance.now() - started >= 20) {
      await setImmediate();
      started = performance.now();
    }
    await read(i, row);
  }
}

export interface ImportAnswer {
  columns: { column: string; field: string }[];
  ignored: string[];
  /** Columns of fields the app works out itself, left out. */
  workedOut: string[];
  refusals: ImportRefusal[];
  /** The field each column fills, by its place in the file, or null where it is left out. */
  mapping: (string | null)[];
  /**
   * The preview's digest of the file and the choice of columns, which the import is sent with: a
   * dry run's answer only, so no refused import hands out the digest that would let it in.
   */
  digest?: string;
  /** The rows that go in (a dry run) or went in. */
  count: number;
  /** The activity line to undo it by, when records went in. */
  undo?: number;
  /** The lines whose record went in, but what the app does after a new one failed. */
  unfollowed?: number[];
  /** A preview's: the person's import of a file of this name that stopped on the way, or is `going`. */
  stopped?: { row: number; of: number; count: number; going: boolean; undo?: number };
  /** The mail mode the app runs with, where it was started with one (mail.ts). */
  mail?: "held" | "testers" | "all";
}

/** What a refused write says, for its row. */
function rowRefusal(error: unknown, ui: ModelUi, column: (field: string) => string | undefined) {
  const field = takenField(ui.fields, error);
  const known =
    error instanceof Conflict || error instanceof BadInput || error instanceof AccessDenied;
  return {
    column: field ? column(field.name) : undefined,
    message: known
      ? refusalText(error, w.importRowFailed, { label: ui.label, fields: ui.fields })
      : w.importRowFailed,
  };
}

export function mayUndoImport(rule: Rule, viewer: Viewer | null, importer: string | null) {
  if (!viewer || viewer.system || !importer) return false;
  if (importer === viewer.id) return allows(rule, viewer, personOf(viewer));
  return (
    personOf(viewer) !== null &&
    !importer.startsWith("key:") &&
    !importer.startsWith("timer:") &&
    importer !== "the app" &&
    importer !== "visitor" &&
    allows(rule, viewer)
  );
}

/** A new record, saved, and what follows it once that is committed (a model's createNow). */
interface Made {
  row: { id: number };
  after: () => Promise<void>;
}

/** The ids on an import's line: each alone, or a run of them as its first and last, so it stays short. */
type Ids = (number | [number, number])[];
const withId = (ids: Ids, id: number): Ids => {
  const last = ids.at(-1);
  const [from, to] = Array.isArray(last) ? last : [last, last];
  return to !== undefined && from !== undefined && id === to + 1
    ? [...ids.slice(0, -1), [from, id]]
    : [...ids, id];
};
const everyId = (ids: Ids) =>
  ids.flatMap((id) =>
    Array.isArray(id) ? Array.from({ length: id[1] - id[0] + 1 }, (_, i) => id[0] + i) : id,
  );

/** The lines of the imports going on in this process: taken back only once they have ended. */
const going = new Set<number>();

/**
 * The line of an import of `of` rows, written with its first record and added to with each after
 * it, in that record's own transaction. `reached` on it is how far it came; it goes at the end,
 * so a line that has it is of an import going on, or of one that stopped.
 */
function importLine(viewer: Viewer, model: string | undefined, file: string, of: number) {
  let id: number | undefined;
  let ids: Ids = [];
  let records = 0;
  return {
    /** Adds the record of row `row`: its id, and whether what follows a new record was done. */
    async add(row: number, create: () => Made): Promise<{ id: number; followed: boolean }> {
      const reached = `${row}/${of}`;
      const { made, now, line } = db.transaction((tx) => {
        const made = create();
        const now = withId(ids, made.row.id);
        if (id === undefined)
          return {
            made,
            now,
            line: audit(tx, viewer, {
              action: "imported",
              model,
              details: { file, records: 1, reached, ids: now },
            }),
          };
        tx.update(auditLog)
          .set({
            details: sql`json_set(${auditLog.details}, '$.ids', json(${JSON.stringify(now)}), '$.records', cast(${records + 1} as integer), '$.reached', ${reached})`,
          })
          .where(eq(auditLog.id, id))
          .run();
        return { made, now, line: id };
      });
      id = line;
      ids = now;
      records++;
      if (id !== undefined) going.add(id);
      // Saved: whatever fails from here, the record is in.
      try {
        await made.after();
        return { id: made.row.id, followed: true };
      } catch (error) {
        log.error(
          "An imported record was added, but what follows it failed",
          { error },
          "import.after",
        );
        return { id: made.row.id, followed: false };
      }
    },
    /** Every row was read: the line says so, and is what the import is undone by. */
    end(): number | undefined {
      if (id !== undefined)
        db.update(auditLog)
          .set({ details: sql`json_remove(${auditLog.details}, '$.reached')` })
          .where(eq(auditLog.id, id))
          .run();
      return id;
    },
    /** No longer going on, ended or not. */
    leave() {
      if (id !== undefined) going.delete(id);
    },
  };
}

const undoneBy = (id: number) =>
  db
    .select({ id: auditLog.id })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.action, "import undone"),
        sql`json_extract(${auditLog.details}, '$.import') = ${id}`,
        sql`coalesce(json_extract(${auditLog.details}, '$.partial'), 0) = 0`,
      ),
    )
    .get();

/** The person's last import of a file of this name within the day that did not end, if not undone. */
function stoppedImport(viewer: Viewer, model: string | undefined, file: string, mayUndo: boolean) {
  if (!model) return undefined;
  const line = db
    .select({ id: auditLog.id, details: auditLog.details })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.action, "imported"),
        eq(auditLog.who, viewer.id),
        eq(auditLog.model, model),
        gt(auditLog.at, new Date(Date.now() - DAY)),
        sql`json_extract(${auditLog.details}, '$.file') = ${file}`,
        sql`json_extract(${auditLog.details}, '$.reached') is not null`,
      ),
    )
    .orderBy(desc(auditLog.id))
    .limit(1)
    .get();
  if (!line || undoneBy(line.id)) return undefined;
  const { reached, records } = line.details as { reached: string; records: number };
  const [row = 0, of = 0] = reached.split("/").map(Number);
  const now = going.has(line.id);
  return { row, of, count: records, going: now, ...(mayUndo && !now ? { undo: line.id } : {}) };
}

/** Imports a file's rows (the header first) as `ui`'s records, or with `dryRun` says what would. */
export async function importRows(o: {
  viewer: Viewer | null;
  ui: ModelUi;
  access: Rule;
  /** Who may delete: the undo is offered only to an importer who may. */
  remove: Rule;
  schema: {
    safeParse(
      values: unknown,
    ):
      | { success: true; data: unknown }
      | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } };
  };
  create: (viewer: Viewer | null, values: never) => Made;
  unique?: (viewer: Viewer, values: never) => { fields: string[]; key: string; taken: boolean }[];
  lookup: (viewer: Viewer | null) => Promise<Lookup>;
  file: string;
  rows: string[][];
  dryRun: boolean;
  /** The person's choice of the field each column fills; left out, the headers decide. */
  mapping?: (string | null)[];
  /** The preview's digest, which an import with a choice of columns must be sent with. */
  digest?: string;
  timeZone?: string;
}): Promise<ImportAnswer> {
  // An import is a signed-in person's, as the API's is a key's: a visitor adds one at a time,
  // under the visitor limits (T821 #9).
  if (!o.viewer || !allows(o.access, o.viewer)) throw new AccessDenied(Boolean(o.viewer));
  const viewer = o.viewer;
  const [header = [], ...lines] = o.rows;
  const plan = planImport(o.ui, header, lines.length, o.mapping);
  const digest = createHmac("sha256", DIGEST_KEY)
    .update(JSON.stringify([o.ui.model, plan.mapping, o.rows]))
    .digest("hex");
  const answer: ImportAnswer = {
    columns: plan.columns.map((c) => ({ column: c.column, field: c.field.label })),
    ignored: plan.ignored,
    workedOut: plan.workedOut,
    refusals: [...plan.refusals, ...otherOrder(plan.columns, lines)],
    mapping: plan.mapping,
    ...(o.dryRun ? { digest } : {}),
    count: 0,
  };
  const mail = mailMode();
  if (mail) answer.mail = mail;
  const file = o.file.slice(0, 200);
  const mayUndo = mayUndoImport(o.remove, viewer, viewer.id);
  const stopped = o.dryRun ? stoppedImport(viewer, o.ui.model, file, mayUndo) : undefined;
  if (stopped) answer.stopped = stopped;
  if (answer.refusals.length) return answer;
  // The import goes in as previewed, or not at all: a choice of columns needs the preview's digest.
  const sent = Buffer.from(o.digest ?? "");
  if (
    !o.dryRun &&
    (o.mapping || o.digest !== undefined) &&
    (sent.length !== 32 * 2 || !timingSafeEqual(sent, Buffer.from(digest)))
  ) {
    answer.refusals.push({ line: 0, message: w.importPreviewAgain });
    return answer;
  }
  const lookup = await o.lookup(o.viewer);
  const column = (field: string) => plan.columns.find((c) => c.field.name === field)?.column;
  const into = importLine(viewer, o.ui.model, file, lines.length);
  const seen = new Map<string, number>();
  const unfollowed: number[] = [];
  const read = async (i: number, cells: string[]) => {
    const line = i + 2;
    const values: Record<string, unknown> = {};
    const problems: ImportRefusal[] = [];
    for (const { column: name, field, at } of plan.columns) {
      const converted = convertCell(field, cells[at] ?? "", lookup, o.timeZone);
      if ("problem" in converted) problems.push({ line, column: name, message: converted.problem });
      // An empty cell leaves the field to its default.
      else if (
        converted.value !== null ||
        !(field.default !== undefined || o.ui.defaults?.[field.name])
      )
        values[field.name] = converted.value;
    }
    if (!problems.length) {
      const parsed = o.schema.safeParse(values);
      if (!parsed.success)
        for (const issue of parsed.error.issues)
          problems.push({
            line,
            column: column(String(issue.path[0] ?? "")),
            message: issue.message,
          });
      else if (o.dryRun && o.unique) {
        try {
          for (const { fields, key, taken } of o.unique(viewer, parsed.data as never)) {
            const scope = JSON.stringify([fields, key]);
            const earlier = seen.get(scope);
            if (earlier === undefined) seen.set(scope, line);
            const names = fields.map(
              (f) => o.ui.fields.find((field) => field.name === f)?.label ?? f,
            );
            const at = fields.map((f, index) => column(f) ?? names[index]).join(", ");
            if (taken)
              problems.push({
                line,
                column: at,
                message: w.alreadyHas(o.ui.label, names.join(", ")),
              });
            else if (earlier !== undefined)
              problems.push({ line, column: at, message: w.importRepeated(earlier) });
          }
        } catch (error) {
          problems.push({ line, ...rowRefusal(error, o.ui, column) });
        }
      } else if (!o.dryRun)
        try {
          const { followed } = await into.add(i + 1, () => o.create(viewer, parsed.data as never));
          if (!followed) unfollowed.push(line);
        } catch (error) {
          problems.push({ line, ...rowRefusal(error, o.ui, column) });
        }
    }
    if (problems.length) answer.refusals.push(...problems);
    else answer.count++;
  };
  try {
    await forEachImportRow(lines, read);
    const id = into.end();
    if (id !== undefined && mayUndo) answer.undo = id;
  } finally {
    into.leave();
  }
  if (unfollowed.length) answer.unfollowed = unfollowed;
  return answer;
}

/** Take back an import within a day, through the model's usual delete rules. */
export async function undoImport(o: {
  viewer: Viewer | null;
  ui: ModelUi;
  remove: Rule;
  /** The activity line of the import. */
  id: number;
  trash: boolean;
  /** The live imported records, or undefined if any of them are outside the viewer's read scope. */
  rows: (
    ids: number[],
  ) => { id: number; createdAt: Date; updatedAt: Date; title: string }[] | undefined;
  /** Which of the records are in a list their record has closed; left out when no list closes. */
  closed?: (ids: number[]) => number[];
  removeMany: (
    viewer: Viewer | null,
    ids: number[],
  ) => Promise<{ deleted: number; skipped: number }>;
}): Promise<{ undone: number; changed: number; kept: string[]; blocked: string[] }> {
  const line = db
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.id, o.id), eq(auditLog.action, "imported")))
    .get();
  // Give the same answer when there is no such import or it is outside the viewer's reach.
  if (!o.viewer) throw new AccessDenied(false);
  if (!line || line.model !== o.ui.model || !mayUndoImport(o.remove, o.viewer, line.who))
    throw new BadInput(w.importUndoGone);
  const details = (line.details ?? {}) as { ids?: Ids; file?: string };
  // In parts, within SQLite's limit on a statement's values.
  const parts = <T>(items: T[]) =>
    Array.from({ length: Math.ceil(items.length / PART) }, (_, i) =>
      items.slice(i * PART, (i + 1) * PART),
    );
  const readableRows = (ids: number[]) => {
    const rows = o.rows(ids);
    if (!rows) throw new BadInput(w.importUndoGone);
    return rows;
  };
  const rows = parts(Array.isArray(details.ids) ? everyId(details.ids) : []).flatMap(readableRows);
  if (Date.now() - line.at.getTime() > DAY) throw new BadInput(w.importUndoLate);
  // One still going on would add more after its undo.
  if (going.has(o.id) || undoing.has(o.id)) throw new BadInput(w.importGoing);
  // Once: what was restored after an undo is not taken again by a second one.
  if (undoneBy(o.id)) throw new BadInput(w.importUndoneAlready);
  // Changed since it was imported: a second after it was made, or later.
  const changed = rows.filter((r) => r.updatedAt.getTime() - r.createdAt.getTime() > 1000);
  const gone = o.trash ? rows : rows.filter((r) => !changed.includes(r));
  // Each part is a transaction of its own, so all are looked at before the first one goes.
  const closed = new Set(o.closed?.(gone.map((r) => r.id)));
  if (closed.size)
    throw new BadInput(
      w.importUndoClosed(closed.size, gone.length, o.ui.pluralLabel.toLowerCase()),
    );
  const kept = o.trash ? [] : changed.map((r) => r.title);
  const blocked: string[] = [];
  let undone = 0;
  let blockedCount = 0;
  let finished = false;
  const expected = (error: unknown) =>
    error instanceof Conflict || error instanceof BadInput || error instanceof AccessDenied;
  undoing.add(o.id);
  try {
    for (const group of parts(gone)) {
      const ids = group.map((r) => r.id);
      // Earlier deletes can run hooks, so check the scope again before the next batch.
      readableRows(ids);
      try {
        const { deleted, skipped } = await o.removeMany(o.viewer, ids);
        undone += deleted;
        if (!skipped) continue;
        blockedCount += skipped;
        blocked.push(w.importUndoSkipped(skipped));
      } catch (error) {
        if (!expected(error)) throw error;
        for (const row of group) {
          const current = readableRows([row.id])[0];
          if (!current) continue;
          try {
            const { deleted, skipped } = await o.removeMany(o.viewer, [row.id]);
            undone += deleted;
            if (!skipped) continue;
            blockedCount++;
            blocked.push(w.noRightToDelete(current.title));
          } catch (error) {
            if (!expected(error)) throw error;
            readableRows([row.id]);
            blockedCount++;
            blocked.push(
              error instanceof Conflict &&
                (/^in-use(:\d+)?$/.test(error.message) || inUseFacts(error))
                ? w.importUndoInUse(current.title)
                : `${current.title}: ${refusalText(error, w.tryAgain, { label: o.ui.label })}`,
            );
          }
        }
      }
      readableRows(ids);
    }
    finished = true;
    return { undone, changed: changed.length, kept, blocked };
  } finally {
    undoing.delete(o.id);
    if (finished || undone)
      audit(db, o.viewer, {
        action: "import undone",
        model: o.ui.model,
        details: {
          import: o.id,
          file: details.file,
          undone,
          kept: kept.length,
          blocked: blockedCount,
          ...(!finished ? { partial: true } : {}),
        },
      });
  }
}

/** An item's answer: its new id, with a warning where what follows a new record failed, or why not. */
type ItemResult = { id: number; warning?: string } | { error: string };

/**
 * A JSON list for the API (POST /api/v1/<records> with a list): each item as one record is given,
 * ids for references; every item checked, each one's id or refusal, and the import's line to
 * undo it by (DELETE /api/v1/<records>/imports/<id>).
 */
export async function importItems(
  viewer: Viewer | null,
  model: string,
  items: unknown[],
  create: (item: unknown) => Made,
): Promise<{ results: ItemResult[]; undo?: number }> {
  // A list is imported by a key or a signed-in person, never by a visitor (as importRows).
  if (!viewer) throw new AccessDenied(false);
  if (items.length > 1000) throw new BadInput(w.importListTooLong(1000));
  if (!items.length) throw new BadInput(w.importListEmpty);
  const results: ItemResult[] = [];
  const into = importLine(viewer, model, "API", items.length);
  const add = async (i: number, item: unknown) => {
    try {
      const { id, followed } = await into.add(i + 1, () => create(item));
      results.push({ id, ...(followed ? {} : { warning: w.importItemUnfollowed }) });
    } catch (error) {
      const issues = (error as { issues?: { path: PropertyKey[]; message: string }[] }).issues;
      if (issues)
        results.push({ error: issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
      else if (
        error instanceof BadInput ||
        error instanceof AccessDenied ||
        error instanceof Conflict
      )
        results.push({ error: error.message });
      // Anything else is the app's own failure: said as such, and the import goes on, so what
      // went in is still on one line to undo.
      else {
        log.error("An imported record could not be added", { error }, "import.record");
        results.push({ error: w.importRowFailed });
      }
    }
  };
  try {
    await forEachImportRow(items, add);
    const undo = into.end();
    return { results, ...(undo !== undefined ? { undo } : {}) };
  } finally {
    into.leave();
  }
}
