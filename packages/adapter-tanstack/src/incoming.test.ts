import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

const ir = validateSpec({
  path: "smithable.yml",
  text: `smithable: 0.1
app: { name: Status }
models:
  Incident:
    fields: { title: string!, status: investigating | resolved, detectedAt: datetime!, minutes: int }
  Request:
    fields: { title: string!, email: email!, body: text, attachments: files }
pages:
  incidents: { crud: Incident }
incoming:
  monitorDown:
    create: Incident
    set: { title: "{check.name} is down", minutes: "{check.minutes}", detectedAt: NOW() }
    id: "{event.id}"
  paymentReceived:
    custom: true
    signed: sha256
  deployDone:
    create: Incident
    set: { title: "{name}", detectedAt: NOW() }
    id: "{event.id}"
    signed: sha256
  support:
    mail: true
    create: Request
    fields: { from: email, subject: title, body: body, attachments: attachments }
  chatCommand:
    create: Incident
    set: { title: "{text}", detectedAt: NOW() }
    body: form
    signed: { sha256: "v0:{timestamp}:{body}", prefix: "v0=", timestamp: X-Request-Timestamp }
    header: X-Signature
    challenge: challenge
`,
}).ir as SpecIR;
const auth = validateAuth(
  {
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\nroles: { admin: all }\n",
  },
  ir,
).auth as AuthIR;
const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
const file = (path: string) => files.find((f) => f.path === path);

test("a call that adds a record: its route checks the secret, fills the values from the JSON and remembers its id", () => {
  const route = file("src/routes/incoming/monitorDown.ts")?.content ?? "";
  expect(route).toContain('createFileRoute("/incoming/monitorDown")');
  expect(route).toContain("process.env.INCOMING_MONITORDOWN_SECRET");
  expect(route).toContain("const expected = `Bearer ${secret}`;");
  expect(route).toContain('title: fill("{check.name} is down", body),');
  expect(route).toContain('minutes: whole(fill("{check.minutes}", body)),');
  expect(route).toContain("detectedAt: new Date(F.NOW()),");
  expect(route).toContain('fill("{event.id}", body)');
  expect(route).toContain("incidentSchema.safeParse(");
  expect(file("src/db/schema.ts")?.content).toContain('"incoming_seen"');
});

test("twice is once: the id is taken on a unique index before the call acts, and given back when it does not", () => {
  const route = file("src/routes/incoming/monitorDown.ts")?.content ?? "";
  // One statement, not a read and then a write: a second delivery at the same moment finds the
  // row and changes nothing (a row older than a day is taken over).
  expect(route).toContain(
    "const taken = db.insert(incomingSeen).values({ name: NAME, key, at: claimedAt, done: false }).onConflictDoUpdate({ target: [incomingSeen.name, incomingSeen.key], set: { at: claimedAt, done: false }, setWhere: or(lt(incomingSeen.at, new Date(claimedAt.getTime() - DAY)), and(eq(incomingSeen.done, false), lt(incomingSeen.at, stale))) }).run();",
  );
  expect(route).toContain("return answer(200, { received: true, repeat: true });");
  expect(route).not.toContain(".select().from(incomingSeen)");
  // Ids older than a month go on each claim: the table stays bounded.
  expect(route).toContain(
    "db.delete(incomingSeen).where(and(eq(incomingSeen.name, NAME), lt(incomingSeen.at, new Date(claimedAt.getTime() - 30 * DAY)))).run();",
  );
  // The record is made inside the claim; a refusal or a failure releases the id for the retry,
  // and only the row this call marked with its own time: a claim taken over by a later call
  // (one older than a day) stays that call's.
  expect(route).toContain("let acted = false;\n        try {");
  expect(route).toContain("acted = true;\n            return answer(201, { id: made.id });");
  expect(route).toContain(
    "const mine = key ? and(eq(incomingSeen.name, NAME), eq(incomingSeen.key, key), eq(incomingSeen.at, claimedAt)) : undefined;\n          if (mine && !acted) db.delete(incomingSeen).where(mine).run();",
  );
  // The mark's name is no local of the route's: a form call reads the body with its own `at`.
  const chat = file("src/routes/incoming/chatCommand.ts")?.content ?? "";
  expect(chat).toContain("const at = (body: unknown, path: string): string => {");
  const handler = chat.slice(chat.indexOf("export const Route"));
  expect(handler).toContain("const claimedAt = new Date();");
  expect(handler).not.toContain("const at = new Date()");
  // A custom call too.
  const custom = file("src/routes/incoming/paymentReceived.ts")?.content ?? "";
  expect(custom).toContain("acted = true;\n          return answer(200, { received: true });");
  expect(custom).toContain("} finally {");
  const schema = file("src/db/schema.ts")?.content ?? "";
  expect(schema).toContain('uniqueIndex("incoming_seen_key").on(t.name, t.key)');
  expect(schema).toMatch(/import \{[^}]*uniqueIndex[^}]*\} from "drizzle-orm\/sqlite-core"/);
});

