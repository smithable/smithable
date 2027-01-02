// Smithable app kit: the audit log (docs/design/logging.md §3.3): who changed what, written in
// the same transaction as the change, so there is no change without its line and no line for a
// change that did not happen. Nothing in the app edits or deletes these lines; only removing a person
// (their earlier names) and pruning blank who they name; pruning removes them, and what was sent.
import { and, eq, isNotNull, isNull, lt, or, type SQL, sql } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import { db } from "#/db";
import * as schema from "#/db/schema";
import { auditLog } from "#/db/schema";
import { AccessDenied, type Viewer } from "./access";
import { log } from "./log.server";
import { traceDetails } from "./trace.server";
import { w } from "./words";

/** The database, or a transaction in it: what a line is written with. */
type Writer = {
  insert(table: typeof auditLog): { values(row: typeof auditLog.$inferInsert): { run(): unknown } };
};

export interface AuditLine {
  /** What was done: created, changed, deleted, copied, or an action's name. */
  action: string;
  model?: string;
  record?: number;
  /** Only on the line that deletes a record: its title by then, so it can still be named. */
  title?: unknown;
  /** For a change, the fields that changed (their names, not their values). */
  fields?: string[];
  /**
   * Anything more the line needs to say, e.g. the record a copy came from. For what touches
   * security, the values: who was made what, and what they were (never a secret).
   */
  details?: Record<string, unknown>;
}

/**
 * Writes one line for the viewer the change was made as: a visitor in a request, or "the app"
 * for its own work outside one (a daily job). The client's details come from the request.
 */
export function audit(
  tx: Writer,
  viewer: Pick<Viewer, "id" | "role"> | null,
  line: AuditLine,
): number | undefined {
  const trace = traceDetails();
  const written = tx
    .insert(auditLog)
    .values({
      trace: trace?.traceId,
      who: viewer?.id ?? (trace ? "visitor" : "the app"),
      role: viewer?.role,
      address: trace?.address,
      browser: trace?.browser,
      action: line.action,
      model: line.model,
      recordId: line.record,
      title: line.title == null ? undefined : String(line.title),
      fields: line.fields?.length ? line.fields : undefined,
      // A change asked for through Ask says so (assistant.md §7).
      details: trace?.through ? { ...line.details, through: trace.through } : line.details,
    })
    .run() as { lastInsertRowid?: number | bigint } | undefined;
  // The line's id, for what refers to it later (an import's undo).
  return written?.lastInsertRowid === undefined ? undefined : Number(written.lastInsertRowid);
}

/**
 * Failures still awaiting an administrator, before Activity's filters and page limit.
 * A retry closes earlier failures of that delivery only. A later failure counts anew.
 * Timers and lines without a delivery id stand on their own.
 */
export function pendingFailure(): SQL {
  return sql`${auditLog.id} in (
    select id from (
      select id, action, max(id) over (
        partition by coalesce(
          'mail:' || json_extract(details, '$.mail'),
          'call:' || json_extract(details, '$.call'),
          'text:' || json_extract(details, '$.sms'),
          'push:' || json_extract(details, '$.push'),
          id
        )
      ) as latest
      from audit_log
      where action in (
        'mail not sent', 'call not made', 'text not sent', 'push not sent',
        'timer given up', 'timer skipped',
        'mail sent again', 'call sent again', 'text sent again', 'push sent again'
      )
    )
    where id = latest and action not like '% sent again'
      and id not in (
        select json_extract(details, '$.line') from audit_log
        where action = 'failure seen' and json_type(details, '$.line') = 'integer'
      )
  )`;
}

export function failureCount(viewer: Viewer | null): number {
  if (viewer?.role !== "admin") return 0;
  return (
    db.select({ n: sql<number>`count(*)` }).from(auditLog).where(pendingFailure()).get()?.n ?? 0
  );
}

/** Seen for the whole team. Keep the original line intact and record who saw it, once. */
export function markFailureSeen(viewer: Viewer | null, line: number): void {
  if (viewer?.role !== "admin") throw new AccessDenied(viewer !== null);
  db.transaction((tx) => {
    const pending = and(eq(auditLog.id, line), pendingFailure());
    if (tx.select({ id: auditLog.id }).from(auditLog).where(pending).get())
      audit(tx, viewer, { action: "failure seen", details: { line } });
  });
}

/** Of the keys a change set, those whose value is not what it was: dates and lists by value. */
export function changedFields(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  keys: string[],
): string[] {
  const same = (a: unknown, b: unknown) =>
    a instanceof Date && b instanceof Date
      ? a.getTime() === b.getTime()
      : JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  return keys.filter((key) => key !== "updatedAt" && !same(before[key], after[key]));
}

