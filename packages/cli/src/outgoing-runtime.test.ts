import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { validateSpec } from "@smithable/core";
import { afterEach, expect, test, vi } from "vitest";

const { timerMessage } = (await import(
  "../../adapter-tanstack/templates/src/kit/timer-work.server.ts" as string
)) as { timerMessage: unknown };

const state = globalThis as typeof globalThis & { appOutbox?: unknown };
afterEach(() => {
  delete state.appOutbox;
  Reflect.deleteProperty(globalThis, Symbol.for("app.stopping"));
  vi.useRealTimers();
});

class Conflict extends Error {}

// The kit's own, without the rest of mail.ts (nodemailer is the app's).
const mailKit = readFileSync(
  new URL("../../adapter-tanstack/templates/src/kit/mail.ts", import.meta.url),
  "utf8",
);
const refusedBy = new Function(
  `${stripTypeScriptTypes(/export (function refusedBy[\s\S]*?\n\})/.exec(mailKit)?.[1] ?? "")}; return refusedBy;`,
)() as (error: unknown) => string;
const noMailbox = new Function(
  `${stripTypeScriptTypes(/export (function noMailbox[\s\S]*?\n\})/.exec(mailKit)?.[1] ?? "")}; return noMailbox;`,
)() as (error: unknown) => boolean;
const mailAddress = new Function(
  `${stripTypeScriptTypes(
    /export const mailFrom[\s\S]*?\n\};/.exec(mailKit)?.[0].replaceAll("export ", "") ?? "",
  )}; return mailAddress;`,
)() as () => string | undefined;

// The rule that limits what a target may be sent, as the generated apps get it.
const kitPath: string = "../../adapter-tanstack/templates/src/kit/outgoing.ts";
const { notAllowed, pauseAfter, stopping } = (await import(kitPath)) as {
  stopping: () => boolean;
  notAllowed: unknown;
  pauseAfter: (tries: number) => number;
};

function fixture() {
  vi.useFakeTimers();
  type Row = {
    id: number;
    nextAt: Date;
    sentAt?: Date;
    failedAt?: Date;
    error?: string;
    tries: number;
    createdAt: Date;
    body?: string;
    target?: string;
    entry?: string;
    model?: string | null;
    text?: string;
  };
  const audited: object[] = [];
  const log = { warn: vi.fn(), error: vi.fn() };
  const rows = { mail: [] as Row[], call: [] as Row[], audit: [] as Row[] };
  // A column is its name, and a condition a test of a row: the kit's own conditions are what runs.
  type Test = (row: Row) => boolean;
  const cell = (row: Row, column: string) => (row as unknown as Record<string, unknown>)[column];
  const table = (kind: "mail" | "call" | "audit") =>
    new Proxy({ kind }, { get: (t, name) => (name === "kind" ? t.kind : name) });
  /** What the hosted service's proxy answered a call with, when it was that. */
  const held: { status?: number } = {};
  const mail = table("mail");
  const call = table("call");
  const storage = { failures: 0, words: "database is locked" };
  const db = {
    select: (fields?: { n?: unknown }) => ({
      from: (t: typeof mail) => ({
        where: (test: Test) => ({
          get: () =>
            fields?.n ? { n: rows[t.kind].filter(test).length } : rows[t.kind].find(test),
          all: () => rows[t.kind].filter(test),
          orderBy: () => ({
            limit: (n: number) => ({
              all: () => rows[t.kind].filter(test).slice(0, n),
            }),
          }),
        }),
      }),
    }),
    insert: (t: typeof mail) => ({
      values: (values: object) => ({
        run: () => {
          const now = new Date();
          rows[t.kind].push({ id: 90, tries: 0, createdAt: now, nextAt: now, ...values });
        },
      }),
    }),
    update: (t: typeof mail) => ({
      set: (values: object) => ({
        where: (test: Test) => ({
          run: () => {
            const changed = rows[t.kind].filter(test);
            for (const row of changed) Object.assign(row, values);
            return { changes: changed.length };
          },
        }),
      }),
    }),
    transaction: (fn: (tx: unknown) => void) => {
      if (storage.failures > 0) {
        storage.failures--;
        throw Object.assign(new Error(storage.words), { code: "SQLITE_BUSY" });
      }
      return fn(db);
    },
  };
  const post = vi.fn();
  const sendMail = vi.fn().mockResolvedValue(undefined);
  const source = stripTypeScriptTypes(
    readFileSync(
      new URL("../../adapter-tanstack/templates/src/kit/outgoing.server.ts", import.meta.url),
      "utf8",
    )
      .replace(/^import[\s\S]*?;\n/gm, "")
      .replace(/\bexport /g, "")
      .replace(/import\.meta\.env\.(DEV|SSR)/g, "false"),
  );
  const load = () =>
    new Function(
      "db",
      "outgoingMail",
      "outgoingCall",
      "auditLog",
      "eq",
      "and",
      "count",
      "gt",
      "isNotNull",
      "isNull",
      "lte",
      "sendMail",
      "refusedBy",
      "noMailbox",
      "mailAddress",
      "mailConfigured",
      "audit",
      "log",
      "post",
      "proxied",
      "proxyRefusal",
      "targetSettings",
      "notAllowed",
      "pauseAfter",
      "stopping",
      "withoutTokens",
      "createHmac",
      "randomUUID",
      "outsideTrace",
      "Conflict",
      "timerMessage",
      `${source}; return {sendDue, workedOut, queueMail, queueContact, queueReview, sendAgain, waitingCalls, db};`,
    )(
      db,
      mail,
      call,
      table("audit"),
      (column: string, value: unknown) => (r: Row) => cell(r, column) === value,
      (...tests: Test[]) =>
        (r: Row) =>
          tests.every((test) => test(r)),
      () => "count",
      (column: string, value: Date) => (r: Row) => (cell(r, column) as Date) > value,
      (column: string) => (r: Row) => cell(r, column) != null,
      (column: string) => (r: Row) => cell(r, column) == null,
      (column: string, value: Date) => (r: Row) => (cell(r, column) as Date) <= value,
      sendMail,
      refusedBy,
      noMailbox,
      mailAddress,
      () => true,
      (_tx: unknown, _viewer: unknown, line: object) => {
        audited.push(line);
        rows.audit.push({ at: new Date(), ...line } as unknown as Row);
      },
      log,
      post,
      () => true,
      () => held.status,
      () => ({
        url: "TEST_WEBHOOK_URL",
        secret: "TEST_WEBHOOK_SECRET",
        only: "TEST_WEBHOOK_ONLY",
        since: "TEST_WEBHOOK_SINCE",
      }),
      notAllowed,
      pauseAfter,
      stopping,
      (text: string) => text,
      () => ({ update: () => ({ digest: () => "signature" }) }),
      randomUUID,
      (fn: () => void) => fn(),
      Conflict,
      timerMessage,
    ) as {
      sendDue(): Promise<number>;
      db: unknown;
      queueMail(tx: unknown, viewer: null, happening: object, to: object[], own: boolean): number;
      queueContact(mail: object, kept?: object): void;
      queueReview(mail: object): void;
      sendAgain(viewer: object, again: { call: number } | { mail: number }): void;
      waitingCalls(target: string): number;
      workedOut(
        fields: [string, string, () => unknown, (v: unknown) => string][],
        said?: string[],
      ): {
        labels: [string, string][];
        values: Record<string, string>;
      };
    };
  vi.stubEnv("TEST_WEBHOOK_URL", "https://example.test/hook");
  vi.stubEnv("TEST_WEBHOOK_SECRET", "test");
  const row = (id: number) => ({
    id,
    tries: 0,
    createdAt: new Date(),
    nextAt: new Date(),
    body: "{}",
    target: "test",
  });
  return { rows, row, post, sendMail, load, storage, audited, log, held };
}