test("a mail's id is its Message-ID, or without one a digest of the mail: delivered twice, it makes one record", () => {
  const route = file("src/routes/incoming/support.ts")?.content ?? "";
  expect(route).toContain(
    'const key = request.headers.get("idempotency-key") ?? mailKey(body as Mail);',
  );
  expect(route).toContain(
    'text(mail.messageId) || `sha256:${createHash("sha256").update(JSON.stringify([mail.from, mail.date, mail.subject, mail.text, mail.html].map(text))).digest("hex")}`',
  );
  // The mail's id and date are read whether or not the entry takes replies.
  expect(route).toContain("date?: unknown;");
  expect(route).toContain("messageId?: unknown");
  // Files saved for a call refused or failed after all are removed with their receipts (their
  // bytes are counted on disk, so no room is held for them once stored).
  expect(route).toContain("discardUploads(files, requestData.uses);");
  // The call's own id wins where the entry names one.
  expect(file("src/routes/incoming/monitorDown.ts")?.content).toContain(
    'const key = request.headers.get("idempotency-key") ?? fill("{event.id}", body);',
  );
});

test("a custom, signed call: an HMAC of the body, and a stub of the project's own, written once", () => {
  const route = file("src/routes/incoming/paymentReceived.ts")?.content ?? "";
  expect(route).toContain('createHmac("sha256", secret).update(raw)');
  expect(route).toContain('request.headers.get("x-signature-256")');
  expect(route).toContain('import { handle } from "#/custom/incoming/payment-received";');
  const stub = file("src/custom/incoming/payment-received.ts");
  expect(stub?.zone).toBe("custom");
  expect(stub?.content).toContain(
    "export async function handle(body: unknown, caller: Caller, claim?: Claim): Promise<void> {",
  );
  // The claim is a third argument a handle written before leaves out; a call taken over is asked back (T2277).
  expect(route).toContain(
    "const handled = handle as (body: unknown, caller: Caller | null, claim: Claim & ((tx: SeenTx) => void)) => Promise<void>;",
  );
  expect(route).toContain(
    "await asCaller(caller, (given) => handled(body, given, claimOf(claim)));",
  );
  // One saved with its changes is kept, also when a hook failed after them (T4721).
  expect(route).toContain(
    "else if (mine) db.delete(incomingSeen).where(and(mine, eq(incomingSeen.done, false))).run();",
  );
  expect(route).toContain("if (error instanceof ClaimLost) return pending();");
  // Signed with neither an id nor a signed time: the signature of the body is its id, so a
  // replay is a repeat whatever Idempotency-Key it comes with.
  expect(route).toContain("const key = `sig:${given}`;");
  expect(route).not.toContain('request.headers.get("idempotency-key")');
  // No record, so no transaction of the kit's: the project's handler done marks the id after it (T2187).
  expect(route).toContain(
    "if (mine && acted) db.update(incomingSeen).set({ done: true }).where(mine).run();",
  );
});

test("signed with an id: the id is the call's, and a body without it is known by its signature", () => {
  const route = file("src/routes/incoming/deployDone.ts")?.content ?? "";
  expect(route).toContain('const key = fill("{event.id}", body) || `sig:${given}`;');
  expect(route).not.toContain('request.headers.get("idempotency-key")');
});

test("a chat tool's command: a form body, a signature of the time and the body, the time checked, the setup check echoed", () => {
  const route = file("src/routes/incoming/chatCommand.ts")?.content ?? "";
  expect(route).toContain('request.headers.get("x-signature")');
  expect(route).toContain('const stamp = request.headers.get("x-request-timestamp") ?? "";');
  expect(route).toContain("Math.abs(Date.now() - sent) > 300_000");
  expect(route).toContain(
    'const expected = `v0=${createHmac("sha256", secret).update(`v0:${stamp}:${raw}`).digest("hex")}`;',
  );
  expect(route).toContain("for (const [k, v] of new URLSearchParams(raw)) {");
  expect(route).toContain("const form: Record<string, unknown> = Object.create(null);");
  expect(route).toContain("form[k] = JSON.parse(v);");
  // The setup check comes as JSON even to a form address: the content type decides.
  expect(route).toContain(
    'if (/^application\\/json\\b/i.test(request.headers.get("content-type") ?? "")) {',
  );
  // Without an id of its own, a signed call's signature is its id: a replay within the window is a
  // repeat, whatever Idempotency-Key it comes with (the signature leaves headers out).
  expect(route).toContain("const key = `sig:${given}`;");
  expect(route).not.toContain('request.headers.get("idempotency-key")');
  expect(route).toContain('const check = at(body, "challenge");');
  expect(route).toContain('"content-type": "text/plain"');
  expect(route).toContain('title: fill("{text}", body),');
  // The plain form is as before: the body alone, "sha256=" before the hex, no time.
  const plain = file("src/routes/incoming/paymentReceived.ts")?.content ?? "";
  expect(plain).not.toContain("const stamp");
  expect(plain).toContain(
    'const expected = `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;',
  );
});