const DAY = 24 * 60 * 60 * 1000;

/** A deleted record (its model and id) or a removed user (their id), to forget in the log. */
export type Forgotten = { model: string; record: number } | { user: string };

/** A transaction in the database. */
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Whether a part of a line's details has an address in it: this one, or any. */
function names(value: unknown, address?: string): boolean {
  const text = typeof value === "string" ? value : (JSON.stringify(value) ?? "");
  if (!address) return text.includes("@");
  const words = text.toLowerCase().split(/[\s"'<>(),:;=]+|\.(?=[\s"]|$)/);
  return words.includes(address.toLowerCase());
}

/**
 * Blanks these lines, and of their details each part with an address in it, whatever it is called
 * (a mail's, a link's, a mail server's words), and the values a merge keeps from before and after
 * it (intents.md §3). A mail or call given up is not offered again: the outbox lets it go too.
 */
function blankLines(tx: Tx, where: SQL | undefined, address?: string): number {
  const lines = tx
    .select({ id: auditLog.id, action: auditLog.action, details: auditLog.details })
    .from(auditLog)
    .where(where)
    .all()
    .filter((l) => !address || Object.values(l.details ?? {}).some((v) => names(v, address)));
  for (const { id, action, details } of lines) {
    const gone = ["before", "after", ...(/ not (sent|made)$/.test(action) ? ["mail", "call"] : [])];
    const kept = Object.entries(details ?? {}).filter(
      ([key, value]) => !gone.includes(key) && !names(value, address),
    );
    const blank = { title: null, address: null, browser: null };
    tx.update(auditLog)
      .set({ ...blank, details: details && Object.fromEntries(kept) })
      .where(eq(auditLog.id, id))
      .run();
  }
  return lines.length;
}

/** What the outboxes have in common; who a row is for is an address or a user, by how it goes. */
type Outbox = SQLiteTable & Record<string, SQLiteColumn>;

/** Removes rows from the outboxes named, of those the app has (src/db/schema.ts). */
function letGo(tx: Tx, outboxes: string[], where: (box: Outbox) => SQL | undefined): void {
  for (const name of outboxes) {
    const box = (schema as unknown as Record<string, Outbox | undefined>)[name];
    if (box) tx.delete(box).where(where(box)).run();
  }
}

/** Sent, or given up: nothing of it waits. */
const settled = (box: Outbox) => or(isNotNull(box.sentAt), isNotNull(box.failedAt));

/**
 * "Forget in the log" (docs/design/logging.md §3.3), for administrators: blanks every stored
 * name, title, address and browser in the lines about a deleted record or a removed user, and
 * keeps what was done and when. What the app has sent about the record, or to the person, goes
 * from the outbox, and what still waits is not sent, but for a call that tells another service the
 * record is deleted: that service is to know. The only change to existing lines, and it can only
 * blank; it is logged itself, by the id and never the name.
 */
export function forgetInLog(viewer: Viewer | null, target: Forgotten): number {
  if (viewer?.role !== "admin") throw new AccessDenied(viewer !== null);
  return db.transaction((tx) => {
    let changed: number;
    if ("user" in target) {
      // A person is named by their id on what they did and on the line that removed them, and by
      // their address on invitations, refused sign-ins and mails: both go. Their row is gone; the
      // line that removed them has their address.
      const about = sql`json_extract(${auditLog.details}, '$.user') = ${target.user}`;
      const address = tx
        .select({ email: sql<string | null>`json_extract(${auditLog.details}, '$.email')` })
        .from(auditLog)
        .where(and(about, sql`json_extract(${auditLog.details}, '$.email') is not null`))
        .get()?.email;
      changed =
        tx
          .update(auditLog)
          .set({ title: null, address: null, browser: null })
          .where(eq(auditLog.who, target.user))
          .run().changes + blankLines(tx, about);
      if (address) {
        changed += blankLines(tx, sql`instr(${auditLog.details}, '@') > 0`, address);
        letGo(tx, ["outgoingMail"], (box) => sql`lower(${box.to}) = lower(${address})`);
      }
      letGo(tx, ["outgoingSms", "outgoingPush"], (box) => eq(box.userId, target.user));
    } else {
      const { model, record } = target;
      changed =
        blankLines(tx, and(eq(auditLog.model, model), eq(auditLog.recordId, record))) +
        // The line of a record merged into this one keeps this one's values from before and after
        // it (intents.md §3): they go, on lines that still hold them.
        tx
          .update(auditLog)
          .set({ details: sql`json_remove(${auditLog.details}, '$.before', '$.after')` })
          .where(
            and(
              eq(auditLog.model, model),
              sql`${auditLog.action} in ('merged', 'merged, kept')`,
              sql`(json_type(${auditLog.details}, '$.before') is not null or json_type(${auditLog.details}, '$.after') is not null)`,
              sql`json_extract(${auditLog.details}, '$.into') = ${record}`,
            ),
          )
          .run().changes;
      const its = (box: Outbox) => and(eq(box.model, model), eq(box.recordId, record));
      letGo(tx, ["outgoingMail", "outgoingSms", "outgoingPush"], its);
      letGo(tx, ["outgoingCall"], (box) =>
        and(
          its(box),
          or(settled(box), sql`json_extract(${box.body}, '$.happened') is not 'deleted'`),
        ),
      );
    }
    audit(tx, viewer, {
      action: "forgotten in the log",
      details:
        "user" in target ? { user: target.user } : { model: target.model, record: target.record },
    });
    return changed;
  });
}