afterEach(() => vi.unstubAllEnvs());

test("mail queued during a stalled webhook sends before the webhook finishes, including after module reload", async () => {
  const f = fixture();
  let release = () => {};
  f.post.mockImplementation(
    () =>
      new Promise<number>((resolve) => {
        release = () => resolve(200);
      }),
  );
  f.rows.call.push(f.row(1));
  const first = f.load().sendDue();
  // The transport itself is the barrier, with no real-time sleeps.
  await vi.waitUntil(() => f.post.mock.calls.length === 1);
  f.rows.mail.push(f.row(2));
  const next = f.load().sendDue();
  await vi.waitUntil(() => f.sendMail.mock.calls.length === 1);
  expect(f.rows.call[0]?.sentAt).toBeUndefined();
  release();
  expect(await first).toBe(1);
  expect(await next).toBe(1);
  expect(f.post).toHaveBeenCalledTimes(1);
  expect(f.sendMail).toHaveBeenCalledTimes(1);
});

test("simultaneous drains deduplicate both transports and a failed mail releases its guard", async () => {
  const f = fixture();
  f.rows.mail.push(f.row(1));
  f.rows.call.push(f.row(2));
  f.sendMail.mockRejectedValueOnce(new Error("mail offline"));
  f.post.mockResolvedValue(200);
  const kit = f.load();
  expect(await Promise.all([kit.sendDue(), kit.sendDue()])).toEqual([1, 0]);
  expect(f.post).toHaveBeenCalledTimes(1);
  expect(f.sendMail).toHaveBeenCalledTimes(1);
  f.rows.mail.push(f.row(3));
  expect(await kit.sendDue()).toBe(1);
  expect(f.sendMail).toHaveBeenCalledTimes(2);
});

test("a full mail batch schedules the remaining mail", async () => {
  const f = fixture();
  for (let i = 0; i < 51; i++) f.rows.mail.push(f.row(i));
  expect(await f.load().sendDue()).toBe(50);
  expect(f.sendMail).toHaveBeenCalledTimes(50);
  await vi.runOnlyPendingTimersAsync();
  expect(f.sendMail).toHaveBeenCalledTimes(51);
});

test("a failed webhook releases its guard for later calls and keeps retry timing", async () => {
  const f = fixture();
  f.rows.call.push(f.row(1));
  f.post.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(200);
  const kit = f.load();
  expect(await kit.sendDue()).toBe(0);
  expect(f.rows.call[0]?.nextAt.getTime()).toBe(Date.now() + 60000);
  f.rows.call.push(f.row(2));
  expect(await kit.sendDue()).toBe(1);
  expect(f.post).toHaveBeenCalledTimes(2);
});