test("a mail becomes a record: sender, subject and text to their fields, attachments saved as uploads", () => {
  const route = file("src/routes/incoming/support.ts")?.content ?? "";
  expect(route).toContain("email: address(mail.from),");
  expect(route).toContain("title: text(mail.subject),");
  expect(route).toContain("body: bodyOf(mail),");
  expect(route).toContain("attachments: files,");
  expect(route).toContain(
    'const files = await saved(mail, "request", "attachments", requestData.uses);',
  );
  // Each attachment is stored with the receipt the record's create demands of any upload
  // (receipts.server.ts), given to the call itself: the trusted path keeps the checks and the
  // quota, and needs no browser. Its room is reserved by its actual bytes first.
  expect(route).toContain("files.push(storeUpload(caller.id, model, field, uses,");
  expect(route).toContain('import { discardUploads, storeUpload } from "#/kit/receipts.server";');
  expect(route).toContain(
    "held = bytes.byteLength <= FILE_MAX_BYTES ? await reserveUpload(bytes.byteLength) : undefined;",
  );
  // The body's bound and the attachments' are one derivation, not literals; line wrapping is
  // stripped before an attachment's base64 is measured.
  expect(route).toContain("const ATTACHMENTS_MAX = 10;");
  expect(route).toContain(
    "const BODY_MAX = ATTACHMENTS_MAX * Math.ceil((FILE_MAX_BYTES / 3) * 4 * 1.03) + 1_000_000;",
  );
  expect(route).toContain("await boundedBody(request, BODY_MAX)");
  expect(route).toContain('const encoded = text(data).replace(/\\s+/g, "");');
  expect(route).toContain("if (parts.length > ATTACHMENTS_MAX)");
  expect(route).not.toContain("135_000_000");
  // An entry that saves nothing reads a megabyte at most.
  expect(file("src/routes/incoming/monitorDown.ts")?.content).toContain(
    "const BODY_MAX = 1_000_000;",
  );
  // A refused attachment gives back the room held for it and drops the ones before it.
  expect(route).toContain("release(held);");
  expect(route).toContain("discardUploads(files, uses);");
  expect(route).toContain(
    "if (error instanceof BadFile) return answer(422, { error: error.message });",
  );
  expect(route).toContain("await scanned(bytes);");
  expect(route).toContain("!/SQLITE_|Drizzle|Failed query/i.test(error.message)");
  // No templates and no id: no path helpers to leave unused.
  expect(route).not.toContain("const fill");
  expect(file("src/routes/incoming/monitorDown.ts")?.content).toContain("Object.hasOwn(v, part)");
});

test("a reply joins its thread: found by the ids it answers, else the tag; a thread mail carries its tag and headers", () => {
  const threaded = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Harbour Support }
models:
  Request:
    fields: { title: string!, email: email!, body: text, status: new | open | closed, messages: "Message[]" }
  Message:
    fields: { request: Request!, from: email, body: text!, direction: in | out }
pages:
  requests: { crud: Request }
incoming:
  support:
    mail: true
    create: Request
    fields: { from: email, subject: title, body: body }
    reply:
      create: Message
      fields: { from: from, body: body }
      set: { direction: in }
      then: { status: open }
outgoing:
  requestReceived: { when: Request created, to: mail, recipient: email }
  replySent: { when: Message created, where: { direction: out }, to: mail, recipient: request.email }
`,
  }).ir as SpecIR;
  const app = generateApp(threaded, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  const at = (path: string) => app.find((f) => f.path === path)?.content ?? "";
  const route = at("src/routes/incoming/support.ts");
  expect(route).toContain("inArray(mailThreads.messageId, answers)");
  expect(route).toContain("const tagged = /\\[[^[\\]]*#(\\d+)\\]/.exec(text(mail.subject))?.[1];");
  expect(route).toContain("requestId: thread,");
  expect(route).toContain('direction: "in",');
  expect(route).toContain("fromMail({ messageId: mailId || undefined, quiet: automatic }");
  expect(route).toContain('status: "open",');
  // A reply found by a Message-ID alone joins its thread, but changes the record only from an
  // address the record knows.
  expect(route).toContain(
    "fromKnown = !!now && known(address(mail.from), now as Record<string, unknown>, to, tx);",
  );
  expect(route).toContain(
    "const row = automatic || !fromKnown ? null : requestData.getIn(tx, caller, to);",
  );
  // Decided before the reply joins and counts its own sender.
  expect(route.indexOf("fromKnown = !!now")).toBeLessThan(
    route.indexOf("messageData.createNow(caller, joining.data)"),
  );
  expect(at("src/db/schema.ts")).toContain('"mail_threads"');
  const outgoing = at("src/generated/outgoing.server.ts");
  // A message belongs to its first record, even when two arrive in the same second.
  expect(route).toContain("orderBy(asc(mailThreads.at), asc(mailThreads.id))");
  expect(outgoing).toContain(
    "eq(schema.mailThreads.model, model), eq(schema.mailThreads.messageId, got)",
  );
  expect(outgoing).toContain("if (got && !known)");
  expect(outgoing).toContain("tag: `[${app.name} #${record}]`,");
  expect(outgoing).toContain(
    'thread: thread(tx, "Request", r.id as number, process.env.INCOMING_SUPPORT_ADDRESS),',
  );
  expect(outgoing).toContain(
    'thread: thread(tx, "Request", r.requestId as number, process.env.INCOMING_SUPPORT_ADDRESS),',
  );
  // A reply's mail is its body alone, a letter, with the request's title as its subject.
  expect(outgoing).toContain('letter: String(r.body ?? ""),');
  expect(outgoing).toContain("if (arriving.getStore()?.quiet) return;");
});