/**
 * How long the log keeps things (docs/design/logging.md §3.3), as settings in the environment:
 * who a line names and where from, and what the app has sent, 90 days (AUDIT_CLIENT_DAYS); a line
 * 12 months (AUDIT_DAYS).
 */
export function auditKeeping(env: Record<string, string | undefined> = process.env) {
  const days = (value: string | undefined, fallback: number) =>
    Number(value) > 0 ? Number(value) : fallback;
  const access = Number(env.ACCESS_LOG_DAYS);
  const lines = days(env.AUDIT_DAYS, 365);
  return {
    client: Math.ceil(days(env.AUDIT_CLIENT_DAYS, 90)),
    lines: Math.ceil(lines),
    linesAnnual: lines === 365,
    access: Number.isSafeInteger(access) && access > 0 ? access : null,
  };
}

/**
 * Blanks what names someone on lines older than their time (the client's address and browser, the
 * addresses in the details, and a deleted record's title: it then reads "a deleted customer
 * (#42)"), removes what was sent or given up from the outbox at the same age, and removes lines
 * older than theirs.
 */
export function pruneAudit(
  now = Date.now(),
  keep: Pick<ReturnType<typeof auditKeeping>, "client" | "lines"> = auditKeeping(),
): { blanked: number; removed: number } {
  const old = new Date(now - keep.client * DAY);
  return db.transaction((tx) => {
    const { details, action } = auditLog;
    const blanked = tx
      .update(auditLog)
      .set({ address: null, browser: null, title: null })
      .where(lt(auditLog.at, old))
      .run().changes;
    // Of those, the lines whose details still hold something: each is rewritten once.
    blankLines(
      tx,
      and(
        lt(auditLog.at, old),
        sql`(instr(${details}, '@') > 0 or json_type(${details}, '$.before') is not null or json_type(${details}, '$.after') is not null or (${action} = 'call not made' and json_type(${details}, '$.call') is not null))`,
      ),
    );
    // Calls that have never been attempted because their connection has no settings cannot
    // wait forever. The sender clears the waiting marker before starting a transport.
    const calls = (schema as unknown as { outgoingCall?: Outbox }).outgoingCall;
    if (calls) {
      const waiting = and(
        lt(calls.createdAt, old),
        eq(calls.error, "waiting for its address"),
        eq(calls.tries, 0),
        isNull(calls.sentAt),
        isNull(calls.failedAt),
      );
      const rows = tx
        .select({
          model: calls.model,
          record: calls.recordId,
          entry: calls.entry,
          target: calls.target,
        })
        .from(calls)
        .where(waiting)
        .all() as { model: string | null; record: number | null; entry: string; target: string }[];
      for (const call of rows) {
        audit(tx, null, {
          action: "call not made",
          model: call.model ?? undefined,
          record: call.record ?? undefined,
          details: {
            outgoing: call.entry,
            target: call.target,
            error: w.callExpired,
          },
        });
      }
      tx.delete(calls).where(waiting).run();
    }
    letGo(tx, ["outgoingMail", "outgoingSms", "outgoingPush", "outgoingCall"], (box) =>
      and(lt(box.createdAt, old), settled(box)),
    );
    const removed = tx
      .delete(auditLog)
      .where(lt(auditLog.at, new Date(now - keep.lines * DAY)))
      .run().changes;
    return { blanked, removed };
  });
}

// In production: a minute after the server starts and then once a day, so an app that restarts
// often still prunes. The timers never keep the process alive by themselves.
if (import.meta.env.SSR && import.meta.env.PROD) {
  const prune = () => {
    try {
      pruneAudit();
    } catch (error) {
      log.error("The audit log could not be pruned", { error }, "activity.prune");
    }
  };
  setTimeout(prune, 60_000).unref();
  setInterval(prune, DAY).unref();
}