test("what is forgotten in the log after the batch was read is not sent, and no line names whom it was to", async () => {
  const f = fixture();
  const mail = (id: number) => ({ ...f.row(id), entry: "told", to: `p${id}@helper.example` });
  f.rows.mail.push(mail(1), mail(2), mail(3));
  f.rows.call.push(f.row(4), f.row(5));
  // While the first of each is on its way, it and the next are forgotten.
  f.sendMail.mockImplementationOnce(async () => {
    f.rows.mail.splice(0, 2);
  });
  f.post.mockImplementationOnce(async () => {
    f.rows.call.splice(0, 2);
    return 200;
  });
  await f.load().sendDue();
  expect(f.sendMail.mock.calls.map(([m]) => m.to)).toEqual([
    "p1@helper.example",
    "p3@helper.example",
  ]);
  expect(f.post).toHaveBeenCalledTimes(1);
  const mailed = f.audited.filter((line) => (line as { action: string }).action === "mailed");
  expect(mailed).toMatchObject([
    { details: { outgoing: "told" } },
    { details: { outgoing: "told", email: "p3@helper.example" } },
  ]);
  expect(JSON.stringify(f.audited)).not.toContain("p1@");
});

test("a mail that failed after it was forgotten leaves no line and is not tried again", async () => {
  const f = fixture();
  f.rows.mail.push({ ...f.row(1), entry: "told" });
  f.sendMail.mockImplementationOnce(async () => {
    f.rows.mail.length = 0;
    throw new Error("550 <per@helper.example> unknown");
  });
  const kit = f.load();
  await kit.sendDue();
  await kit.sendDue();
  expect(f.sendMail).toHaveBeenCalledTimes(1);
  expect(f.audited).toEqual([]);
});

/** The keys the receiver was given, call by call. */
const keysOf = (post: { mock: { calls: unknown[][] } }) =>
  post.mock.calls.map((c) => (c[1] as Record<string, string>)["Idempotency-Key"]);

const HOUR = 60 * 60_000;

test("a call's key is the same on every try, Send again and its new day included (T5012)", async () => {
  const { rows, row, post, load, held, audited } = fixture();
  rows.call.push(row(1));
  const began = Date.now();
  const { sendDue, sendAgain } = load();
  /** Turns every minute until the call is given up, by hourly answers: how long that took. */
  const untilGivenUp = async (answers: (number | undefined)[]) => {
    const from = Date.now();
    while (!rows.call[0]?.failedAt) {
      held.status = answers[Math.floor((Date.now() - from) / HOUR) % answers.length];
      await sendDue();
      vi.setSystemTime(Date.now() + 60_000);
      expect(Date.now() - from).toBeLessThan(28 * HOUR);
    }
    return rows.call[0].failedAt.getTime() - from;
  };
  post.mockRejectedValue(new Error("no answer"));
  expect(await untilGivenUp([undefined])).toBeGreaterThanOrEqual(24 * HOUR);
  // Days later: a whole day again, and once more, whatever mix of answers there is: the hosted
  // service's proxy asking to wait a minute (407) or ten (429), and the receiver's own errors.
  for (const answers of [[undefined], [407, undefined], [429, 407, undefined], [429]]) {
    vi.setSystemTime(Date.now() + 72 * HOUR);
    sendAgain({ role: "admin" }, { call: 1 });
    expect(rows.call[0]?.failedAt).toBeNull();
    expect(audited.at(-1)).toMatchObject({ action: "call sent again", details: { call: 1 } });
    expect(await untilGivenUp(answers)).toBeGreaterThanOrEqual(24 * HOUR);
  }
  sendAgain({ role: "admin" }, { call: 1 });
  post.mockResolvedValue(200);
  await sendDue();
  expect(rows.call[0]?.sentAt).toBeInstanceOf(Date);
  // The key an app built before had, so a rebuild changes none under way.
  expect(new Set(keysOf(post))).toEqual(new Set([`1-${began}`]));
  // Sent: Send again does and says nothing.
  const lines = audited.length;
  sendAgain({ role: "admin" }, { call: 1 });
  expect(audited).toHaveLength(lines);
});

test("Send again on a mail says who asked, and does nothing for one that is not given up", async () => {
  const { rows, row, sendMail, load, audited } = fixture();
  rows.mail.push({ ...row(1), entry: "welcome", to: "a@b.example", failedAt: new Date() } as never);
  const { sendDue, sendAgain } = load();
  sendAgain({ role: "admin" }, { mail: 1 });
  const line = {
    action: "mail sent again",
    details: { outgoing: "welcome", email: "a@b.example", mail: 1 },
  };
  expect(audited).toMatchObject([line]);
  // Waiting, and then sent: a second press changes and says nothing.
  sendAgain({ role: "admin" }, { mail: 1 });
  expect(audited).toHaveLength(1);
  await sendDue();
  expect(sendMail).toHaveBeenCalledTimes(1);
  const lines = audited.length;
  sendAgain({ role: "admin" }, { mail: 1 });
  await sendDue();
  expect(sendMail).toHaveBeenCalledTimes(1);
  expect(audited).toHaveLength(lines);
  expect(() => sendAgain({ role: "support" }, { mail: 1 })).toThrow();
});

