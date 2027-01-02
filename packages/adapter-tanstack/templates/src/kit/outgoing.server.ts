// Smithable app kit: outgoing mail and calls (docs/design/integrations.md §4.1, §4.1b). A change
// that someone is to hear about writes its mail, or its call to a named target, into an outbox
// table in the change's own transaction, so there is nothing sent for a change that did not
// happen and no change without what it sends; it is sent after, and what cannot be sent is tried
// again with growing pauses for a day, then given up and shown in Activity, where an
// administrator can send it again. A call is signed with its target's secret.
import { createHmac, randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { and, count, eq, gt, isNotNull, isNull, lte } from "drizzle-orm";
import { db } from "#/db";
import { auditLog, outgoingCall, outgoingMail } from "#/db/schema";
import { AccessDenied, Conflict, type Viewer } from "./access";
import { audit } from "./audit.server";
import { post, proxied, proxyRefusal } from "./call.server";
import { dayText } from "./format";
import { log } from "./log.server";
import { type Mail, mailAddress, mailConfigured, noMailbox, refusedBy, sendMail } from "./mail";
import {
  notAllowed,
  pauseAfter,
  privateAddress,
  stopping,
  targetSettings,
  withoutTokens,
} from "./outgoing";
import { timerMessage } from "./timer-work.server";
import { outsideTrace } from "./trace.server";
import { w } from "./words";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** The database, or a transaction in it: what a mail or a call is queued with. */
type Writer = {
  insert<T extends typeof outgoingMail | typeof outgoingCall>(
    table: T,
  ): { values(row: T["$inferInsert"]): { run(): unknown } };
};

/** Someone to mail: a user (by id, so their own change can be told apart) or an address. */
export interface Recipient {
  id?: string | null;
  email?: string | null;
  /** A user's own language, in an app of several (docs/design/languages.md §3.3). */
  language?: string | null;
  /** A number on the record, for a text (notifications.md §5); a user's own is looked up. */
  phone?: string | null;
  /** Nobody's address (roleMail): its mail is kept in the Outbox and never sent, later either. */
  standIn?: true;
}

/** What happened to which record, and how the mail shows it. */
export interface Happening {
  /** The entry's name in the spec, e.g. bookingMade. */
  entry: string;
  /** The record's model and id; none for a custom action's or custom code's mail. */
  model: string | null;
  record: number | null;
  subject: string;
  /** The content file's text, above the record. */
  text?: string;
  /** The record's fields as its page shows them: label and formatted value. */
  fields: [string, string][];
  /** The record's page, e.g. /bookings/12. */
  link?: string;
  /** A reply's own words: the mail is them alone (and the content file's text), a letter. */
  letter?: string;
  /** A mail of a record's thread (docs/design/mail-threads.md §4). */
  thread?: Thread;
  /**
   * The link to a copy of the record's document for one recipient (record-documents.md §5): its
   * address stands where the texts say {view}, made when the mail to them is queued.
   */
  view?: (email: string) => string;
  /** The link to pay for the record (payments.md §4.1), one per recipient, where the texts say {pay}. */
  pay?: (email: string) => string;
  /** While making up missed notices, take this recipient in the same transaction as the queue row. */
  claimRecipient?: (channel: "mail" | "push" | "sms", recipient: string) => boolean;
  /* reply-to */
  /** Where a reply goes: one address from the record (reply-to.ts); without it, the app's own. */
  replyTo?: string;
  /* end-reply-to */
}

/** Where a mail's text says {view}, until each recipient's own address is put in its place. */
export const VIEW_MARK = "\u0000view\u0000";
/** Where a mail's text says {pay}, likewise. */
export const PAY_MARK = "\u0000pay\u0000";

/** What a push or a text says of a mail with {view} or {pay}: nothing where a link would stand. */
export function unviewed(happening: Happening): Happening {
  const { view: _view, pay: _pay, ...rest } = happening;
  const without = (s: string) => s.split(VIEW_MARK).join("").split(PAY_MARK).join("");
  return {
    ...rest,
    subject: without(rest.subject),
    ...(rest.text !== undefined ? { text: without(rest.text) } : {}),
  };
}

/** Where a thread mail belongs: its tag, the ids it answers, where a reply goes, and its own id kept. */
export interface Thread {
  /** At the end of the subject, e.g. "[Harbour Support #12]". */
  tag: string;
  inReplyTo?: string;
  /** The thread's ids, oldest first. */
  references: string[];
  replyTo?: string;
  keep(messageId: string): void;
}

/**
 * A new message id at the sender's own domain, with its angle brackets. Kept with the mail, so one
 * that goes twice (stopped before its result was written) is the same mail to who gets it.
 */
function messageId(): string {
  const domain = /@([^@\s]+)$/.exec(mailAddress() ?? "")?.[1] ?? "localhost";
  return `<${randomUUID()}@${domain}>`;
}

/** The address the app's own pages are at, for the link in a mail. */
function base(): string {
  return process.env.BETTER_AUTH_URL ?? (import.meta.env.DEV ? "http://localhost:3000" : "");
}

/** A record page's full address, for the link in a mail and the `{link}` placeholder; nothing without a base. */
export function linkTo(path: string | undefined, at = base()): string {
  return path && at ? `${at.replace(/\/$/, "")}${path}` : "";
}

/** The mail's text: the content file's words, the record's fields, a link to it. */
export function mailText(happening: Happening, at = base()): string {
  const link = linkTo(happening.link, at);
  return [
    happening.text,
    happening.fields.map(([label, value]) => `${label}: ${value}`).join("\n"),
    link ? `${w.openIt}: ${link}` : undefined,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * The fields a mail lists under its text (outgoing-templates.md §2): the entry's `show` in its
 * order, none, or all of the record page's; with `previous`, a listed field with another value
 * before the change says what it was.
 */
export function shownFields(
  labels: [string, string][],
  values: Record<string, string>,
  before: Record<string, string> | undefined,
  show?: string[] | "none",
  previous?: boolean,
): [string, string][] {
  if (show === "none") return [];
  const names = show ?? labels.map(([name]) => name);
  return names.map((name) => {
    const now = values[name] ?? "";
    const was = before?.[name];
    const label = labels.find(([n]) => n === name)?.[1] ?? name;
    return [label, previous && was !== undefined && was !== now ? `${now} (${w.was} ${was})` : now];
  });
}

/** A worked-out field a mail names: its name, label, how to work it out, how its page writes it. */
export type Worked = [
  name: string,
  label: string,
  value: () => unknown,
  written: (value: unknown) => string,
];

/**
 * The worked-out values a mail names (record-documents.md §3), worked out now, in the change's
 * transaction, and written as the record page writes them. One with no value (its formula fails,
 * or gives nothing) is empty in the mail's list, and refuses the change where the mail's own words
 * name it (`said`), so none goes out with a hole where an amount should be.
 */
export function workedOut(
  fields: Worked[],
  said: string[] = [],
): {
  labels: [string, string][];
  values: Record<string, string>;
} {
  const labels: [string, string][] = [];
  const values: Record<string, string> = {};
  for (const [name, label, value, written] of fields) {
    let v: unknown;
    try {
      v = value();
    } catch (error) {
      // A formula without a value gives null; one that fails is a fault, and nothing goes out on it.
      throw error instanceof Conflict ? error : new Conflict(`no-value:${label}`);
    }
    const text =
      v == null ||
      v === "" ||
      (typeof v === "number" && !Number.isFinite(v)) ||
      (v instanceof Date && Number.isNaN(v.getTime()))
        ? ""
        : written(v);
    if (!text.trim() && said.includes(name)) throw new Conflict(`no-value:${label}`);
    labels.push([name, label]);
    values[name] = text;
  }
  return { labels, values };
}

/** One record in a list mail (docs/design/reports.md §2.2): as a record's own mail shows it. */
export interface ListRow {
  title: string;
  labels: [string, string][];
  values: Record<string, string>;
  link?: string;
}

/**
 * A list mail's table in plain text: each record's title, its columns on a line, and a link to it.
 * A column that only repeats the title is left out; with no records, a line that says so.
 */
export function listText(rows: ListRow[], columns: string[], total: number, at = base()): string {
  if (!rows.length) return w.nothingListed;
  const table = rows
    .map((row) => {
      const cells = shownFields(row.labels, row.values, undefined, columns)
        .filter(([, value]) => value && value !== row.title)
        .map(([label, value]) => `${label}: ${value}`);
      return [row.title, cells.join(" · "), linkTo(row.link, at)].filter(Boolean).join("\n");
    })
    .join("\n\n");
  // Past the entry's limit the mail says how many it left out, never a silent cut.
  return total > rows.length ? `${table}\n\n${w.listedSome(rows.length, total)}` : table;
}

/** A day ("2026-11-04") as a list mail's {date} writes it. */
export function dayWords(day: string): string {
  return dayText(day);
}

/** Live in the app (live.server.ts), where the app has it: told of each mail queued. */
const hooks = globalThis as {
  /** Push's lane in the outbox, and its Send again (push.server.ts). */
  appPushLane?: (now: number) => Promise<number>;
  appPushAgain?: (id: number, viewer: Viewer) => boolean;
  /** Texts' lane and Send again (sms.server.ts). */
  appSmsLane?: (now: number) => Promise<number>;
  appSmsAgain?: (id: number, viewer: Viewer) => boolean;
  appOnQueued?: (
    proof: { table: "mail" | "push"; id: number },
    to: { id?: string | null; email: string },
    happening: Happening,
  ) => void;
};

/**
 * Queues the mail to each recipient with an address, in the change's transaction. The person
 * whose change it is is not told about their own change; a confirmation of what they created is
 * theirs (`own`). A visitor's change (no one signed in) mails only the app's users, never an
 * address typed into the record: otherwise a contact form would send anyone's text anywhere.
 * Answers how many it queued.
 */
export function queueMail(
  tx: Writer & Parameters<typeof audit>[0],
  viewer: Viewer | null,
  happening: Happening,
  to: Recipient[],
  own = false,
  onNew?: () => void,
): number {
  const thread = happening.thread;
  const text =
    happening.letter !== undefined
      ? [happening.text, happening.letter].filter(Boolean).join("\n\n")
      : mailText(happening);
  const subject = thread ? `${happening.subject} ${thread.tag}` : happening.subject;
  const sent = new Set<string>();
  for (const person of to) {
    const email = person.email?.trim();
    const key = email?.toLowerCase();
    if (!email || !key || sent.has(key)) continue;
    if (!viewer && !person.id) continue;
    if (!own && viewer && (person.id === viewer.id || key === viewer.email.toLowerCase())) continue;
    if (happening.claimRecipient && !happening.claimRecipient("mail", key)) continue;
    sent.add(key);
    const fresh = timerMessage(["mail", key, happening.model, happening.record], () => {
      // Each recipient's own links: to the sent copy where the texts say {view}, to pay where {pay}.
      const address = happening.view?.(email);
      const paying = happening.pay?.(email);
      const at = (s: string) => {
        const viewed = address === undefined ? s : s.split(VIEW_MARK).join(address);
        return paying === undefined ? viewed : viewed.split(PAY_MARK).join(paying);
      };
      const id = messageId();
      const queued = tx
        .insert(outgoingMail)
        .values({
          entry: happening.entry,
          model: happening.model,
          recordId: happening.record,
          to: email,
          subject: at(subject),
          text: at(text),
          messageId: id,
          ...(thread
            ? {
                inReplyTo: thread.inReplyTo ?? null,
                references: thread.references.join(" ") || null,
                replyTo: thread.replyTo ?? null,
              }
            : {}),
          /* reply-to */
          ...(happening.replyTo ? { replyTo: happening.replyTo } : {}),
          /* end-reply-to */
          // Done at once: whatever mail server the app is started with later, it is never due.
          ...(person.standIn ? { sentAt: new Date() } : {}),
        })
        .run() as { lastInsertRowid?: number | bigint } | undefined;
      if (queued?.lastInsertRowid !== undefined && !person.standIn)
        hooks.appOnQueued?.(
          { table: "mail", id: Number(queued.lastInsertRowid) },
          { id: person.id, email },
          happening,
        );
      thread?.keep(id);
      if (person.standIn)
        audit(tx, null, {
          action: "kept in the preview",
          model: happening.model ?? undefined,
          record: happening.record ?? undefined,
          details: { outgoing: happening.entry, email },
        });
    });
    if (fresh) {
      onNew?.();
      sendSoon();
    }
  }
  return sent.size;
}

/**
 * Whom a role's mail goes to. In development, while nobody has the role, the account its sign-in
 * button would make: a form tried before anyone has signed in then leaves the mail in the Outbox.
 * Never where mail leaves the machine, nor in a release; and the mail itself is never sent (standIn).
 */
export function roleMail(
  people: Recipient[],
  role: string | undefined,
  domain: string,
): (Recipient & { role?: string | null })[] {
  if (people.length || !role || !import.meta.env.DEV || mailConfigured()) return people;
  const name = `dev-${role}`.toLowerCase();
  return [{ id: name, email: `${name}@${domain}`, role, standIn: true }];
}

/**
 * Says in Activity, in the change's transaction, that a mail for a role had nobody to go to: no
 * user has the role yet, as before the first sign-in. It is not sent later, and to nobody else.
 */
export function mailedNobody(
  tx: Parameters<typeof audit>[0],
  viewer: Viewer | null,
  happening: Pick<Happening, "entry" | "model" | "record">,
  role: string,
): void {
  audit(tx, viewer, {
    action: "mail to nobody",
    model: happening.model ?? undefined,
    record: happening.record ?? undefined,
    details: { outgoing: happening.entry, role },
  });
}

/** A contact form's mail in the outbox. The colon keeps it apart: no entry in the spec has one. */
const CONTACT = ":contact";

/**
 * Queues a contact form's mail about the record it was kept as (contact.server.ts), so it is tried
 * again and shown in Activity like any other. Its recipient is the owner of the page's record.
 */
export function queueContact(mail: Mail, kept?: { model: string; record: number }): void {
  const to = String(mail.to);
  const fresh = db.transaction((tx) =>
    timerMessage(
      ["mail", to.trim().toLowerCase(), kept?.model ?? null, kept?.record ?? null],
      () => {
        tx.insert(outgoingMail)
          .values({
            entry: CONTACT,
            model: kept?.model ?? null,
            recordId: kept?.record ?? null,
            to,
            subject: mail.subject,
            text: mail.text,
            messageId: messageId(),
            replyTo: mail.replyTo ?? null,
          })
          .run();
      },
    ),
  );
  if (fresh) sendSoon();
}

/** Queues the app's own mail that files wait for a reviewer (review-mail.server.ts). */
export function queueReview(mail: Pick<Mail, "subject" | "text"> & { to: string }): void {
  db.insert(outgoingMail)
    .values({ entry: ":review", ...mail, messageId: messageId() })
    .run();
  sendSoon();
}

/** A call to a named target: the record as the API gives it, with what happened and when. */
export interface Call {
  entry: string;
  /** The record's model and id; none for a custom action's or custom code's call. */
  model: string | null;
  record: number | null;
  target: string;
  /** The JSON sent, and signed. */
  body: string;
}

/** Queues the call in the change's transaction. */
export function queueCall(tx: Writer, call: Call): boolean {
  const fresh = timerMessage(["call", call.target, call.model, call.record], () => {
    tx.insert(outgoingCall)
      .values({
        entry: call.entry,
        model: call.model,
        recordId: call.record,
        target: call.target,
        body: call.body,
      })
      .run();
  });
  if (fresh) sendSoon();
  return fresh;
}

/**
 * Why the app will not call this address, or nothing: only http(s), never the app itself, and in
 * a release never a private or local network, so a wrong setting cannot make the app call the
 * machine it runs on or its neighbours. Development may call the machine itself (a test's
 * receiver).
 */
export async function refusedAddress(url: string): Promise<string | undefined> {
  let address: URL;
  try {
    address = new URL(url);
  } catch {
    return "it is not an address";
  }
  if (address.protocol !== "https:" && address.protocol !== "http:")
    return "it is not http or https";
  const own = process.env.BETTER_AUTH_URL;
  if (own && URL.canParse(own) && new URL(own).host === address.host) return "it is the app itself";
  // Behind an egress proxy the proxy checks the destination (and the app may not resolve names
  // itself); development may call the machine itself.
  if (import.meta.env.DEV || proxied(address)) return undefined;
  const host = address.hostname.replace(/^\[|\]$/g, "");
  const found = await lookup(host, { all: true }).catch(() => []);
  if (found.length === 0) return "it does not resolve";
  if (found.some((a) => privateAddress(a.address))) return "it is a private or local network";
  return undefined;
}

/**
 * The outbox's state, one per process: in development a regeneration evaluates this module again,
 * and two instances must not drain it side by side (each would send the same mail).
 */
type Outbox = {
  sending: boolean; // Retained while a pre-upgrade module may still be draining.
  mailSending?: boolean;
  callSending?: boolean;
  soon?: ReturnType<typeof setTimeout>;
  timers: ReturnType<typeof setTimeout>[];
  /**
   * Rows ("mail:<id>", "call:<id>") whose transport succeeded but whose result RECORD_TRIES writes
   * could not record: this process does not send them again. A restart forgets this, so such a
   * row may go once more then; the receiver's Idempotency-Key tells it a repeat.
   */
  unrecorded?: Set<string>;
};
const everyInstance = globalThis as { appOutbox?: Outbox };
everyInstance.appOutbox ??= { sending: false, timers: [] };
const outbox = everyInstance.appOutbox;

/** Sends a bounded batch of each transport; each has its own process-wide guard. */
export async function sendDue(now = Date.now()): Promise<number> {
  if (stopping()) return 0;
  const results = await Promise.allSettled([
    sendMails(now),
    drainCalls(now),
    // Pushes, where the app has them (src/kit/push.server.ts gives its lane when loaded).
    hooks.appPushLane?.(now) ?? Promise.resolve(0),
    hooks.appSmsLane?.(now) ?? Promise.resolve(0),
  ]);
  const failure = results.find((r) => r.status === "rejected");
  if (failure?.status === "rejected") throw failure.reason;
  return results.reduce((n, r) => n + (r.status === "fulfilled" ? r.value : 0), 0);
}

async function drainCalls(now: number): Promise<number> {
  if (outbox.sending || outbox.callSending) return 0;
  outbox.callSending = true;
  try {
    const result = await sendCalls(now);
    if (result.more) sendSoon();
    return result.done;
  } finally {
    outbox.callSending = false;
  }
}

const wordsOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** How often a result's write is tried before the row is given up: ten, about three minutes. */
const RECORD_TRIES = 10;

/**
 * A known transport result must be recorded before its lane can send again. A database pause
 * retries only this write, never the already completed external side effect; and never forever.
 * After RECORD_TRIES: a success that could not be recorded is given up through `failed` (the row
 * marked failed with the reason, in Activity, and remembered so it is not sent again); without
 * `failed` (a failure or a wait that could not be recorded) the row stays due, and the next drain
 * tries the transport again. Either way the lane goes on with the rest. `codes` says an error where
 * its words may not be shown or logged (a contact form's mail).
 */
async function recordDelivery(
  write: () => void,
  failed?: (why: string) => void,
  codes?: (error: unknown) => string,
): Promise<void> {
  let delay = 1000;
  for (let attempt = 1; ; attempt++) {
    try {
      write();
      return;
    } catch (error) {
      if (attempt === 1)
        log.error(
          "An outbox result is waiting for database write access",
          { error: codes ? codes(error) : error },
          "outbox.result",
          error,
        );
      if (attempt >= RECORD_TRIES) {
        const why = `The result was not recorded: ${(codes ?? wordsOf)(error)}`;
        if (!failed) {
          log.error(
            "An outbox result could not be recorded; the row stays due",
            { error: codes ? codes(error) : error },
            "outbox.result",
            error,
          );
          return;
        }
        try {
          failed(why);
        } catch (again) {
          log.error(
            "An outbox result could not be recorded",
            { error: codes ? codes(again) : again },
            "outbox.result",
            again,
          );
        }
        return;
      }
      // Holds a stop: what went out is written down before the process ends.
      await new Promise<void>((resolve) => setTimeout(resolve, delay));
      delay = Math.min(30_000, delay * 2);
    }
  }
}

async function sendMails(now: number): Promise<number> {
  if (outbox.sending || outbox.mailSending) return 0;
  outbox.mailSending = true;
  let done = 0;
  // More due than one batch: the rest goes at once after this one, not at the next tick.
  let more = false;
  try {
    // Oldest due first, bounded independently of the webhook transport.
    const due = db
      .select()
      .from(outgoingMail)
      .where(
        and(
          isNull(outgoingMail.sentAt),
          isNull(outgoingMail.failedAt),
          lte(outgoingMail.nextAt, new Date(now)),
        ),
      )
      .orderBy(outgoingMail.nextAt)
      .limit(BATCH)
      .all();
    more = due.length === BATCH;
    for (const mail of due) {
      if (stopping()) break;
      if (outbox.unrecorded?.has(`mail:${mail.id}`)) continue;
      const its = eq(outgoingMail.id, mail.id);
      // Its record was forgotten in the log since the batch was read: it is not sent.
      if (!db.select({ id: outgoingMail.id }).from(outgoingMail).where(its).get()) continue;
      const about = { model: mail.model ?? undefined, record: mail.recordId ?? undefined };
      // A visitor wrote it (queueContact): what a mail server says can repeat their address or words.
      const visitors = mail.entry === CONTACT;
      // An older version queued it as "contact", which an outgoing entry may be called too. Such a
      // row can be either: nothing of it is taken away, and what the mail server said stays codes.
      const codes = visitors || mail.entry === "contact" ? refusedBy : undefined;
      // A mail sent whose result cannot be recorded: not sent again by this process, and failed
      // with the reason in Activity.
      const giveUp = (why: string) => {
        outbox.unrecorded ??= new Set();
        outbox.unrecorded.add(`mail:${mail.id}`);
        db.transaction((tx) => {
          // Forgotten while it was on its way: no line names whom it went to.
          if (
            !tx.update(outgoingMail).set({ failedAt: new Date(), error: why }).where(its).run()
              .changes
          )
            return;
          audit(tx, null, {
            action: "mail not sent",
            ...about,
            details: { outgoing: mail.entry, email: mail.to, mail: mail.id, error: why },
          });
        });
      };
      try {
        await sendMail({
          to: mail.to,
          subject: mail.subject,
          text: mail.text,
          ...(mail.messageId ? { messageId: mail.messageId } : {}),
          ...(mail.inReplyTo ? { inReplyTo: mail.inReplyTo } : {}),
          ...(mail.references ? { references: mail.references } : {}),
          ...(mail.replyTo ? { replyTo: mail.replyTo } : {}),
        });
        await recordDelivery(
          () =>
            db.transaction((tx) => {
              // Delivered, the row no longer needs a working link; kept in the outbox, it is the
              // only copy and keeps it. What a visitor wrote is on the record it was kept as, and
              // goes when that goes: no second copy stays here.
              const text = visitors ? "" : withoutTokens(mail.text);
              const kept = tx
                .update(outgoingMail)
                .set({
                  sentAt: new Date(),
                  tries: mail.tries + 1,
                  ...(mailConfigured() ? { text, ...(visitors ? { replyTo: null } : {}) } : {}),
                })
                .where(its)
                .run().changes;
              audit(tx, null, {
                // The preview, like an app without mail settings, keeps its mail in the outbox.
                action: mailConfigured()
                  ? "mailed"
                  : import.meta.env.DEV
                    ? "kept in the preview"
                    : "kept in the outbox",
                ...about,
                // Forgotten while it was on its way: the line does not say whom it went to.
                details: { outgoing: mail.entry, ...(kept ? { email: mail.to } : {}) },
              });
            }),
          giveUp,
          codes,
        );
        done++;
      } catch (error) {
        const tries = mail.tries + 1;
        const why = (codes ?? wordsOf)(error);
        // Its day begins with the first try, however long it waited for that.
        const first = tries === 1;
        const late = noMailbox(error) || (!first && now - mail.createdAt.getTime() >= DAY);
        await recordDelivery(
          () =>
            db.transaction((tx) => {
              const kept = tx
                .update(outgoingMail)
                .set(
                  late
                    ? { tries, error: why, failedAt: new Date() }
                    : {
                        tries,
                        error: why,
                        nextAt: new Date(now + pauseAfter(tries)),
                        ...(first ? { createdAt: new Date(now) } : {}),
                      },
                )
                .where(its)
                .run().changes;
              if (!kept) return;
              if (late)
                audit(tx, null, {
                  action: "mail not sent",
                  ...about,
                  details: { outgoing: mail.entry, email: mail.to, mail: mail.id, error: why },
                });
              // Said at once, not after a day: it is tried again by itself. No mail server
              // words, and no `mail` id, which is what offers Send again.
              else if (first)
                audit(tx, null, {
                  action: "mail not sent yet",
                  ...about,
                  details: { outgoing: mail.entry, email: mail.to },
                });
            }),
          undefined,
          codes,
        );
        log.warn("A mail could not be sent", { mail: mail.id, tries, error: why }, "mail.send");
      }
    }
  } finally {
    outbox.mailSending = false;
  }
  if (more) sendSoon();
  return done;
}

/** How many mails, and then calls, one turn of the outbox takes. */
const BATCH = 50;

/** Sends what is due once the change that queued it is done, outside its request. */
export function sendSoon() {
  if (outbox.soon) return;
  outbox.soon = setTimeout(() => {
    outbox.soon = undefined;
    outsideTrace(() => {
      sendDue().catch((error) =>
        log.error("The outbox could not be sent", { error }, "outbox.send"),
      );
    });
  }, 0).unref?.();
}

/** What a call says while its target has no address or secret; given up, it says why instead. */
const WAITING = "waiting for its address";

/** How many calls wait for the target's address and secret: for the administrators' view of it. */
export function waitingCalls(target: string): number {
  return (
    db
      .select({ n: count() })
      .from(outgoingCall)
      .where(
        and(
          eq(outgoingCall.target, target),
          eq(outgoingCall.error, WAITING),
          isNull(outgoingCall.sentAt),
        ),
      )
      .get()?.n ?? 0
  );
}

const SENT_AGAIN = "call sent again";
const NOT_YET = "call not made yet";

/**
 * Whether the call's day of tries began in the last day, by its line in Activity: its first try
 * failed then, or an administrator sent it again.
 */
const begun = (call: number, now: number) =>
  [NOT_YET, SENT_AGAIN].some((action) =>
    db
      .select({ details: auditLog.details })
      .from(auditLog)
      .where(and(eq(auditLog.action, action), gt(auditLog.at, new Date(now - DAY))))
      .all()
      .some((line) => line.details?.call === call),
  );

/** Sends the calls that are due, signed; a target without its settings waits for them. */
async function sendCalls(now: number): Promise<{ done: number; more: boolean }> {
  let done = 0;
  const due = db
    .select()
    .from(outgoingCall)
    .where(
      and(
        isNull(outgoingCall.sentAt),
        isNull(outgoingCall.failedAt),
        lte(outgoingCall.nextAt, new Date(now)),
      ),
    )
    .orderBy(outgoingCall.nextAt)
    .limit(BATCH)
    .all();
  for (const call of due) {
    if (stopping()) break;
    if (outbox.unrecorded?.has(`call:${call.id}`)) continue;
    // Its record was forgotten in the log since the batch was read: it is not made.
    const its = eq(outgoingCall.id, call.id);
    if (!db.select({ id: outgoingCall.id }).from(outgoingCall).where(its).get()) continue;
    const settings = targetSettings(call.target);
    const url = process.env[settings.url];
    const secret = process.env[settings.secret];
    const about = { model: call.model ?? undefined, record: call.recordId ?? undefined };
    // A call made whose result cannot be recorded: not made again by this process, and failed
    // with the reason in Activity.
    const giveUp = (why: string) => {
      outbox.unrecorded ??= new Set();
      outbox.unrecorded.add(`call:${call.id}`);
      db.transaction((tx) => {
        tx.update(outgoingCall)
          .set({ failedAt: new Date(), error: why })
          .where(eq(outgoingCall.id, call.id))
          .run();
        audit(tx, null, {
          action: "call not made",
          ...about,
          details: { outgoing: call.entry, target: call.target, call: call.id, error: why },
        });
      });
    };
    if (!url || !secret) {
      // The preview has no addresses for its connections (and no internet): the call is
      // skipped, once, and Activity says so. A published app waits for the settings instead.
      if (import.meta.env.DEV)
        await recordDelivery(() =>
          db.transaction((tx) => {
            tx.update(outgoingCall)
              .set({ failedAt: new Date(), error: "skipped in the preview" })
              .where(eq(outgoingCall.id, call.id))
              .run();
            audit(tx, null, {
              action: "skipped in the preview",
              ...about,
              details: { outgoing: call.entry, target: call.target },
            });
          }),
        );
      // Wait for configuration without repeatedly filling the due batch. Activity says so once,
      // when the first call begins to wait.
      else
        await recordDelivery(() =>
          db.transaction((tx) => {
            const first = waitingCalls(call.target) === 0;
            tx.update(outgoingCall)
              .set({ nextAt: new Date(now + 10 * MINUTE), error: WAITING })
              .where(eq(outgoingCall.id, call.id))
              .run();
            if (first)
              audit(tx, null, { action: "calls waiting", details: { target: call.target } });
          }),
        );
      continue;
    }
    // Not by the target's limits: given up at once, never tried again by itself.
    const limit = notAllowed(call, process.env[settings.only], process.env[settings.since]);
    if (limit) {
      await recordDelivery(() =>
        db.transaction((tx) => {
          tx.update(outgoingCall)
            .set({ failedAt: new Date(), error: `Not sent: ${limit}.` })
            .where(eq(outgoingCall.id, call.id))
            .run();
          audit(tx, null, {
            action: "call not made",
            ...about,
            details: {
              outgoing: call.entry,
              target: call.target,
              call: call.id,
              error: `Not sent: ${limit}.`,
            },
          });
        }),
      );
      continue;
    }
    let status: number | undefined;
    // The waiting marker must not remain while a request is in flight: the retention
    // job may otherwise give up and remove this call while its transport is running.
    if (call.error === WAITING)
      db.update(outgoingCall).set({ error: null }).where(eq(outgoingCall.id, call.id)).run();
    try {
      const refused = await refusedAddress(url);
      if (refused) throw new Error(`The address of ${call.target} is refused: ${refused}.`);
      // Connected only to an address the guard checked, looked up for this try (call.server.ts).
      status = await post(
        url,
        {
          "Content-Type": "application/json",
          "X-Event": call.entry,
          // The same on every try of this call, Send again included, so a receiver that got it once
          // can tell a repeat: nothing changes a call's createdAt.
          "Idempotency-Key": `${call.id}-${call.createdAt.getTime()}`,
          "X-Signature-256": `sha256=${createHmac("sha256", secret).update(call.body).digest("hex")}`,
        },
        call.body,
      );
      if (status < 200 || status >= 300) throw new Error(`${call.target} answered ${status}.`);
      await recordDelivery(
        () =>
          db.transaction((tx) => {
            tx.update(outgoingCall)
              .set({ sentAt: new Date(), tries: call.tries + 1, status })
              .where(eq(outgoingCall.id, call.id))
              .run();
            audit(tx, null, {
              action: "called",
              ...about,
              details: { outgoing: call.entry, target: call.target, status },
            });
          }),
        giveUp,
      );
      done++;
    } catch (error) {
      const tries = call.tries + 1;
      // The hosted service's egress proxy (a hosted app): 407 is a credential from before the app
      // started again and 429 the day's calls used up, both tried again soon; 403 is an address not
      // connected yet, which waits for the owner.
      const refused = proxyRefusal(error);
      const why =
        refused === 403
          ? `The hosted service does not let the app call ${call.target}: connect its address on the project's Connections page.`
          : refused === 429
            ? "The app's calls for today are used up; tried again in ten minutes."
            : refused === 407
              ? "The app had started again; tried again in a minute."
              : error instanceof Error
                ? error.message
                : String(error);
      const pause = refused === 407 ? MINUTE : refused === 429 ? 10 * MINUTE : pauseAfter(tries);
      const first = tries === 1;
      const late = !first && now - call.createdAt.getTime() >= DAY && !begun(call.id, now);
      await recordDelivery(() =>
        db.transaction((tx) => {
          tx.update(outgoingCall)
            .set(
              late
                ? { tries, status, error: why, failedAt: new Date() }
                : { tries, status, error: why, nextAt: new Date(now + pause) },
            )
            .where(eq(outgoingCall.id, call.id))
            .run();
          if (late)
            audit(tx, null, {
              action: "call not made",
              ...about,
              details: { outgoing: call.entry, target: call.target, call: call.id, error: why },
            });
          // Said at once, as of a mail: it is tried again by itself, for a day from now.
          else if (first)
            audit(tx, null, {
              action: NOT_YET,
              ...about,
              details: { outgoing: call.entry, target: call.target, call: call.id },
            });
        }),
      );
      log.warn(
        "A call could not be made",
        { call: call.id, target: call.target, tries, error: why },
        "call.send",
      );
    }
  }
  return { done, more: due.length === BATCH };
}

/**
 * "Send again" on a mail, call, push or text that was given up (administrators): tried again from
 * now, for a day, with a line in Activity of who asked. A mail's day starts with its createdAt, set again here and at its first failure; a call's
 * createdAt is in its Idempotency-Key, so its day starts with the line in Activity.
 */
export function sendAgain(
  viewer: Viewer | null,
  again: { mail: number } | { call: number } | { push: number } | { sms: number },
): void {
  if (viewer?.role !== "admin") throw new AccessDenied(viewer !== null);
  if ("push" in again) return void (hooks.appPushAgain?.(again.push, viewer) && sendSoon());
  if ("sms" in again) return void (hooks.appSmsAgain?.(again.sms, viewer) && sendSoon());
  const fresh = {
    failedAt: null,
    error: null,
    tries: 0,
    nextAt: new Date(),
  };
  const changed =
    "mail" in again
      ? db.transaction((tx) => {
          const givenUp = and(eq(outgoingMail.id, again.mail), isNotNull(outgoingMail.failedAt));
          const mail = tx.select().from(outgoingMail).where(givenUp).get();
          if (!mail) return 0;
          audit(tx, viewer, {
            action: "mail sent again",
            model: mail.model ?? undefined,
            record: mail.recordId ?? undefined,
            details: { outgoing: mail.entry, email: mail.to, mail: mail.id },
          });
          return tx
            .update(outgoingMail)
            .set({ ...fresh, createdAt: new Date() })
            .where(givenUp)
            .run().changes;
        })
      : db.transaction((tx) => {
          // Only one given up: not sent, under way or waiting for its address.
          const givenUp = and(eq(outgoingCall.id, again.call), isNotNull(outgoingCall.failedAt));
          const call = tx.select().from(outgoingCall).where(givenUp).get();
          if (!call) return 0;
          audit(tx, viewer, {
            action: SENT_AGAIN,
            model: call.model ?? undefined,
            record: call.recordId ?? undefined,
            details: { outgoing: call.entry, target: call.target, call: call.id },
          });
          return tx.update(outgoingCall).set(fresh).where(givenUp).run().changes;
        });
  if (!changed) return;
  // One that went without its result being recorded is held back from a retry, not from a person.
  outbox.unrecorded?.delete("mail" in again ? `mail:${again.mail}` : `call:${again.call}`);
  sendSoon();
}

// What was queued before a restart goes out after it; then every minute, for the retries. A
// module evaluated again replaces the timers of the one before, never adds to them.
if (import.meta.env.SSR) {
  for (const timer of outbox.timers) clearTimeout(timer);
  if (outbox.soon) clearTimeout(outbox.soon);
  outbox.soon = undefined;
  outbox.timers = [setTimeout(sendSoon, 5_000), setInterval(sendSoon, MINUTE)];
  for (const timer of outbox.timers) timer.unref?.();
}