test("an incoming call keeps its id once its record is made, and a reply's thread is checked again after its attachments (T2187)", () => {
  const threaded = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Harbour Support }
models:
  Request:
    fields: { title: string!, email: email!, body: text, status: new | open | closed, messages: "Message[]" }
  Message:
    fields: { request: Request!, from: email, body: text!, direction: in | out, files: files }
pages:
  requests: { crud: Request }
incoming:
  support:
    mail: true
    create: Request
    fields: { from: email, subject: title, body: body }
    reply:
      create: Message
      fields: { from: from, body: body, attachments: files }
      set: { direction: in }
      then: { status: open }
`,
  }).ir as SpecIR;
  const gen = generateApp(threaded, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  const route = gen.find((f) => f.path === "src/routes/incoming/support.ts")?.content ?? "";
  // A hook that fails after the record is committed does not give the id back.
  expect(gen.find((f) => f.path === "src/generated/hooks.ts")?.content).toContain(
    "afterCommit.set(thrown, id);",
  );
  // Whatever a hook throws carries the mark, and the mark is taken once (Astra on #1595).
  expect(gen.find((f) => f.path === "src/generated/hooks.ts")?.content).toContain(
    "!afterCommit.has(error)",
  );
  expect(gen.find((f) => f.path === "src/generated/hooks.ts")?.content).toContain(
    "afterCommit.delete(error);",
  );
  expect(route).toContain('import { committed } from "#/generated/hooks";');
  expect(route).toContain("if (committed(error)) acted = true;");
  // The reply is kept from the moment it is saved, whatever the hooks do after.
  expect(route).toMatch(/acted = true;\s*for \(const follow of after\)/);
  expect(route).toContain("await follow().catch(");
  // The thread again on the record as it is once the attachments are saved.
  const saved = route.indexOf("replyFiles = kept;");
  const again = route.indexOf("const still = await requestData.get(caller, thread);");
  const joined = route.indexOf("const files = replyFiles;");
  expect(saved).toBeGreaterThan(-1);
  expect(again).toBeGreaterThan(saved);
  expect(joined).toBeGreaterThan(again);
  expect(route).toContain(
    "(byTag && !known(address(mail.from), still as Record<string, unknown>, thread))",
  );
});

test("a repeat while the first call is pending is asked to come back; a pending row left by a stopped process is taken again (T2187)", () => {
  const route = file("src/routes/incoming/monitorDown.ts")?.content ?? "";
  expect(route).toContain("const PENDING = 10 * 60_000;");
  // Not taken: the row's state decides, pending answers 409 with Retry-After, done answers as received.
  expect(route).toContain(
    "const seen = db.select({ done: incomingSeen.done }).from(incomingSeen).where(and(eq(incomingSeen.name, NAME), eq(incomingSeen.key, key))).get();",
  );
  expect(route).toContain("if (!seen?.done) return pending();");
  expect(route).toContain(
    'const pending = () => answer(409, { error: "This call is still being handled. Send it again shortly.", pending: true }, { "retry-after": "30" });',
  );
  // The id is marked done inside the record's own commit, and only while this call holds it (T2187).
  expect(route).toContain(
    "if (key && tx.update(incomingSeen).set({ done: true }).where(and(eq(incomingSeen.name, NAME), eq(incomingSeen.key, key), eq(incomingSeen.at, claimedAt))).run().changes === 0) throw new ClaimLost();",
  );
  expect(route).toMatch(/\.createGuarded\(caller, parsed\.data, claim\)/);
  expect(route).toContain("if (error instanceof ClaimLost) return pending();");
  // A Conflict, which the data layer's refusal passes on, so the branch above is reached (T2408).
  expect(route).toContain("class ClaimLost extends Conflict {}");
  expect(route).toContain('import { AccessDenied, Conflict, type Viewer } from "#/kit/access";');
  expect(route).toMatch(/import \{[^}]*\bor\b[^}]*\} from "drizzle-orm"/);
  // Rows written before the column, and the payments' own ids, count as done.
  const schema = file("src/db/schema.ts")?.content ?? "";
  expect(schema).toContain('done: integer({ mode: "boolean" }).notNull().default(true),');
});

test("a reply's thread is checked once more inside the reply's own step; a change between refuses it (T2244)", () => {
  const threaded = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Harbour Support }
models:
  Request:
    fields: { title: string!, email: email!, body: text, status: new | open | closed, messages: "Message[]" }
  Message:
    fields: { request: Request!, from: email, body: text!, direction: in | out, files: files }
pages:
  requests: { crud: Request }
incoming:
  support:
    mail: true
    create: Request
    fields: { from: email, subject: title, body: body }
    reply:
      create: Message
      fields: { from: from, body: body, attachments: files }
      set: { direction: in }
      then: { status: open }
`,
  }).ir as SpecIR;
  const gen = generateApp(threaded, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  const route = gen.find((f) => f.path === "src/routes/incoming/support.ts")?.content ?? "";
  const data = gen.find((f) => f.path === "src/generated/message.server.ts")?.content ?? "";
  // create runs its guard first, inside the insert's own transaction.
  expect(data).toMatch(
    /row = db\.transaction\(\(tx\) => \{\n\s*guard\?\.\(tx\);\n\s*values = messageData\.checkCreate\(tx, viewer, values\);/,
  );
  expect(data).toContain(
    "createGuarded(viewer: Viewer | null, values: MessageSettable, guard: (tx: Tx) => void)",
  );
  // The reply's step reads the thread's record in its transaction, as the caller may read it, and
  // refuses when it is gone or its sender no longer belongs to it; what the reply changes and the
  // mail's id in the thread are in the same one (T5599).
  const step = [
    "const { reply, after } = db.transaction((tx) => {",
    "claim(tx);",
    "throw new ThreadMoved();",
    "messageData.createNow(caller, joining.data);",
    "requestData.updateNow(caller, to,",
    "keep(to, fromKnown",
    "acted = true;",
    "await follow()",
  ].map((code) => route.indexOf(code, route.indexOf("const { reply, after }")));
  expect(step).not.toContain(-1);
  expect(step).toEqual([...step].sort((a, b) => a - b));
  expect(route).toContain(
    "tx.select().from(schema.requests).where(and(eq(schema.requests.id, to), requestData.readable(caller))).get();",
  );
  expect(route).toContain("if (!now || (byTag && !fromKnown)) throw new ThreadMoved();");
  expect(route).toContain("class ThreadMoved extends Conflict {}");
  // A refused reply gives its id back with 409, so the service's retry reads the thread afresh.
  expect(route).toContain("if (error instanceof ThreadMoved) return answer(409,");
  expect(route).toContain('import * as schema from "#/db/schema";');
});

test("a mail's sender is its address, never text in the name before it, and a From of two gives none", () => {
  const route = file("src/routes/incoming/support.ts")?.content ?? "";
  const code = route.slice(
    route.indexOf("const address = "),
    route.indexOf("\n};", route.indexOf("const address = ")) + 3,
  );
  const address = new Function("text", `${code.replace(/\(v: unknown\)/, "(v)")}\nreturn address;`)(
    (v: unknown) => (typeof v === "string" ? v : ""),
  ) as (v: unknown) => string;
  expect(address("Ada <ada@example.com>")).toBe("ada@example.com");
  expect(address("ada@example.com")).toBe("ada@example.com");
  expect(address('"<boss@example.com>" <someone@example.org>')).toBe("someone@example.org");
  expect(address("<boss@example.com> (x) <someone@example.org>")).toBe("");
  expect(address("Ada <ada@example.com>, Bo <bo@example.com>")).toBe("");
  expect(address("(<boss@example.com>) someone@example.org")).toBe("someone@example.org");
  expect(address("Ada <ada@example.com")).toBe("");
  // A sender longer than any is none, and is not looked through.
  expect(address(`${'\\\\"'.repeat(400_000)} <ada@example.com>`)).toBe("");
});

test("a mail without text gives what its HTML says, in one pass however it is written", () => {
  const route = file("src/routes/incoming/support.ts")?.content ?? "";
  const from = route.indexOf("const HTML_READ = ");
  const code = route
    .slice(from, route.indexOf("\n", route.indexOf("const bodyOf = ")))
    .replace("(html: string)", "(html)")
    .replace("(mail: Mail)", "(mail)")
    .replace("new Set<string>()", "new Set()");
  const bodyOf = new Function("text", `${code}\nreturn bodyOf;`)((v: unknown) =>
    typeof v === "string" ? v : "",
  ) as (mail: { text?: string; html?: string }) => string;
  expect(bodyOf({ text: "Hello", html: "<p>Other</p>" })).toBe("Hello");
  for (const [html, said] of [
    ["", ""],
    ["Hello", "Hello"],
    ["<p>Hello <b>Ada</b>,</p>\n<p>it is broken.<br>Bo</p>", "Hello Ada , it is broken. Bo"],
    [
      '<html><head><STYLE type="text/css">p > b { color: red }</STYLE></head><body>Hello</body></html>',
      "Hello",
    ],
    ["<style>a</style>one<style>b</style>two<script>if (1 < 2) x()</script>three", "one two three"],
    // An end tag with a space or more before its bracket ends them too, as in a browser.
    [
      '<script>x()</script >one<style>a</STYLE\n>two<script>y()</script a="b">three',
      "one two three",
    ],
    ["<script>x('</scripts>')</script>one", "one"],
    ["<styles>kept</styles><scripted>kept too</scripted>", "kept kept too"],
    ["<style>never closed <b>so it is said</b>", "never closed so it is said"],
    ["5 < 6 and 7 > 3", "5 3"],
    ["a < b", "a < b"],
    ["<i>x</i>a<b", "x a<b"],
    ["İstanbul <style>x</style>İyi", "İstanbul İyi"],
    ["<p>cut off <a href=", "cut off <a href="],
  ] as const)
    expect(bodyOf({ html }), html).toBe(said);
  // A part of the length a mail may have, of tags, scripts or styles that never end.
  for (const piece of [
    "<a",
    "<",
    "<script>",
    "<style>",
    "<script",
    "<style><script>",
    "</script",
    "<script></script ",
  ]) {
    const start = performance.now();
    bodyOf({ html: piece.repeat(Math.floor(1_000_000 / piece.length)) });
    bodyOf({ html: piece.repeat(Math.floor(199_000 / piece.length)) });
    expect(performance.now() - start, piece).toBeLessThan(5_000);
  }
  // Past the limit nothing is read: not half a tag, and not a style whose end lies there.
  const long = "x".repeat(199_990);
  expect(bodyOf({ html: `${long}<a href="abcdefghijkl">more</a>` })).toBe(long);
  expect(bodyOf({ html: `${long}<style>p { color: red }</style>more` })).toBe(long);
});

test("a signed call is known for as long as its record of calls is kept, an unsigned one for a day", () => {
  const signed = file("src/routes/incoming/paymentReceived.ts")?.content ?? "";
  expect(signed).toContain("lt(incomingSeen.at, new Date(claimedAt.getTime() - 30 * DAY)), and(");
  expect(file("src/routes/incoming/support.ts")?.content ?? "").toContain(
    "lt(incomingSeen.at, new Date(claimedAt.getTime() - DAY)), and(",
  );
});

test("what an entry sets on a field the app fills is kept: on its record, a reply and the reply's record", () => {
  const route = (by: string, ref = "Request!") => {
    const spec = validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1
app: { name: Harbour Support }
models:
  Request:
    fields:
      title: string!
      email: email!
      body: text
      status: { type: new | open | closed${by} }
      messages: "Message[]"
  Message:
    fields: { request: ${ref}, from: email, body: text!, direction: { type: out | in${by} } }
pages:
  requests: { crud: Request }
incoming:
  support:
    mail: true
    create: Request
    fields: { from: email, subject: title, body: body }
    set: { status: open }
    reply:
      create: Message
      fields: { from: from, body: body }
      set: { direction: in }
      then: { status: open }
`,
    }).ir as SpecIR;
    const app = generateApp(spec, { smithableVersion: "0.0.0", auth, content: emptyContent() });
    return app.find((f) => f.path === "src/routes/incoming/support.ts")?.content ?? "";
  };
  // The form's schema leaves these fields out, so it would drop the values without a word.
  const app = route(", by: app");
  expect(app).toContain("const parsed = requestSettable.safeParse({");
  expect(app).toContain("const joining = messageSettable.safeParse({");
  // Its values alone: the record's other fields are not written back as they were read.
  expect(app).toMatch(
    /requestData\.updateNow\(caller, to, requestSettable\.partial\(\)\.parse\(\{\s*status: "open",\s*\}\)\)/,
  );
  expect(app).not.toMatch(/requestSchema|messageSchema/);
  const form = route("");
  expect(form).toContain("const parsed = requestSchema.safeParse({");
  expect(form).toContain("const joining = messageSchema.safeParse({");
  expect(form).not.toContain("Settable");
  // The reply's reference to its record is the entry's to give too.
  expect(route("", "{ type: Request!, by: app }")).toContain(
    "const joining = messageSettable.safeParse({",
  );
});

test("an address a call or a payment leaves empty is stored as none (T5811)", () => {
  const spec = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Shop, currency: EUR }
models:
  Order: { fields: { title: string!, total: money, from: email, reply: email, main: email! } }
pages:
  orders: { crud: Order }
incoming:
  ordered:
    create: Order
    set: { title: "{name}", from: "{customer.email}", main: "{shop.email}" }
    id: "{id}"
payments:
  orderPaid: { on: Order, when: created, amount: total, description: One order, paid: { set: { reply: (from) } } }
`,
  });
  expect(spec.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const made = generateApp(spec.ir as SpecIR, {
    smithableVersion: "0.0.0",
    auth,
    content: emptyContent(),
  });
  const all = made.map((f) => f.content).join("\n");
  expect(all).toContain('from: fill("{customer.email}", body) || null,');
  expect(all).toContain('main: fill("{shop.email}", body),');
  expect(all).toContain("reply: F.t(before.from) || null");
});

test("a date a call or a payment leaves empty is stored as none (T6143)", () => {
  const spec = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Shop, currency: EUR }
models:
  Order: { fields: { title: string!, total: money, due: datetime, sent: datetime, day: date, other: date } }
pages:
  orders: { crud: Order }
incoming:
  ordered:
    create: Order
    set: { title: "{name}", due: "{due}", day: "{day}" }
    id: "{id}"
payments:
  orderPaid: { on: Order, when: created, amount: total, description: One order, paid: { set: { sent: (due), other: (day) } } }
`,
  });
  expect(spec.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const made = generateApp(spec.ir as SpecIR, {
    smithableVersion: "0.0.0",
    auth,
    content: emptyContent(),
  });
  const all = made.map((f) => f.content).join("\n");
  expect(all).toContain('due: moment(fill("{due}", body)),');
  expect(all).toContain(
    'const moment = (text: string) => (text.trim() === "" ? null : new Date(text));',
  );
  expect(all).not.toContain("const cents = ");
  expect(all).toContain('day: fill("{day}", body) || null,');
  expect(all).toContain("sent: F.t(before.due) ? new Date(F.t(before.due)) : null");
  expect(all).toContain("other: F.d(before.day) || null");
});

test("a route holds the parts its templates are made values with, a reply's too, and no other (T6143)", () => {
  const { ir } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Harbour Support }
models:
  Request:
    fields: { title: string!, email: email!, status: new | open, seen: datetime, messages: "Message[]" }
  Message:
    fields: { request: Request!, from: email, body: text!, size: int, kind: { type: a | b, default: none } }
pages:
  requests: { crud: Request }
incoming:
  support:
    mail: true
    create: Request
    fields: { from: email, subject: title }
    reply:
      create: Message
      fields: { from: from, body: body }
      set: { size: "{size}", kind: "{kind}" }
      then: { status: open, seen: "{date}" }
`,
  });
  const route =
    generateApp(ir as SpecIR, {
      smithableVersion: "0.0.0",
      auth,
      content: emptyContent(),
    }).find((f) => f.path === "src/routes/incoming/support.ts")?.content ?? "";
  expect(route).toContain('size: whole(fill("{size}", body)),');
  expect(route).toContain('seen: moment(fill("{date}", body)),');
  expect(route).toContain('kind: fill("{kind}", body) || null,');
  expect(route).toContain("const whole = (text: string)");
  expect(route).toContain("const moment = (text: string)");
  expect(route).not.toMatch(/const (number|cents) = /);
});