test("only its own Send again gives an old call a new day (T5012)", async () => {
  const { rows, row, post, load } = fixture();
  const old = new Date(Date.now() - 48 * HOUR);
  rows.call.push(
    { ...row(1), createdAt: old, tries: 9 },
    { ...row(2), createdAt: old, failedAt: old },
  );
  post.mockRejectedValue(new Error("no answer"));
  // One more that was given up, and that nobody sends again.
  rows.call.push({ ...row(3), createdAt: old, failedAt: old });
  const { sendDue, sendAgain } = load();
  sendAgain({ role: "admin" }, { call: 2 });
  expect(rows.call.map((c) => c.failedAt)).toEqual([undefined, null, old]);
  // A line of another kind with the same number, as an app's own code may write.
  rows.audit.push({ at: new Date(), action: "rang", details: { call: 1 } } as never);
  await sendDue();
  expect(rows.call[0]?.failedAt).toBeInstanceOf(Date);
  expect(rows.call[1]?.failedAt).toBeNull();
  expect(keysOf(post)).toEqual([`1-${old.getTime()}`, `2-${old.getTime()}`]);
});

test("a call that waited longer than a day has its day of tries, and its first failure is said once", async () => {
  const { rows, row, post, load, audited } = fixture();
  rows.call.push({ ...row(1), createdAt: new Date(Date.now() - 48 * HOUR) });
  post.mockResolvedValue(503);
  const { sendDue } = load();
  const from = Date.now();
  await sendDue();
  const first = { action: "call not made yet", details: { target: "test", call: 1 } };
  expect(rows.call[0]).toMatchObject({ tries: 1 });
  expect(rows.call[0]?.failedAt).toBeUndefined();
  expect(audited).toMatchObject([first]);
  while (!rows.call[0]?.failedAt && Date.now() - from < 30 * HOUR) {
    vi.setSystemTime(Date.now() + 10 * 60_000);
    await sendDue();
  }
  const took = Number(rows.call[0]?.failedAt) - from;
  expect(took).toBeGreaterThanOrEqual(24 * HOUR);
  expect(took).toBeLessThan(28 * HOUR);
  expect(audited).toMatchObject([first, { action: "call not made", details: { call: 1 } }]);
});

test("a mail that waited longer than a day has its day of tries", async () => {
  const { rows, row, sendMail, load } = fixture();
  rows.mail.push({ ...row(1), createdAt: new Date(Date.now() - 48 * HOUR) });
  sendMail.mockRejectedValue(new Error("connect ECONNREFUSED"));
  const { sendDue } = load();
  const from = Date.now();
  while (!rows.mail[0]?.failedAt && Date.now() - from < 30 * HOUR) {
    await sendDue();
    vi.setSystemTime(Date.now() + 10 * 60_000);
  }
  const took = Number(rows.mail[0]?.failedAt) - from;
  expect(took).toBeGreaterThanOrEqual(24 * HOUR);
  expect(took).toBeLessThan(28 * HOUR);
});

test("a mail to no mailbox is given up at once; what can be lifted is tried again", async () => {
  // As nodemailer 11.4.1 throws them, read from a server that answered so.
  const refused = (command: string, response: string, code = "EENVELOPE") =>
    Object.assign(new Error(response), {
      code,
      command,
      response,
      responseCode: Number(response.slice(0, 3)),
    });
  const gone = [
    "550 5.1.1 no such user",
    "550-5.1.1 The account\n550 5.1.1 does not exist",
    "550 No such user",
    "553 5.1.3 bad address",
  ].map((answer) => refused("RCPT TO", answer));
  const lifted = [
    refused("RCPT TO", "451 4.3.0 later"),
    refused("RCPT TO", "550 5.7.1 This app's mail is paused"),
    refused("RCPT TO", "550-5.7.1 Not\n550 5.7.1 allowed"),
    refused("RCPT TO", "552 5.2.2 mailbox full"),
    refused("MAIL FROM", "550 5.1.8 bad sender"),
    refused("AUTH PLAIN", "535 5.7.8 bad credentials", "EAUTH"),
    new Error("550 5.1.1 only in words"),
  ];
  for (const [errors, givenUp] of [
    [gone, true],
    [lifted, false],
  ] as const)
    for (const error of errors) {
      const { rows, row, sendMail, load, audited } = fixture();
      rows.mail.push(row(1));
      sendMail.mockRejectedValue(error);
      await load().sendDue();
      expect([error.message, Boolean(rows.mail[0]?.failedAt)]).toEqual([error.message, givenUp]);
      expect(audited).toMatchObject([
        givenUp
          ? { action: "mail not sent", details: { mail: 1 } }
          : { action: "mail not sent yet" },
      ]);
    }
});

test("a reviewer's mail the server does not take is tried again and shown in Activity", async () => {
  const { rows, sendMail, load, audited } = fixture();
  sendMail.mockRejectedValueOnce(new Error("connect ECONNREFUSED"));
  load().queueReview({ to: "ada@market.example", subject: "A file awaits", text: "It waits" });
  await vi.advanceTimersByTimeAsync(0);
  expect(rows.mail[0]).toMatchObject({ entry: ":review", tries: 1 });
  await vi.advanceTimersByTimeAsync(60_000);
  await load().sendDue();
  expect(rows.mail[0]?.sentAt).toBeInstanceOf(Date);
  const details = { outgoing: ":review", email: "ada@market.example" };
  expect(audited).toMatchObject([
    { action: "mail not sent yet", details },
    { action: "mailed", details },
  ]);
});

