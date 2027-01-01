// Incoming calls (docs/design/integrations.md §3): a route per entry at /incoming/<name> that
// checks the caller's secret or signature, answers a repeat as received, and adds the record
// (through the model's schema and data function, as the entry's role) or hands the call to the
// project's code in src/custom/incoming/.
import {
  type FieldIR,
  humanize,
  type IncomingIR,
  type IncomingMailIR,
  type IncomingValueIR,
  kebab,
  type ModelIR,
  type SpecIR,
} from "@smithable/core";
import { emptyAsNone, formulaCompiler } from "./formulas.js";
import {
  dataKey,
  HEADER,
  indent,
  modelNamed,
  names,
  SCHEMA_IMPORT,
  storedLiteral,
  type Texts,
  tableRef,
} from "./shared.js";

/** The setting that holds an entry's secret: INCOMING_MONITORDOWN_SECRET. */
export const incomingSecret = (incoming: IncomingIR) =>
  `INCOMING_${incoming.name.toUpperCase()}_SECRET`;

/**
 * Calls acted on, by their id, for a day: a service's retry is not a second record. The id is
 * taken before the call is acted on, and the index is unique, so two deliveries of one id at the
 * same moment cannot both act.
 */
export const INCOMING_SEEN_TABLE = `export const incomingSeen = sqliteTable(
  "incoming_seen",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    /** The incoming entry's name, and the call's own id (Idempotency-Key, the entry's id, or a mail's Message-ID). */
    name: text().notNull(),
    key: text().notNull(),
    at: integer({ mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
    /** False while the first call is still being handled: a repeat then is asked to come back, not told it is done (T2187). Rows from before were all done. */
    done: integer({ mode: "boolean" }).notNull().default(true),
  },
  (t) => [uniqueIndex("incoming_seen_key").on(t.name, t.key)],
);`;

/**
 * The message ids of each threaded record's mails, sent and received (docs/design/mail-threads.md
 * §3): a reply's In-Reply-To or References finds its record here. Ids keep their angle brackets.
 */
export const MAIL_THREADS_TABLE = `export const mailThreads = sqliteTable(
  "mail_threads",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    /** The record the thread is about: the model an incoming mail entry creates, and its id. */
    model: text().notNull(),
    recordId: integer().notNull(),
    messageId: text().notNull(),
    /** A mail that came in, not one the app sent. */
    received: integer({ mode: "boolean" }).notNull().default(false),
    /** A received mail's sender, in lower case, kept only when the record knew that sender as the
     * mail joined (its own address, or an earlier sender kept here): only these count later (T3002). */
    sender: text(),
    at: integer({ mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  },
  (t) => [index("mail_threads_message").on(t.messageId), index("mail_threads_record").on(t.model, t.recordId)],
);`;

/** What makes a template's text a stored value, by name: a route holds those it uses. */
const COERCES = {
  number: "Number(text)",
  whole: "Math.trunc(Number(text))",
  cents: "Math.round(Number(text) * 100)",
  moment: "new Date(text)",
};

/** One thing wrong with a call's values, as code on the check's issue `i`. */
const wrong = (missed: Missed) => {
  const plain = '`${i.path.join(".")}: ${i.message}`';
  if (!missed.size) return plain;
  const said = [...missed].map(
    ([key, label]) => `${key}: w.requiredValue(${JSON.stringify(label)})`,
  );
  return `(i.message.endsWith("null") && ({ ${said.join(", ")} } as Record<string, string>)[String(i.path[0])]) || ${plain}`;
};

/** A template's text as the field's stored value: numbers, cents, yes/no, a date and time. */
function coerced(field: FieldIR, text: string, used: Set<string>): string {
  const by = (name: keyof typeof COERCES) => {
    used.add(name);
    return `${name}(${text})`;
  };
  if (field.type.kind !== "scalar") return emptyAsNone(field, text) ?? text;
  switch (field.type.name) {
    case "int":
      return by("whole");
    case "decimal":
      return by("number");
    case "money":
      return by("cents");
    case "bool":
      return `${text} === "true"`;
    case "datetime":
      return by("moment");
    default:
      return emptyAsNone(field, text) ?? text;
  }
}

/** The required fields whose formula may have no value, with the label its refusal names. */
type Missed = Map<string, string>;

/** A value an entry sets, as code: a literal, a formula on `row`, or a filled-in template. */
function valueCode(
  model: ModelIR,
  ir: SpecIR,
  v: IncomingValueIR,
  used: Set<string>,
  t: Texts,
  missed?: Missed,
): string {
  const field = model.fields.find((f) => f.name === v.field) as FieldIR;
  if ("template" in v)
    return `${field.name}: ${coerced(field, `fill(${JSON.stringify(v.template)}, body)`, used)},`;
  if ("value" in v) return `${field.name}: ${storedLiteral(field, v.value, ir.app.timezone)},`;
  const { given, mayMiss } = formulaCompiler(model, ir);
  const value = given(field, v.formula, "row", true);
  if (!mayMiss(field, v.formula)) return `${field.name}: ${value},`;
  const label = t.field(model, field).label ?? humanize(field.name);
  // Said by the call's own check of its values, or, with none, where it is worked out.
  missed?.set(field.name, label);
  return `${field.name}: ${missed ? value : `filled(${value}, ${JSON.stringify(label)})`},`;
}