// Run the generated handler with one delivery id. The two tables survive reloading the route.
class BadInput extends Error {}
function deliveries() {
  type Row = Record<string, unknown>;
  type Test = (row: Row) => boolean;
  const seen: Row[] = [];
  const activity: Row[] = [];
  const logs: unknown[] = [];
  const table = (rows: Row[]) => ({
    rows,
    name: "name",
    key: "key",
    done: "done",
    at: "at",
    who: "who",
    action: "action",
    details: "details",
  });
  const incomingSeen = table(seen);
  const auditLog = table(activity);
  const db = {
    transaction: (run: (tx: unknown) => void) => run(db),
    select: () => ({
      from: ({ rows }: typeof auditLog) => ({
        where: (matches: Test) => ({ get: () => rows.find(matches) }),
      }),
    }),
    insert: ({ rows }: typeof auditLog) => ({
      values: (row: Row) => ({
        run: () => rows.push(row),
        onConflictDoUpdate: ({ setWhere }: { setWhere: Test }) => ({
          run: () => {
            if (rows[0] && !setWhere(rows[0])) return { changes: 0 };
            rows[0] = row;
            return { changes: 1 };
          },
        }),
      }),
    }),
    delete: () => ({
      where: (matches: Test) => ({
        run: () => {
          if (seen[0] && matches(seen[0])) seen.pop();
        },
      }),
    }),
    update: () => ({
      set: (values: Row) => ({
        where: (matches: Test) => ({
          run: () => {
            const row = seen.find(matches);
            if (row) Object.assign(row, values);
            return { changes: Number(!!row) };
          },
        }),
      }),
    }),
  };
  const log = (...args: unknown[]) => logs.push(args);
  const { createHash, timingSafeEqual } = process.getBuiltinModule("node:crypto");
  const { stripTypeScriptTypes } = process.getBuiltinModule("node:module");
  const load = (name = "monitorDown", create = () => {}) => {
    const source = file(`src/routes/incoming/${name}.ts`)?.content ?? "";
    const imports = {
      db,
      incomingSeen,
      auditLog,
      createHash,
      timingSafeEqual,
      BadInput,
      ZodError: class extends Error {},
      Gone: class extends Error {},
      NotFound: class extends Error {},
      Conflict: class extends Error {},
      AccessDenied: class extends Error {},
      process: { env: { [`INCOMING_${name.toUpperCase()}_SECRET`]: "fixture" } },
      log: { error: log, warn: log },
      console: { error: log },
      performance: { timeOrigin: Date.now() - 10_000 },
      app: { timeZone: "UTC" },
      wallTime: (date: Date) => date.toISOString().slice(0, 16),
      instantOf: (text: string) => new Date(`${text}Z`),
      createFileRoute: () => (route: unknown) => route,
      eq: (key: string, value: unknown) => (row: Row) =>
        JSON.stringify(row[key]) === JSON.stringify(value),
      lt: (key: string, value: Date) => (row: Row) => (row[key] as Date) < value,
      gte: (key: string, value: Date) => (row: Row) => (row[key] as Date) >= value,
      and:
        (...tests: Test[]) =>
        (row: Row) =>
          tests.every((test) => test(row)),
      or:
        (...tests: Test[]) =>
        (row: Row) =>
          tests.some((test) => test(row)),
      F: { NOW: Date.now },
      boundedBody: (request: Request) => request.arrayBuffer(),
      committed: () => undefined,
      incidentSchema: { safeParse: () => ({ success: true, data: {} }) },
      incidentData: {
        createGuarded: (_caller: unknown, _data: unknown, claim: (tx: unknown) => void) => {
          create();
          claim(db);
          return { id: 1 };
        },
      },
    };
    const code = stripTypeScriptTypes(
      source.replace(/^import .*;$/gm, "").replace("export const Route", "const Route"),
    );
    const post = new Function(
      ...Object.keys(imports),
      `${code}\nreturn Route.server.handlers.POST;`,
    )(...Object.values(imports));
    return (authorization = "Bearer fixture"): Promise<Response> =>
      post({
        request: new Request("https://example.test/", {
          method: "POST",
          headers: {
            authorization,
            "idempotency-key": "private-id",
            "x-signature": "private-signature",
            "x-request-timestamp": "1000000000",
          },
          body: '{"payload":"private-body"}',
        }),
      });
  };
  return { seen, activity, logs, load, db };
}