test("a mail that goes twice has one Message-ID, an entry's and a contact form's", async () => {
  const { rows, sendMail, load } = fixture();
  const kit = load();
  const happening = { entry: "made", model: "Request", record: 1, subject: "Made", fields: [] };
  kit.queueMail(kit.db, null, happening, [{ id: "u1", email: "ada@example.com" }], true);
  kit.queueContact({ to: "owner@shop.example", subject: "Hello", text: "Hello" });
  for (const [i, row] of rows.mail.entries()) row.id = i + 1;
  const ids = () => sendMail.mock.calls.map(([mail]) => (mail as { messageId?: string }).messageId);
  await kit.sendDue();
  // Stopped before the result was written: the rows are as they were.
  for (const row of rows.mail) row.sentAt = undefined;
  await kit.sendDue();
  expect(ids()).toHaveLength(4);
  expect(ids()[0]).toMatch(/^<[0-9a-f-]{36}@[a-z.]+>$/);
  expect(ids().slice(2)).toEqual(ids().slice(0, 2));
  expect(new Set(ids()).size).toBe(2);
});

test("a mail kept for nobody in the preview is never sent, also once the app has a mail server (T7337)", async () => {
  const { rows, sendMail, load } = fixture();
  const kit = load();
  const happening = { entry: "made", model: "Request", record: 1, subject: "Made", fields: [] };
  const standIn = { id: "dev-admin", email: "dev-admin@example.com", standIn: true };
  kit.queueMail(kit.db, null, happening, [standIn, { id: "u1", email: "ada@example.com" }], true);
  for (const [i, row] of rows.mail.entries()) row.id = i + 1;
  expect(rows.mail).toHaveLength(2);
  // The fixture's app has a mail server; started again, and asked to send it again, it stays.
  for (const started of [kit, load()]) {
    await started.sendDue();
    started.sendAgain({ id: "u2", role: "admin" }, { mail: 1 });
    await started.sendDue();
  }
  expect(sendMail.mock.calls.map(([mail]) => (mail as { to: string }).to)).toEqual([
    "ada@example.com",
  ]);
});

// The lines of the server itself that hear the signal (templates/server.mjs).
const serverSource = readFileSync(
  new URL("../../adapter-tanstack/templates/server.mjs", import.meta.url),
  "utf8",
);
const signalled = /^for \(const signal of [\s\S]*?\n {2}\}\);\n/m.exec(serverSource)?.[0] ?? "";

test.each(["SIGTERM", "SIGINT"])(
  "asked to stop by %s, the outbox finishes what is under way and begins nothing new",
  async (signal) => {
    const { rows, row, post, sendMail, load } = fixture();
    const server = new EventEmitter();
    new Function("process", signalled)(server);
    rows.mail.push(row(1), row(2));
    rows.call.push(row(1), row(2));
    const release: (() => void)[] = [];
    sendMail.mockImplementation(() => new Promise<void>((done) => release.push(() => done())));
    post.mockImplementation(() => new Promise<number>((done) => release.push(() => done(200))));
    const { sendDue } = load();
    const sending = sendDue();
    await vi.advanceTimersByTimeAsync(0);
    expect([sendMail.mock.calls.length, post.mock.calls.length]).toEqual([1, 1]);
    expect(stopping()).toBe(false);
    server.emit(signal);
    expect(stopping()).toBe(true);
    for (const done of release) done();
    await sending;
    await sendDue();
    expect([sendMail.mock.calls.length, post.mock.calls.length]).toEqual([1, 1]);
    for (const [first, second] of [rows.mail, rows.call]) {
      expect(first?.sentAt).toBeInstanceOf(Date);
      // Untouched: due, so the next start sends it.
      expect(second).toMatchObject({ tries: 0 });
      expect(second?.sentAt ?? second?.failedAt).toBeUndefined();
    }
  },
);

test("calls to a target with no address wait, said once in Activity and counted, and go when it is set (T5012)", async () => {
  const { rows, row, post, load, audited } = fixture();
  vi.stubEnv("TEST_WEBHOOK_URL", "");
  rows.call.push(row(1), row(2));
  post.mockResolvedValue(200);
  const { sendDue, sendAgain, waitingCalls } = load();
  await sendDue();
  const said = [{ action: "calls waiting", details: { target: "test" } }];
  expect(audited).toEqual(said);
  // Not given up: Send again leaves it waiting, and says nothing.
  for (const call of [1, 2]) sendAgain({ role: "admin" }, { call });
  expect(waitingCalls("test")).toBe(2);
  expect(waitingCalls("other")).toBe(0);
  // Looked at again every ten minutes, a later call among them: nothing more is said.
  rows.call.push(row(3));
  for (let i = 0; i < 3; i++) {
    vi.setSystemTime(Date.now() + 11 * 60_000);
    await sendDue();
  }
  expect(audited).toEqual(said);
  expect(waitingCalls("test")).toBe(3);
  expect(post).not.toHaveBeenCalled();
  // Set: they go, and none is counted. Unset again: a new line.
  vi.stubEnv("TEST_WEBHOOK_URL", "https://example.test/hook");
  vi.setSystemTime(Date.now() + 11 * 60_000);
  await sendDue();
  expect(post).toHaveBeenCalledTimes(3);
  expect(waitingCalls("test")).toBe(0);
  vi.stubEnv("TEST_WEBHOOK_SECRET", "");
  rows.call.push(row(4));
  await sendDue();
  expect(audited.filter((l) => (l as { action: string }).action === "calls waiting")).toHaveLength(
    2,
  );
});