/** Where a mail's parts go in a record of `model`: the address, the subject, the text, the files. */
function mailLinesOf(mail: IncomingMailIR, model: ModelIR): string[] {
  const files = mail.attachments
    ? model.fields.find((f) => f.name === mail.attachments)
    : undefined;
  return [
    ...(mail.from ? [`${mail.from}: address(mail.from),`] : []),
    ...(mail.subject ? [`${mail.subject}: text(mail.subject),`] : []),
    ...(mail.body ? [`${mail.body}: bodyOf(mail),`] : []),
    ...(files
      ? [
          `${files.name}: ${files.type.kind === "scalar" && files.type.name === "files" ? "files" : "(files[0] ?? null)"},`,
        ]
      : []),
  ];
}

/** A text as a template literal's own part: backticks, backslashes and ${ kept literal. */
const literal = (s: string) => s.replace(/[\\`]/g, "\\$&").replace(/\$\{/g, "\\${");

/**
 * What the signature is of, as code over `raw` (the body) and `stamp` (the call's time):
 * "{body}" is the body itself; "v0:{timestamp}:{body}" a template literal.
 */
function signedCode(text: string): string {
  if (text === "{body}") return "raw";
  const parts = text.split(/(\{\s*(?:body|timestamp)\s*\})/);
  const code = parts
    .map((p, i) => (i % 2 ? (p.includes("body") ? "${raw}" : "${stamp}") : literal(p)))
    .join("");
  return `\`${code}\``;
}

/** Whether an entry gives a field the app fills (`by: app`), which the form's schema leaves out. */
const fillsApp = (model: ModelIR, fields: (string | undefined)[]) =>
  model.fields.some((f) => f.byApp && !f.sequence && fields.includes(f.name));

/**
 * The id a call is known by for a day, as code. A signed call's is what is signed, since the signed
 * text always takes the body: the value `id` names in it, or, where that is missing or not named,
 * the signature itself (of the body, with the time where one is signed). A header the signature
 * leaves out (Idempotency-Key) never stands in for it: a replay with another header is still a
 * repeat. An unsigned call's is the header, else what the entry names.
 */
function dedupeKey(incoming: IncomingIR): string {
  const named = incoming.id ? `fill(${JSON.stringify(incoming.id)}, body)` : "";
  if (incoming.signed) return named ? `${named} || \`sig:\${given}\`` : "`sig:${given}`";
  const own = named || (incoming.mail ? "mailKey(body as Mail)" : '""');
  return `request.headers.get("idempotency-key") ?? ${own}`;
}

export function incomingRoute(incoming: IncomingIR, ir: SpecIR, t: Texts): string {
  const model = incoming.create ? modelNamed(ir, incoming.create) : undefined;
  const n = model ? names(model, t) : undefined;
  const header = (
    incoming.header ?? (incoming.signed ? "X-Signature-256" : "Authorization")
  ).toLowerCase();
  // A mail's parts go to the fields "fields" names; attachments are saved as uploads are.
  const mailFields = incoming.mail ?? {};
  const attachmentsField = mailFields.attachments
    ? model?.fields.find((f) => f.name === mailFields.attachments)
    : undefined;
  const mailLines = incoming.mail && model ? mailLinesOf(incoming.mail, model) : [];
  const given = [...incoming.set.map((v) => v.field), ...Object.values(mailFields)];
  const checks = n && model && (fillsApp(model, given) ? n.settable : n.schema);
  // The parts a template's text is made a value with (COERCES), in the entry and in a reply.
  const used = new Set<string>();
  const missed: Missed = new Map();
  const lines = [
    ...incoming.set.map((v) => valueCode(model as ModelIR, ir, v, used, t, missed)),
    ...mailLines,
  ];
  // A mail of one of its records' threads (mail-threads.md §3): a record of the reply model.
  const reply = incoming.reply && model && n ? replyParts(incoming, model, ir, t, used) : undefined;
  const replyMail = incoming.reply?.mail ?? {};
  const saves = Boolean(attachmentsField || reply?.files);
  const usesFill =
    incoming.id !== undefined ||
    [...incoming.set, ...(incoming.reply?.set ?? []), ...(incoming.reply?.update ?? [])].some(
      (v) => "template" in v,
    );
  // A setup check reads one value of the body; a template fills many.
  const usesAt = usesFill || incoming.challenge !== undefined;
  const stamp = incoming.signed?.timestamp;
  // A formula on the record reads fields of an empty one: only when one does.
  const readsRow = lines.some((l) => /\brow\b/.test(l));
  const usesF = [...lines, ...(reply?.code ? [reply.code] : [])].some((l) => l.includes("F."));
  return `${HEADER}// Incoming call "${incoming.name}" (the spec's incoming): another service calls this address
// with its secret${incoming.signed ? ` (a sha256 signature of the body${stamp ? " and the call's time" : ""})` : ""}; the secret is the setting ${incomingSecret(incoming)}.
import { createHash, ${incoming.signed ? "createHmac, " : ""}timingSafeEqual } from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { and, ${reply ? "asc, " : ""}eq, gte${reply ? ", inArray" : ""}, lt, or } from "drizzle-orm";
import { ZodError } from "zod";
import { db } from "#/db";
import { auditLog, incomingSeen${reply ? ", mailThreads" : ""} } from "#/db/schema";
import { AccessDenied, Conflict, type Viewer } from "#/kit/access";
import { boundedBody, BodyLimit } from "#/kit/bounded-body";${n ? "" : '\nimport { asCaller, type Caller } from "#/kit/caller.server";\nimport { type Claim, claimOf } from "#/kit/together.server";'}${n ? '\nimport { committed } from "#/generated/hooks";' : ""}
${
  n && model
    ? `import { ${n.data} } from "#/generated/${kebab(model.name)}.server";
import { ${[...new Set([checks, ...(reply?.checks ?? [])])].join(", ")} } from "#/generated/${kebab(model.name)}.schema";`
    : `import { handle } from "#/custom/incoming/${kebab(incoming.name)}";`
}${reply?.imports ?? ""}${usesF ? '\nimport { F } from "#/kit/formula";' : ""}${missed.size || reply?.missed.size ? '\nimport { w } from "#/kit/words";' : ""}${saves ? '\nimport { discardUploads, storeUpload } from "#/kit/receipts.server";\nimport { BadFile, FILE_MAX_BYTES, release, reserveUpload, saveFile, scanned, type StoredFile } from "#/kit/uploads";' : ""}
import { app } from "#/generated/app";
import { log } from "#/kit/log.server";
import { BadInput, ${reply?.code.includes(": filled(") ? "filled, " : ""}Gone, NotFound } from "#/kit/refusal";
import { instantOf, wallTime } from "#/kit/zoned";

const NAME = ${JSON.stringify(incoming.name)};
const DAY = 86_400_000;
/** A first call still pending after this long was left by a process that stopped: its id may be taken again. */
const PENDING = 10 * 60_000;${
    saves
      ? `
/** At most this many attachments on one mail. */
const ATTACHMENTS_MAX = 10;
/** The body's bound while it is read: the attachments at FILE_MAX_BYTES each in base64 (four characters for three bytes, 3% for line wrapping) and a megabyte for the rest. */
const BODY_MAX = ATTACHMENTS_MAX * Math.ceil((FILE_MAX_BYTES / 3) * 4 * 1.03) + 1_000_000;`
      : `
/** The body's bound while it is read: a megabyte. */
const BODY_MAX = 1_000_000;`
  }
/** The call acts as this role; nothing it adds is anyone's own (a "key:" id owns nothing, as a key's). */
const caller: Viewer = { id: "key:incoming-${incoming.name}", name: NAME, email: "", role: ${JSON.stringify(incoming.as)} };

// Only fixed reasons reach the logs. The caller's headers, body and thrown errors can all hold private data.
const reported = new Map<string, string>();
function report(reason: string, failed = false) {
  const action = failed ? "failed to handle incoming calls" : "refused incoming calls";
  const details = { incoming: NAME, error: reason };
  if (failed) log.error(action, details, "incoming.call");
  else log.warn(action, details);
  try {
    const at = new Date();
    const day = wallTime(at, app.timeZone).slice(0, 10);
    if (reported.get(reason) === day) return;
    const start = instantOf(day + "T00:00", app.timeZone);
    // Remember across restarts. Write directly so even the request's address and browser stay out.
    db.transaction((tx) => {
      const prior = tx.select({ id: auditLog.id }).from(auditLog)
        .where(and(gte(auditLog.at, start), eq(auditLog.action, action), eq(auditLog.details, details))).get();
      if (!prior) tx.insert(auditLog).values({ at, who: "the app", action, details }).run();
    }, { behavior: "immediate" });
    reported.set(reason, day);
  } catch (error) {
    // A database fault must not change the answer or prevent a later attempt to report it.
    log.error("Could not record an incoming call in Activity", { incoming: NAME }, "incoming.activity", error);
  }
}

const reasons: Record<number, string> = {
  400: "the body is not JSON",
  401: "wrong secret or signature",
  403: "the role is not allowed",
  413: "the body or its attachments could not be accepted",
  422: "the app refused the values",
  500: "the app could not handle the call",
};
function answer(status: number, body: unknown, headers: Record<string, string> = {}, reason = reasons[status]) {
  if (reason) report(reason, status >= 500);
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}
/** A repeat while the first call is still being handled: asked to come back, never told it is done. */
const pending = () => answer(409, { error: "This call is still being handled. Send it again shortly.", pending: true }, { "retry-after": "30" });
/** This call's id taken over by a later one (it was pending too long): what this call would write is refused.
 * A Conflict, so the data layer's refusal passes it on as it is (T2408). */
class ClaimLost extends Conflict {}
type SeenTx = Parameters<Parameters<typeof db.transaction>[0]>[0];${
    n
      ? ""
      : `
/**
 * The project's handle, as called: the claim is a third argument a handle written before it may
 * leave out (T2277). together takes it as it is; a handle from before calls it with its transaction.
 */
const handled = handle as (body: unknown, caller: Caller | null, claim: Claim & ((tx: SeenTx) => void)) => Promise<void>;`
  }
// Both sides hashed first: the same length whatever was sent, so the compare tells nothing of it.
const digest = (s: string) => createHash("sha256").update(s).digest();
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));
${
  usesAt
    ? `/** A value of the call's ${incoming.body === "form" ? "body" : "JSON"} by its path ("check.name", "items.0.id"), as text; missing is "". */
const at = (body: unknown, path: string): string => {
  let v: unknown = body;
  // The call's own keys only, never what objects inherit ("constructor", "__proto__").
  for (const part of path.split(".")) v = v !== null && typeof v === "object" && Object.hasOwn(v, part) ? (v as Record<string, unknown>)[part] : undefined;
  return v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
};`
    : ""
}${
  usesFill
    ? `
const fill = (template: string, body: unknown) =>
  template.replace(/\\{([^{}]+)\\}/g, (_, path: string) => at(body, path.trim()));`
    : ""
}${
  incoming.mail
    ? `
/** The mail a host passes on: from, to, subject, text, html, attachments ({ name, type, data }). */
type Mail = { from?: unknown; to?: unknown; date?: unknown; subject?: unknown; text?: unknown; html?: unknown; attachments?: unknown; messageId?: unknown${reply ? "; inReplyTo?: unknown; references?: unknown; autoSubmitted?: unknown" : ""} };
const text = (v: unknown) => (typeof v === "string" ? v : "");
/** A mail's id: its Message-ID, or without one a digest of what it is (sender, date, subject, text), so a mail delivered twice is still one. */
const mailKey = (mail: Mail) =>
  text(mail.messageId) || \`sha256:\${createHash("sha256").update(JSON.stringify([mail.from, mail.date, mail.subject, mail.text, mail.html].map(text))).digest("hex")}\`;${
    mailFields.from || replyMail.from
      ? `
/**
 * "Ada <ada@example.com>" → ada@example.com: the address itself, never text in the name before it
 * (a quoted name or a comment is set aside first). A From of more than one address gives none,
 * and neither does one longer than any address and name are.
 */
const address = (v: unknown) => {
  const from = text(v);
  if (from.length > 2_000) return "";
  const plain = from.replace(/"(?:[^"\\\\]|\\\\.)*"/g, '""').replace(/\\([^()]*\\)/g, " ");
  if (plain.includes(",") || (plain.match(/</g) ?? []).length > 1) return "";
  return (/<([^<>]+)>\\s*$/.exec(plain)?.[1] ?? (plain.includes("<") ? "" : plain)).trim();
};`
      : ""
  }${
    mailFields.body || replyMail.body
      ? `
/** How much of a mail's HTML is read for its text; what comes after is left out. */
const HTML_READ = 200_000;
/** What HTML says, without its tags, scripts and styles: one pass, however it is written. */
const said = (html: string) => {
  const read = html.slice(0, HTML_READ);
  const whole = read.length === html.length;
  // The kinds of which no more ends are left: not looked for again.
  const none = new Set<string>();
  let out = "";
  let at = 0;
  for (let open = read.indexOf("<"); open >= 0; open = read.indexOf("<", at)) {
    const close = read.indexOf(">", open);
    // No tag ends any more: the rest is text, or a tag the limit cut.
    if (close < 0) return out + read.slice(at, whole ? undefined : open);
    out += read.slice(at, open) + " ";
    at = close + 1;
    const kind = /^<(script|style)\\b/i.exec(read.slice(open, open + 8))?.[1]?.toLowerCase();
    if (!kind || none.has(kind)) continue;
    // Its end as a browser reads it: the end tag, with whatever stands before its bracket.
    const end = kind === "script" ? /<\\/script(?=[\\s/>])/gi : /<\\/style(?=[\\s/>])/gi;
    end.lastIndex = at;
    const shut = end.exec(read) ? read.indexOf(">", end.lastIndex) : -1;
    if (shut >= 0) at = shut + 1;
    else if (whole) none.add(kind);
    else return out;
  }
  return out + read.slice(at);
};
/** The mail's text, or what its HTML says when it has no text. */
const bodyOf = (mail: Mail) => text(mail.text) || said(text(mail.html)).replace(/\\s+/g, " ").trim();`
      : ""
  }${
    saves
      ? `
/**
 * Each attachment checked and kept as an upload is (its kind by its first bytes, its size, the
 * app's room), with the receipt that lets this call, and no one else, put it on the record of
 * \`field\`; one too large or refused is the answer instead, and the room held is given back.
 */
async function saved(mail: Mail, model: string, field: string, uses: (file: string) => boolean): Promise<(StoredFile & { receipt: string })[] | Response> {
  const files: (StoredFile & { receipt: string })[] = [];
  const parts = Array.isArray(mail.attachments) ? mail.attachments : [];
  if (parts.length > ATTACHMENTS_MAX) return answer(413, { error: \`Too many attachments (over \${ATTACHMENTS_MAX}).\` });
  for (const one of parts) {
    const { name, data } = (one && typeof one === "object" ? one : {}) as { name?: unknown; data?: unknown };
    // The base64 without its line wrapping (MIME wraps at 76), measured before it is decoded.
    const encoded = text(data).replace(/\\s+/g, "");
    if (encoded.length > Math.ceil(FILE_MAX_BYTES / 3) * 4 + 4) {
      discardUploads(files, uses);
      return answer(413, { error: "An attachment is too large." });
    }
    const bytes = Buffer.from(encoded, "base64");
    if (bytes.byteLength === 0) continue;
    let held: Awaited<ReturnType<typeof reserveUpload>>;
    try {
      held = bytes.byteLength <= FILE_MAX_BYTES ? await reserveUpload(bytes.byteLength) : undefined;
      if (!held) {
        discardUploads(files, uses);
        return answer(413, { error: \`\${text(name) || "An attachment"} is too large or storage is full.\` });
      }
      await scanned(bytes);
      files.push(storeUpload(caller.id, model, field, uses,
        () => saveFile(model, bytes, text(name) || "attachment", held)));
    } catch (error) {
      discardUploads(files, uses);
      if (error instanceof BadFile) return answer(422, { error: error.message });
      throw error;
    } finally {
      release(held);
    }
  }
  return files;
}`
      : ""
  }${reply?.helpers ?? ""}`
    : ""
}${Object.entries(COERCES)
  .filter(([name]) => used.has(name))
  .map(
    ([name, value]) =>
      `\nconst ${name} = (text: string) => (text.trim() === "" ? null : ${value});`,
  )
  .join("")}

const refused = (error: unknown) =>
  error instanceof BadInput || error instanceof Conflict || error instanceof NotFound || error instanceof Gone || error instanceof ZodError;

async function respond(run: () => Promise<Response>) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ClaimLost) return pending();
    if (error instanceof AccessDenied) return answer(403, { error: "This call's role may not ${n ? "add one" : "do that"}." });
    if (refused(error))
      return answer(422, { error: !(error instanceof ZodError) && !/SQLITE_|Drizzle|Failed query/i.test(error.message) ? error.message : "The call was refused." });
    return answer(500, { error: "The call was refused." });
  }
}

export const Route = createFileRoute("/incoming/${incoming.name}")({
  server: {
    handlers: {
      POST: ({ request }) => respond(async () => {
        const secret = process.env.${incomingSecret(incoming)};
        if (!secret) return answer(401, { error: "Wrong secret or signature." }, {}, "the secret is not set");
        const given = request.headers.get(${JSON.stringify(header)}) ?? "";
        if (!given) return answer(401, { error: "Wrong secret or signature." });
${
  !incoming.signed
    ? `        const expected = ${header === "authorization" ? "`Bearer ${secret}`" : "secret"};
        if (!same(given, expected)) return answer(401, { error: "Wrong secret or signature." });`
    : ""
}
${
  incoming.signed && stamp
    ? `        const stamp = request.headers.get(${JSON.stringify(stamp.toLowerCase())}) ?? "";
        // The call's time, seconds since 1970 (ten digits) or milliseconds (thirteen): over five minutes off is a replay or a wrong clock.
        // A header alone: checked before the body is read.
        const sent = /^\\d{10}$|^\\d{13}$/.test(stamp) ? Number(stamp) * (stamp.length === 10 ? 1000 : 1) : Number.NaN;
        if (Number.isNaN(sent)) return answer(401, { error: "Wrong secret or signature." }, {}, "missing or invalid timestamp");
        if (Math.abs(Date.now() - sent) > 300_000) return answer(401, { error: "Wrong secret or signature." }, {}, "the timestamp is over five minutes off the app's clock");
`
    : ""
}        // The body, bounded while it is read (BODY_MAX).
        let raw: string;
        try { raw = new TextDecoder().decode(await boundedBody(request, BODY_MAX)); }
        catch (error) {
          if (error instanceof BodyLimit) return answer(413, { error: "The incoming body is too large or could not be read in time." });
          throw error;
        }
${
  incoming.signed
    ? `        const expected = \`${literal(incoming.signed.prefix)}\${createHmac("sha256", secret).update(${signedCode(incoming.signed.text)}).digest("hex")}\`;
        if (!same(given, expected)) return answer(401, { error: "Wrong secret or signature." });`
    : ""
}
${
  incoming.body === "form"
    ? `        let body: unknown;
        if (/^application\\/json\\b/i.test(request.headers.get("content-type") ?? "")) {
          // The service says JSON this time (a setup check, an event): read it as such.
          try {
            body = raw ? JSON.parse(raw) : {};
          } catch {
            return answer(400, { error: "The body is not JSON." });
          }
        } else {
          // A form-encoded body (key=value&…), as a slash command comes; a value that is JSON (a chat tool's payload) is read as JSON.
          // No prototype: a key named __proto__ is a key, nothing more.
          const form: Record<string, unknown> = Object.create(null);
          for (const [k, v] of new URLSearchParams(raw)) {
            form[k] = v;
            if (/^\\s*[[{]/.test(v))
              try {
                form[k] = JSON.parse(v);
              } catch {
                // Text as it came.
              }
          }
          body = form;
        }`
    : `        let body: unknown;
        try {
          body = raw ? JSON.parse(raw) : {};
        } catch {
          return answer(400, { error: "The body is not JSON." });
        }`
}${
  incoming.challenge
    ? `
        // The service's setup check: it sends a value and wants it back, nothing else.
        const check = at(body, ${JSON.stringify(incoming.challenge)});
        if (check) return new Response(check, { status: 200, headers: { "content-type": "text/plain" } });`
    : ""
}
        // A call seen in the last day is answered as received and not acted on again${incoming.mail && !incoming.id ? "; a mail's id is its Message-ID" : ""}${incoming.signed ? "; signed, its id is what is signed, never a header the signature leaves out" : ""}.
        const key = ${dedupeKey(incoming)};
        // The id is taken before anything is done, in one statement: a second delivery of it, even at the same
        // moment, finds it taken (the index is unique) and is answered as received; one older than a day is forgotten.
        // The time written is this call's mark on the row: only the call that holds it may give it back.
        const claimedAt = new Date();
        // Run inside the ${n ? "record's" : "project's write's"} own transaction: the id is marked done in that commit, and only
        // while this call still holds it, so a stop between the two, or a takeover, cannot make it twice (T2187).
        const claim = (tx: SeenTx) => {
          if (key && tx.update(incomingSeen).set({ done: true }).where(and(eq(incomingSeen.name, NAME), eq(incomingSeen.key, key), eq(incomingSeen.at, claimedAt))).run().changes === 0) throw new ClaimLost();
        };
        if (key) {
          // Ids older than a month have no retry coming: the table stays small.
          db.delete(incomingSeen).where(and(eq(incomingSeen.name, NAME), lt(incomingSeen.at, new Date(claimedAt.getTime() - 30 * DAY)))).run();
          // One process per data folder. A pending claim from before startup cannot still be running.
          const stale = new Date(Math.max(Math.floor(performance.timeOrigin), claimedAt.getTime() - PENDING));
          const taken = db.insert(incomingSeen).values({ name: NAME, key, at: claimedAt, done: false }).onConflictDoUpdate({ target: [incomingSeen.name, incomingSeen.key], set: { at: claimedAt, done: false }, setWhere: or(lt(incomingSeen.at, new Date(claimedAt.getTime() - ${incoming.signed ? "30 * DAY" : "DAY"})), and(eq(incomingSeen.done, false), lt(incomingSeen.at, stale))) }).run();
          if (taken.changes === 0) {
            // The first call still being handled: not done yet, so the service is asked to send it again later (T2187).
            const seen = db.select({ done: incomingSeen.done }).from(incomingSeen).where(and(eq(incomingSeen.name, NAME), eq(incomingSeen.key, key))).get();
            // Gone between the two statements (its call failed and gave it back): not done either.
            if (!seen?.done) return pending();
            return answer(200, { received: true, repeat: true });
          }
        }
        // A call not acted on after all (refused, failed) gives its id back, so the service's retry is not a repeat.
        let acted = false;
        try {
${indent(
  `  ${
    n
      ? `        ${readsRow ? "const row = {} as Record<string, unknown>;\n        " : ""}${
          incoming.mail
            ? `const mail = body as Mail;
${reply?.block ?? ""}${
  attachmentsField
    ? `        const files = await saved(mail, ${JSON.stringify(kebab(model?.name ?? ""))}, ${JSON.stringify(mailFields.attachments)}, ${n.data}.uses);
        if (files instanceof Response) return files;
`
    : ""
}        `
            : ""
        }const parsed = ${checks}.safeParse({
${lines.map((l) => `          ${l}`).join("\n")}
        });
        if (!parsed.success) {
${attachmentsField ? `          discardUploads(files, ${n.data}.uses);\n` : ""}          return answer(422, { error: parsed.error.issues.map((i) => ${wrong(missed)}).join("; ") });
        }
        try {
          const made = ${
            reply
              ? `await fromMail({ messageId: mailId || undefined, quiet: automatic }, () => ${n.data}.createGuarded(caller, parsed.data, claim));`
              : `await ${n.data}.createGuarded(caller, parsed.data, claim);`
          }
          // The record is made: from here the id is kept whatever else fails.
          acted = true;${reply ? "\n          keep(made.id);" : ""}
          return answer(201, { id: made.id });
        } catch (error) {
          // Made, then the app's hook failed: the record stands, so a retry would make it twice (T2187).
          if (committed(error)) acted = true;
${attachmentsField ? `          discardUploads(files, ${n.data}.uses);\n` : ""}          throw error;
        }`
      : `        await asCaller(caller, (given) => handled(body, given, claimOf(claim)));
        acted = true;
        return answer(200, { received: true });`
  }`,
  2,
)}
        } finally {
          // Acted on: the id is done${n ? ", marked in the record's own commit" : ""}, and a repeat is answered as received.
          // Not acted on: the id is given back.
          const mine = key ? and(eq(incomingSeen.name, NAME), eq(incomingSeen.key, key), eq(incomingSeen.at, claimedAt)) : undefined;
${
  n
    ? "          if (mine && !acted) db.delete(incomingSeen).where(mine).run();"
    : `          if (mine && acted) db.update(incomingSeen).set({ done: true }).where(mine).run();
          // Unless its claim is saved with what it changed: a hook failed after that, and a retry would do it twice.
          else if (mine) db.delete(incomingSeen).where(and(mine, eq(incomingSeen.done, false))).run();`
}
        }
      }),
    },
  },
});
`;
}

/**
 * The route's parts for a mail entry's replies (mail-threads.md §3): the thread found by the
 * mail's headers among the ids kept, else by the [app #id] tag in its subject; the reply record
 * referring to it, what `then` changes on it, and the mail's id kept in the thread. An automatic
 * mail joins but tells nobody and changes nothing.
 */
function replyParts(incoming: IncomingIR, owner: ModelIR, ir: SpecIR, t: Texts, used: Set<string>) {
  const reply = incoming.reply as NonNullable<IncomingIR["reply"]>;
  const model = modelNamed(ir, reply.create);
  const on = names(owner, t);
  const rn = names(model, t);
  const ref = model.fields.find((f) => f.name === reply.ref) as FieldIR;
  const files = reply.mail.attachments
    ? model.fields.find((f) => f.name === reply.mail.attachments)
    : undefined;
  const missed: Missed = new Map();
  const lines = [
    `${dataKey(ref)}: thread,`,
    ...reply.set.map((v) => valueCode(model, ir, v, used, t, missed)),
    ...mailLinesOf(reply.mail, model),
  ];
  const update = reply.update.map((v) => valueCode(owner, ir, v, used, t));
  const given = [reply.ref, ...reply.set.map((v) => v.field), ...Object.values(reply.mail)];
  const joins = fillsApp(model, given) ? rn.settable : rn.schema;
  const updatesApp = fillsApp(
    owner,
    reply.update.map((v) => v.field),
  );
  const outgoing = ir.outgoing.length > 0;
  const code = [...lines, ...update].join("\n");
  const block = `        // A mail of a record's thread: by the ids it answers, else by the [app #id] tag.
        const mailId = text(mail.messageId);
        const keep = keeper(mailId);
        const automatic = !["", "no"].includes(text(mail.autoSubmitted).toLowerCase());
        const answers = [text(mail.inReplyTo), ...(Array.isArray(mail.references) ? mail.references.map(text) : [])].filter(Boolean);
        let thread = answers.length
          ? db.select({ id: mailThreads.recordId }).from(mailThreads).where(and(eq(mailThreads.model, ${JSON.stringify(owner.name)}), inArray(mailThreads.messageId, answers))).orderBy(asc(mailThreads.at), asc(mailThreads.id)).get()?.id
          : undefined;
        let byTag = false;
        if (thread === undefined) {
          const tagged = /\\[[^[\\]]*#(\\d+)\\]/.exec(text(mail.subject))?.[1];
          if (tagged) {
            thread = Number(tagged);
            byTag = true;
          }
        }
        // A record that is gone (or never was) has no thread: the mail is a new one.
        const record = thread === undefined ? null : await ${on.data}.get(caller, thread);
        if (!record) thread = undefined;
        // Anyone can write a number in a subject: by the tag alone a mail joins only from the
        // record's own address or one already in its thread; from anyone else it is a new one.
        if (thread !== undefined && byTag && !known(address(mail.from), record as Record<string, unknown>, thread))
          thread = undefined;
${
  files
    ? `        let replyFiles: StoredFile[] = [];
        if (thread !== undefined) {
          const kept = await saved(mail, ${JSON.stringify(kebab(model.name))}, ${JSON.stringify(reply.mail.attachments)}, ${rn.data}.uses);
          if (kept instanceof Response) return kept;
          replyFiles = kept;
          // Saving them was awaited: the thread is checked again on the record as it is now (T2187).
          const still = await ${on.data}.get(caller, thread);
          if (!still || (byTag && !known(address(mail.from), still as Record<string, unknown>, thread))) {
            discardUploads(replyFiles, ${rn.data}.uses);
            thread = undefined;
          }
        }
`
    : ""
}        if (thread !== undefined) {
${files ? "          const files = replyFiles;\n" : ""}${lines.some((l) => /\brow\b/.test(l)) ? "          const row = {} as Record<string, unknown>;\n" : ""}          const joining = ${joins}.safeParse({
${lines.map((l) => `            ${l}`).join("\n")}
          });
          if (!joining.success) {
${files ? `            discardUploads(files, ${rn.data}.uses);\n` : ""}            return answer(422, { error: joining.error.issues.map((i) => ${wrong(missed)}).join("; ") });
          }
          const to = thread;
          try {
            // The reply, what it changes on its record (then) and the mail's id in the thread are one
            // step: a stop leaves none of them, and the mail sent again makes them all (T5599).
            const made = await fromMail({ messageId: mailId || undefined, quiet: automatic }, async () => {
              const { reply, after } = db.transaction((tx) => {
                claim(tx);
                // The thread once more in the reply's own step: a change to the record since
                // (its owner, its address) refuses the reply instead of letting it join (T2244).
                const now = tx.select().from(${tableRef(owner)}).where(and(eq(${tableRef(owner)}.id, to), ${on.data}.readable(caller))).get();
                const fromKnown = !!now && known(address(mail.from), now as Record<string, unknown>, to, tx);
                if (!now || (byTag && !fromKnown)) throw new ThreadMoved();
                const added = ${rn.data}.createNow(caller, joining.data);
                const after = [added.after];${
                  update.length
                    ? `
                // What a reply changes on its record (then), unless it is an automatic one or from an
                // address the record does not know: a matching Message-ID may have been passed on, so it
                // joins the thread but changes nothing. A change that is refused leaves the reply, and
                // Activity says so on the record.
                const row = automatic || !fromKnown ? null : ${on.data}.getIn(tx, caller, to);
                if (row)
                  try {
                    after.push(${on.data}.updateNow(caller, to, ${updatesApp ? `${on.settable}.partial()` : on.schema}.parse({${updatesApp ? "" : "\n                      ...row,"}
${update.map((l) => `                      ${l}`).join("\n")}
                    })).after);
                  } catch (error) {
                    // An app fault rolls the step back so the sender can retry the same id.
                    if (!(error instanceof AccessDenied) && !refused(error)) throw error;
                    const reason = error instanceof AccessDenied ? "the role is not allowed" : "the app refused the values";
                    log.warn("A reply's change was refused", { incoming: NAME, error: reason });
                    audit(tx, caller, { action: "reply changed nothing", model: ${JSON.stringify(owner.name)}, record: to, details: { error: reason } });
                  }`
                    : ""
                }
                keep(to, fromKnown ? address(mail.from) : "");
                return { reply: added.row, after };
              });
              // Saved: from here the id is kept whatever else fails, and the reply is not made twice (T2187).
              acted = true;
              for (const follow of after)
                await follow().catch(() => report("a reply was kept but what followed it failed", true));
              return reply;
            });
            return answer(201, { id: made.id, thread: to });
          } catch (error) {
${files ? `            discardUploads(files, ${rn.data}.uses);\n` : ""}            // Its id given back: the service's retry reads the thread afresh and makes a new record if it is no longer one.
            if (error instanceof ThreadMoved) return answer(409, { error: "The record this mail answers changed; send it again." }, {}, "the mail thread changed");
            throw error;
          }
        }
`;
  const ownerFrom = incoming.mail?.from;
  const replyFrom = reply.mail.from;
  const imports = `\n${SCHEMA_IMPORT}
import { ${rn.data} } from "#/generated/${kebab(model.name)}.server";
import { ${joins} } from "#/generated/${kebab(model.name)}.schema";${update.length ? '\nimport { audit } from "#/kit/audit.server";' : ""}${outgoing ? '\nimport { fromMail } from "#/generated/outgoing.server";' : ""}`;
  const helpers = `
/** A reply's thread that changed between its check and its insert (T2244); a Conflict, so the data
 * layer's refusal passes it on as it is (T2408). */
class ThreadMoved extends Conflict {}

/** Whether a sender is the record's own address, or a known sender kept in its thread (a reply
 * admitted only by its Message-ID makes nobody known, T3002); read
 * through q, the reply's own transaction when it is checked inside its insert (T2272). */
function known(sender: string, record: Record<string, unknown>, thread: number, q: Pick<typeof db, "select"> = db): boolean {
  const s = sender.toLowerCase();
  if (!s) return false;${
    ownerFrom
      ? `
  if (address(record.${ownerFrom}).toLowerCase() === s) return true;`
      : ""
  }${
    replyFrom
      ? `
  return (
    q
      .select({ id: mailThreads.id })
      .from(mailThreads)
      .where(and(eq(mailThreads.model, ${JSON.stringify(owner.name)}), eq(mailThreads.recordId, thread), eq(mailThreads.sender, s)))
      .get() !== undefined
  );`
      : "\n  return false;"
  }
}

/** The mail's own id, kept in its record's thread so an answer to it finds the record, with its
 * sender when the record knew that sender (T3002; a mail without an id keeps only that). */
function keeper(mailId: string) {
  return (record: number, sender = "") => {
    const from = sender.toLowerCase() || null;
    if (!mailId) {
      // The sender once for the record is enough: what the reply check reads (T3030).
      const known = from && db.select({ id: mailThreads.id }).from(mailThreads).where(and(eq(mailThreads.model, ${JSON.stringify(owner.name)}), eq(mailThreads.recordId, record), eq(mailThreads.sender, from))).get();
      if (from && !known) db.insert(mailThreads).values({ model: ${JSON.stringify(owner.name)}, recordId: record, messageId: "", received: true, sender: from }).run();
      return;
    }
    const kept = db.select({ id: mailThreads.id }).from(mailThreads).where(and(eq(mailThreads.model, ${JSON.stringify(owner.name)}), eq(mailThreads.messageId, mailId))).get();
    if (!kept) db.insert(mailThreads).values({ model: ${JSON.stringify(owner.name)}, recordId: record, messageId: mailId, received: true, sender: from }).run();
  };
}${outgoing ? "" : "\n/** No mail goes out from this app: a change from a mail is just the change. */\nconst fromMail = <T,>(_mail: unknown, run: () => Promise<T>): Promise<T> => run();"}`;
  const checks = update.length ? [updatesApp ? on.settable : on.schema] : [];
  return { imports, helpers, block, files, code, checks, missed };
}

/** src/custom/incoming/<name>.ts, written once: the project's code for a custom call. */
export function incomingStub(incoming: IncomingIR): string {
  return `// Incoming call "${incoming.name}" (smithable.yml incoming, custom: true). Smithable checked the caller's
// secret and that the body is JSON; this decides what happens. Use the functions in
// #/generated/use/<model>.server with \`caller\`, so the access rules hold. Smithable never
// overwrites this file.
//
// A delivery can come twice. Make the call's changes in \`together\` (#/generated/use/together.server)
// and pass \`claim\` on: \`await together(caller, (use) => { … }, { claim })\`. The call is then marked
// done in the same commit, and a later delivery with the same idempotency key is a repeat. Put
// every change the call needs in it: what runs after it is not done again if it fails. A call sent
// without an idempotency key is not guarded. Without claim, a call that runs long or is cut off may
// act twice.
import type { Caller } from "#/generated/use/caller.server";
import type { Claim } from "#/generated/use/together.server";

export async function handle(body: unknown, caller: Caller, claim?: Claim): Promise<void> {
  void body;
  void caller;
  void claim;
}
`;
}