test("ten refusals leave one Activity line even across reloads, with only the entry and reason", async () => {
  const { activity, logs, load } = deliveries();
  const post = load();
  for (let i = 0; i < 10; i++) expect((await post("private-header")).status).toBe(401);
  expect(activity).toHaveLength(1);
  expect(logs).toHaveLength(10);
  expect(JSON.stringify(activity)).toMatch(/monitorDown.*secret/);
  await load()("private-header");
  expect(activity).toHaveLength(1);
  expect((await load("chatCommand")()).status).toBe(401);
  expect(JSON.stringify(logs.at(-1))).toMatch(/time|clock/);
  expect(activity).toHaveLength(2);
  expect(JSON.stringify({ logs, activity })).not.toContain("private-");
  for (const line of activity) line.at = new Date(0);
  await load()("private-header");
  expect(activity).toHaveLength(3);
});

test("a failed create answers 500 and gives the id back, a known refusal stays 422", async () => {
  const { load, logs, activity, seen } = deliveries();
  const fail = load("monitorDown", () => {
    throw new Error("SQLITE_BUSY private-query");
  });
  const failed = await fail();
  expect(failed.status).toBe(500);
  expect(seen).toHaveLength(0);
  expect(await failed.json()).toEqual({ error: "The call was refused." });
  const refused = await load("monitorDown", () => {
    throw new BadInput("private-value");
  })();
  expect(refused.status).toBe(422);
  expect(activity).toHaveLength(2);
  expect(JSON.stringify({ logs, activity })).not.toContain("private-");
  expect((await load()()).status).toBe(201);
  expect((await load()()).status).toBe(200);
});

test("only an unfinished claim from before startup can be taken immediately", async () => {
  const { load, seen } = deliveries();
  const post = load();
  const row = { name: "monitorDown", key: "private-id", at: new Date(), done: false };
  seen.push(row);
  expect((await post()).status).toBe(409);
  row.at = new Date(Date.now() - 60_000);
  row.done = true;
  expect((await post()).status).toBe(200);
  row.done = false;
  expect((await post()).status).toBe(201);
  expect((await post()).status).toBe(200);
});

test("failure to write Activity neither changes the answer nor suppresses the next attempt", async () => {
  const { db, activity, load, logs } = deliveries();
  const post = load();
  const write = db.transaction;
  db.transaction = () => {
    throw new Error("private-query");
  };
  expect((await post("private-header")).status).toBe(401);
  expect(activity).toHaveLength(0);
  db.transaction = write;
  expect((await post("private-header")).status).toBe(401);
  expect(activity).toHaveLength(1);
  expect(JSON.stringify(logs)).not.toContain("private-");
});