test("a target is sent only the entries its limits name, by the limits of each try", async () => {
  const f = fixture();
  const call = (id: number, mark: string, at = "2027-01-05T08:00:00.000Z") => ({
    ...f.row(id),
    entry: "told",
    model: "Case",
    body: JSON.stringify({ event: "told", at, record: { id }, mark }),
  });
  f.post.mockResolvedValue(200);
  const kit = f.load();
  vi.stubEnv("TEST_WEBHOOK_ONLY", "aa");
  f.rows.call.push(call(1, "aa"), call(2, "bb"), { ...f.row(3), entry: "tell", model: null });
  expect(await kit.sendDue()).toBe(1);
  // What went is what was queued, to the byte.
  expect(f.post.mock.calls.map((c) => c[2])).toEqual([call(1, "aa").body]);
  expect(f.rows.call.map((c) => [Boolean(c.sentAt), Boolean(c.failedAt)])).toEqual([
    [true, false],
    [false, true],
    [false, true],
  ]);
  expect(f.audited.slice(1)).toMatchObject(
    [
      { action: "call not made", details: { outgoing: "told", call: 2 } },
      { action: "call not made", details: { outgoing: "tell", call: 3 } },
    ].map((line) => ({
      ...line,
      details: { ...line.details, error: expect.stringMatching(/^Not sent: /) },
    })),
  );
  // One that failed under a wider limit is held to the one of its next try.
  f.post.mockRejectedValueOnce(new Error("offline"));
  f.rows.call.push(call(4, "aa"));
  expect(await kit.sendDue()).toBe(0);
  vi.stubEnv("TEST_WEBHOOK_ONLY", "cc");
  vi.advanceTimersByTime(61_000);
  expect(await kit.sendDue()).toBe(0);
  expect(f.rows.call[3]?.failedAt).toBeDefined();
  expect(f.post).toHaveBeenCalledTimes(2);
  // "Send again" makes the row new, not what happened: SINCE goes by the call's own time.
  vi.stubEnv("TEST_WEBHOOK_ONLY", undefined);
  vi.stubEnv("TEST_WEBHOOK_SINCE", "2027-01-05T09:00:00Z");
  f.rows.call.push(call(5, "aa"), call(6, "aa", "2027-01-05T09:00:00.000Z"));
  expect(await kit.sendDue()).toBe(1);
  expect(f.rows.call.slice(4).map((c) => Boolean(c.sentAt))).toEqual([false, true]);
});

for (const kind of ["mail", "call"] as const) {
  test(`a ${kind} whose result cannot be recorded in ten tries is marked failed, and its lane goes on`, async () => {
    const f = fixture();
    f.rows[kind].push(f.row(1));
    f.post.mockResolvedValue(200);
    // Ten writes fail; the eleventh, the row's failure mark, goes through.
    f.storage.failures = 10;
    const sending = f.load().sendDue();
    // The backoff: 1, 2, 4, 8, 16 s, then 30 s a time.
    await vi.advanceTimersByTimeAsync(200_000);
    // The transport did its part (counted as sent), but the row says failed, with the reason.
    expect(await sending).toBe(1);
    expect(f.rows[kind][0]?.sentAt).toBeUndefined();
    expect(f.rows[kind][0]?.failedAt).toBeInstanceOf(Date);
    expect(f.rows[kind][0]?.error).toContain("The result was not recorded");
    expect(kind === "mail" ? f.sendMail : f.post).toHaveBeenCalledTimes(1);
    // The lane is free: the next row sends, nothing is sent again.
    f.rows[kind].push(f.row(2));
    expect(await f.load().sendDue()).toBe(1);
    expect(kind === "mail" ? f.sendMail : f.post).toHaveBeenCalledTimes(2);
    // Held back from a retry, not from a person.
    const { sendAgain, sendDue } = f.load();
    sendAgain({ role: "admin" }, kind === "mail" ? { mail: 1 } : { call: 1 });
    expect(await sendDue()).toBe(1);
    expect(kind === "mail" ? f.sendMail : f.post).toHaveBeenCalledTimes(3);
  });

  test(`a ${kind} sent whose result and failure mark both cannot be recorded is still not sent again by this process`, async () => {
    const f = fixture();
    f.rows[kind].push(f.row(1));
    f.post.mockResolvedValue(200);
    // Ten writes and the failure mark all fail: the row stays as it was, due.
    f.storage.failures = 11;
    const sending = f.load().sendDue();
    await vi.advanceTimersByTimeAsync(200_000);
    expect(await sending).toBe(1);
    expect(f.rows[kind][0]?.sentAt).toBeUndefined();
    expect(f.rows[kind][0]?.failedAt).toBeUndefined();
    // Due still, but remembered: the next drain in this process leaves it, and sends the rest.
    f.rows[kind].push(f.row(2));
    expect(await f.load().sendDue()).toBe(1);
    expect(kind === "mail" ? f.sendMail : f.post).toHaveBeenCalledTimes(2);
  });

  test(`a ${kind} that failed to send, whose failure cannot be recorded, stays due and is tried again`, async () => {
    const f = fixture();
    f.rows[kind].push(f.row(1));
    if (kind === "mail") f.sendMail.mockRejectedValueOnce(new Error("offline"));
    else f.post.mockRejectedValueOnce(new Error("offline"));
    f.post.mockResolvedValue(200);
    f.storage.failures = 10;
    const sending = f.load().sendDue();
    await vi.advanceTimersByTimeAsync(200_000);
    expect(await sending).toBe(0);
    // Not marked failed, no retry pause written: due as it was.
    expect(f.rows[kind][0]?.failedAt).toBeUndefined();
    expect(f.rows[kind][0]?.error).toBeUndefined();
    expect(f.rows[kind][0]?.nextAt.getTime()).toBeLessThanOrEqual(Date.now());
    // The next drain tries the transport again, and this time records it.
    expect(await f.load().sendDue()).toBe(1);
    expect(f.rows[kind][0]?.sentAt).toBeInstanceOf(Date);
    expect(kind === "mail" ? f.sendMail : f.post).toHaveBeenCalledTimes(2);
  });

  test(`a successful ${kind} retries its busy database acknowledgement without resending`, async () => {
    const f = fixture();
    f.rows[kind].push(f.row(1));
    f.post.mockResolvedValue(200);
    f.storage.failures = 1;
    const sending = f.load().sendDue();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.rows[kind][0]?.error).toBeUndefined();
    expect(await f.load().sendDue()).toBe(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await sending).toBe(1);
    expect(f.rows[kind][0]?.sentAt).toBeInstanceOf(Date);
    expect(kind === "mail" ? f.sendMail : f.post).toHaveBeenCalledTimes(1);
  });
}

test("worked-out values a mail names: written as the page writes them; one its own words name and that has no value refuses the change (record-documents.md §3)", () => {
  const { workedOut } = fixture().load();
  const money = (v: unknown) => `€${(Number(v) / 100).toFixed(2)}`;
  expect(workedOut([["total", "Total", () => 12345, money]])).toEqual({
    labels: [["total", "Total"]],
    values: { total: "€123.45" },
  });
  // Nothing worked out is a value: an empty invoice's total is zero, and says so.
  expect(workedOut([["total", "Total", () => 0, money]]).values.total).toBe("€0.00");
  for (const missing of [
    () => null,
    () => undefined,
    () => "",
    () => Number.NaN,
    () => Number.POSITIVE_INFINITY,
    () => new Date(Number.NaN),
  ]) {
    const named: Parameters<typeof workedOut>[0] = [
      ["number", "Number", () => "2026-001", String],
      ["total", "Total", missing, money],
    ];
    expect(() => workedOut(named, ["total"])).toThrow(new Conflict("no-value:Total"));
    // Only listed, it is an empty line, and the change stands (T6906).
    expect(workedOut(named, ["number"]).values).toEqual({ number: "2026-001", total: "" });
  }
  // A formula that fails is a fault, not a missing value: nothing goes out on it, listed or named.
  const fails: Parameters<typeof workedOut>[0] = [
    [
      "total",
      "Total",
      () => {
        throw new TypeError("no lines");
      },
      money,
    ],
  ];
  for (const said of [["total"], []])
    expect(() => workedOut(fails, said)).toThrow(new Conflict("no-value:Total"));
  // A value its page writes as nothing has none to send either.
  expect(() => workedOut([["total", "Total", () => 5, () => " "]], ["total"])).toThrow(
    new Conflict("no-value:Total"),
  );
  // A refusal made while working it out stands as it was.
  expect(() =>
    workedOut([
      [
        "total",
        "Total",
        () => {
          throw new Conflict("full");
        },
        money,
      ],
    ]),
  ).toThrow(new Conflict("full"));
});

// T4652: a visitor's message, whose mail server repeats the address and the words it refuses.
const written = {
  to: "owner@shop.example",
  replyTo: '"Karin" <karin@home.example>',
  subject: "About “Porch”",
  text: "Karin (karin@home.example) wrote: paint our porch",
};
const echoes = () =>
  Object.assign(new Error(`554 refused karin@home.example: ${written.text}`), {
    code: "EMESSAGE",
    responseCode: 554,
    response: `554 ${written.text}`,
  });

test("a contact form's mail that is refused, tried again and given up says only the server's codes", async () => {
  const f = fixture();
  f.sendMail.mockImplementation(async () => {
    throw echoes();
  });
  f.load().queueContact(written, { model: "Enquiry", record: 40 });
  await vi.advanceTimersByTimeAsync(0);
  const [row] = f.rows.mail;
  expect(row).toMatchObject({ entry: ":contact", tries: 1, error: "EMESSAGE 554" });
  const first = {
    action: "mail not sent yet",
    model: "Enquiry",
    record: 40,
    details: { outgoing: ":contact", email: "owner@shop.example" },
  };
  expect(f.audited).toEqual([first]);
  await vi.advanceTimersByTimeAsync(60_000);
  await f.load().sendDue();
  expect(row).toMatchObject({ tries: 2, error: "EMESSAGE 554" });
  await vi.advanceTimersByTimeAsync(24 * 3600_000);
  await f.load().sendDue();
  expect(row?.failedAt).toBeInstanceOf(Date);
  expect(f.audited).toEqual([
    first,
    {
      action: "mail not sent",
      model: "Enquiry",
      record: 40,
      details: {
        outgoing: ":contact",
        email: "owner@shop.example",
        mail: 90,
        error: "EMESSAGE 554",
      },
    },
  ]);
  expect(f.log.warn).toHaveBeenCalledTimes(3);
  expect(
    JSON.stringify([row?.error, f.audited, f.log.warn.mock.calls, f.log.error.mock.calls]),
  ).not.toMatch(/karin|porch/i);
});

test("a contact form's mail that went keeps no copy of what the visitor wrote; another mail keeps its text", async () => {
  const f = fixture();
  f.load().queueContact(written, { model: "Enquiry", record: 40 });
  f.rows.mail.push({ ...f.row(2), entry: "projectMade", text: "A project was made" });
  await vi.advanceTimersByTimeAsync(0);
  const [contact, other] = f.rows.mail;
  expect(f.sendMail).toHaveBeenCalledWith(expect.objectContaining({ text: written.text }));
  expect(contact?.sentAt).toBeInstanceOf(Date);
  expect(contact).toMatchObject({ text: "", replyTo: null });
  expect(other).toMatchObject({ text: "A project was made" });
});

test.each([
  ['"Support@Acme" <support@acme.example>', "acme.example"],
  ["Acme <support@acme.example>", "acme.example"],
  ["support@acme.example (Support@Work)", "acme.example"],
  ['"<a@b.example>" <support@acme.example>', "acme.example"],
  [undefined, "localhost"],
])(
  "a thread mail's id is at the domain of the address, whatever the name in MAIL_FROM: %s",
  async (from, domain) => {
    vi.stubEnv("MAIL_FROM", from);
    const f = fixture();
    const kit = f.load();
    const keep = vi.fn();
    const thread = { tag: "[Acme #1]", references: ["<first@acme.example>"], keep };
    const happening = { entry: "replied", model: "Request", record: 1, subject: "Re", fields: [] };
    const to = [{ id: "u1", email: "ada@example.com" }];
    expect(kit.queueMail(kit.db, null, { ...happening, thread }, to, true)).toBe(1);
    await vi.advanceTimersByTimeAsync(0);
    const id = keep.mock.calls[0]?.[0] as string;
    expect(id).toMatch(/^<[0-9a-f-]{36}@[a-z.]+>$/);
    expect(id.endsWith(`@${domain}>`)).toBe(true);
    // The one kept for the thread is the one the mail goes out with.
    expect(f.rows.mail[0]).toMatchObject({ messageId: id });
    expect(f.sendMail).toHaveBeenCalledWith(expect.objectContaining({ messageId: id }));
  },
);

test("an outgoing entry called contact keeps its mail as any other, beside a contact form's", async () => {
  // The spec takes the one name and refuses the form's own.
  const named = (name: string) =>
    validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1\napp: { name: Shop }\nmodels: { Contact: { fields: { name: string! } } }\noutgoing:\n  "${name}": { when: Contact created, to: mail, recipient: owner }\n`,
    }).diagnostics.filter((d) => d.severity === "error");
  expect(named("contact")).toEqual([]);
  expect(named(":contact").map((d) => d.code)).toEqual(["invalid-name"]);
  const f = fixture();
  const own = { text: "A contact was added", replyTo: "desk@shop.example" };
  f.rows.mail.push({ ...f.row(2), entry: "contact", ...own });
  f.load().queueContact(written, { model: "Enquiry", record: 40 });
  await vi.advanceTimersByTimeAsync(0);
  const [entry, form] = f.rows.mail;
  expect(entry?.sentAt).toBeInstanceOf(Date);
  expect(entry).toMatchObject(own);
  expect(form?.sentAt).toBeInstanceOf(Date);
  expect(form).toMatchObject({ text: "", replyTo: null });
});

test("a mail an older version queued as contact is sent, keeps its text and says only codes", async () => {
  const f = fixture();
  f.rows.mail.push({ ...f.row(1), entry: "contact", text: written.text });
  f.sendMail.mockImplementationOnce(async () => {
    throw echoes();
  });
  await f.load().sendDue();
  expect(f.rows.mail[0]).toMatchObject({ tries: 1, error: "EMESSAGE 554" });
  await vi.advanceTimersByTimeAsync(60_000);
  await f.load().sendDue();
  expect(f.rows.mail[0]?.sentAt).toBeInstanceOf(Date);
  expect(f.rows.mail[0]).toMatchObject({ text: written.text });
});

test("a contact form's mail whose result cannot be recorded says only the database's code", async () => {
  const f = fixture();
  f.rows.mail.push({ ...f.row(1), entry: ":contact" });
  f.storage.failures = 10;
  f.storage.words = "params: karin@home.example, paint our porch";
  const sending = f.load().sendDue();
  await vi.advanceTimersByTimeAsync(200_000);
  await sending;
  expect(f.rows.mail[0]?.error).toBe("The result was not recorded: SQLITE_BUSY");
  const said = f.log.error.mock.calls.map(([line, values]) => `${line} ${values?.error}`).join();
  expect(said).toContain("SQLITE_BUSY");
  expect(JSON.stringify(f.audited) + said).not.toMatch(/karin|porch/i);
});

test("any other mail keeps the mail server's words, for the app's administrator", async () => {
  const f = fixture();
  f.rows.mail.push({ ...f.row(1), entry: "projectMade" });
  f.sendMail.mockRejectedValueOnce(new Error("550 no such user"));
  await f.load().sendDue();
  expect(f.rows.mail[0]?.error).toBe("550 no such user");
});
