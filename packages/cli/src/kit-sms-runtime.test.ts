import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Column, type SQL, sql } from "./test-drizzle.js";

const m = vi.hoisted(() => ({
  db: {},
  schema: {} as Record<string, Record<string, Column>>,
  lines: [] as { action: string; by?: unknown; details: { sms: number; error?: string } }[],
}));
vi.mock("drizzle-orm", () => import("./test-drizzle.js"));
vi.mock("#/db", () => ({ db: m.db }));
vi.mock("#/db/schema", () => m.schema);
vi.mock("../../adapter-tanstack/templates/src/kit/audit.server", () => ({
  audit: (_tx: unknown, by: unknown, line: (typeof m.lines)[number]) =>
    m.lines.push(by ? { ...line, by } : line),
}));
// The outbox's timer: the tests call the lane themselves.
vi.mock("../../adapter-tanstack/templates/src/kit/outgoing.server", () => ({
  linkTo: () => "",
  sendSoon() {},
}));
vi.mock("../../adapter-tanstack/templates/src/kit/visitor", () => ({ dataDir: "/nowhere" }));
const warn = vi.hoisted(() => vi.fn());
vi.mock("../../adapter-tanstack/templates/src/kit/log.server", () => ({ log: { warn } }));

// The tables as the generated schema has them (adapter-tanstack's schema.ts), the moments and the
// yes and no by name: SQLite keeps both as numbers.
const TABLES = {
  userPhones:
    "userId text primary key, phone text not null, confirmedAt, codeHash, codeUntil, codeTries integer not null default 0",
  notificationChoices: "id integer primary key, userId text, entry text, channel text",
  outgoingSms:
    'id integer primary key, createdAt, entry text, model, recordId, userId, "to" text, text text, tries integer not null default 0, nextAt, sentAt, failedAt, unknown integer not null default 0, error',
};
const MOMENTS = ["confirmedAt", "codeUntil", "createdAt", "nextAt", "sentAt", "failedAt"];

type Row = Record<string, unknown>;
type Table = Record<string, Column>;
let database: DatabaseSync;
const nameOf = (table: Table) => (Object.values(table)[0] as Column).table;
const given = (row: Row) => Object.entries(row).filter(([, value]) => value !== undefined);
const valuesOf = (row: Row) => given(row).flatMap(([, value]) => sql`${value}`.args);
const setOf = (row: Row) =>
  given(row)
    .map(([name]) => `"${name}" = ?`)
    .join(", ");
const run = (text: string, args: SQLInputValue[]) => ({
  run: () => database.prepare(text).run(...args),
});

/** A stored value as Drizzle gives it, by its column. */
function read(column: string, value: unknown) {
  if (column === "unknown") return value === 1;
  return MOMENTS.includes(column) && value !== null ? new Date(Number(value)) : value;
}

/** The rows a select finds; `columns` says which column a name is, where it is not its own. */
const rows = (text: string, args: SQLInputValue[] = [], columns: Record<string, unknown> = {}) =>
  database
    .prepare(text)
    .all(...args)
    .map((row) =>
      Object.fromEntries(
        Object.entries(row).map(([name, value]) => {
          const column = columns[name];
          return [name, read(column instanceof Column ? column.name : name, value)];
        }),
      ),
    );

Object.assign(m.db, {
  select: (columns?: Record<string, Column | SQL>) => ({
    from: (table: Table) => {
      const list = Object.entries(columns ?? table).map(
        ([as, c]) => `${sql`${c}`.text} as "${as}"`,
      );
      const found = (text: string, args: SQLInputValue[]) => ({
        all: () => rows(text, args, columns),
        get: () => rows(text, args, columns)[0],
      });
      return {
        where: (condition: SQL) => {
          const text = `select ${list.join(", ")} from "${nameOf(table)}" where ${condition.text}`;
          return {
            ...found(text, condition.args),
            orderBy: (order: SQL) => ({
              limit: (n: number) =>
                found(`${text} order by ${order.text} limit ${n}`, condition.args),
            }),
          };
        },
      };
    },
  }),
  insert: (table: Table) => ({
    values: (values: Row) => {
      const now = new Date();
      const row =
        table === m.schema.outgoingSms ? { createdAt: now, nextAt: now, ...values } : values;
      const names = given(row).map(([name]) => `"${name}"`);
      const text = `insert into "${nameOf(table)}" (${names}) values (${names.map(() => "?")})`;
      return {
        ...run(text, valuesOf(row)),
        onConflictDoUpdate: ({ target, set }: { target: Column; set: Row }) =>
          run(`${text} on conflict ("${target.name}") do update set ${setOf(set)}`, [
            ...valuesOf(row),
            ...valuesOf(set),
          ]),
      };
    },
  }),
  update: (table: Table) => ({
    set: (set: Row) => ({
      where: (condition: SQL) =>
        run(`update "${nameOf(table)}" set ${setOf(set)} where ${condition.text}`, [
          ...valuesOf(set),
          ...condition.args,
        ]),
    }),
  }),
  delete: (table: Table) => ({
    where: (condition: SQL) =>
      run(`delete from "${nameOf(table)}" where ${condition.text}`, condition.args),
  }),
  transaction: (work: (tx: unknown) => unknown) => work(m.db),
});

type Kit = {
  sendPhoneCode(viewer: object, given: string): void;
  confirmPhone(viewer: object, code: string): boolean;
  smsChoices(viewer: object, offered: string[]): { phone: string | null; confirmed: boolean };
  smsProvider(): string | null;
};
const lanes = globalThis as {
  appSmsLane?: (now: number) => Promise<number>;
  appSmsAgain?: (id: number, viewer: object) => boolean;
  appSmsSending?: boolean;
};
// The kit's sms.server.ts, as the generated apps get it (a path the build does not follow).
const path: string = "../../adapter-tanstack/templates/src/kit/sms.server.ts";
let kit: Kit;
let starts = 0;
/** The app started anew: only what the database holds is left. */
async function start() {
  delete lanes.appSmsSending;
  kit = (await import(`${path}?${starts++}`)) as Kit;
}
/** The outbox sends what is due. */
const send = async () => {
  await lanes.appSmsLane?.(Date.now());
};

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

const provider = vi.fn<(url: string, asked: { body: URLSearchParams }) => Promise<Response>>();
const accepted = async () => new Response("{}");
const noAnswer = async () => {
  throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
};
/** The numbers the provider was asked to text, one for each time. */
const asked = () => provider.mock.calls.map(([, { body }]) => body.get("to"));

const admin = { id: "u1", role: "admin" };
/** Numbers set aside for fiction: nobody has them. */
const phone = (n: number) => `+467017406${String(n + 5).padStart(2, "0")}`;
/** Queues a text to a number on a record, as a change does. */
const queue = (to: string) =>
  Number(
    database
      .prepare(
        `insert into outgoingSms (entry, "to", text, createdAt, nextAt) values ('ready', ?, 'It is ready', ?, ?)`,
      )
      .run(to, Date.now(), Date.now()).lastInsertRowid,
  );
const text = (id: number) => rows("select * from outgoingSms where id = ?", [id])[0];

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date("2026-10-05T09:00:00Z"), toFake: ["Date"] });
  vi.stubGlobal("fetch", provider);
  provider.mockReset().mockImplementation(accepted);
  vi.stubEnv("SMS_PROVIDER", "46elks");
  for (const name of ["SMS_KEY", "SMS_SECRET", "SMS_FROM"]) vi.stubEnv(name, "test");
  vi.stubEnv("SMS_MAX_PER_DAY", undefined);
  m.lines.length = 0;
  database = new DatabaseSync(":memory:");
  for (const [name, columns] of Object.entries(TABLES)) {
    database.exec(`create table ${name} (${columns})`);
    const names = rows(`select name from pragma_table_info('${name}')`).map((c) => String(c.name));
    m.schema[name] = Object.fromEntries(names.map((c) => [c, new Column(name, c)]));
  }
  await start();
});
afterEach(() => {
  database.close();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const OVER = "Over the day's limit of texts: Send again works tomorrow.";
const UNKNOWN = "The text provider did not answer: it may have sent it. Not tried again by itself.";

test("a server asked to stop finishes the text under way and begins no other", async () => {
  const asks = Symbol.for("app.stopping");
  const [first, second] = [queue(phone(0)), queue(phone(1))];
  provider.mockImplementationOnce(async () => {
    Reflect.set(globalThis, asks, true);
    return new Response("{}");
  });
  try {
    await send();
  } finally {
    Reflect.deleteProperty(globalThis, asks);
  }
  expect(asked()).toEqual([phone(0)]);
  expect(text(first)?.sentAt).toBeInstanceOf(Date);
  expect(text(second)).toMatchObject({ sentAt: null, failedAt: null, tries: 0 });
  await send();
  expect(asked()).toEqual([phone(0), phone(1)]);
});

test("an app texts at most SMS_MAX_PER_DAY times a day; the rest are given up and said in Activity", async () => {
  vi.stubEnv("SMS_MAX_PER_DAY", "3");
  const ids = [0, 1, 2, 3].map((n) => queue(phone(n)));
  await send();
  expect(asked()).toEqual([phone(0), phone(1), phone(2)]);
  const over = ids[3] as number;
  expect(text(over)).toMatchObject({ sentAt: null, unknown: false, error: OVER });
  expect(m.lines.filter((line) => line.action === "text not sent")).toEqual([
    { action: "text not sent", details: { outgoing: "ready", sms: over, error: OVER } },
  ]);
  // It does not go by itself when the day is over, only when a person sends it again.
  later(DAY + 1);
  await send();
  expect(provider).toHaveBeenCalledTimes(3);
  expect(lanes.appSmsAgain?.(over, admin)).toBe(true);
  await send();
  expect(asked().slice(3)).toEqual([phone(3)]);
});

test.each([undefined, "0", "-5", "2.5", "many"])("a day's cap of %s is 50", async (cap) => {
  vi.stubEnv("SMS_MAX_PER_DAY", cap);
  for (let n = 0; n < 52; n++) queue(phone(n));
  // A batch is 50 too: the second has what is left.
  await send();
  await send();
  expect(provider).toHaveBeenCalledTimes(50);
  expect(rows("select * from outgoingSms where error = ?", [OVER])).toHaveLength(2);
});

test("one number gets at most ten texts a day, and the others still get theirs", async () => {
  const ids = Array.from({ length: 11 }, () => queue(phone(0)));
  queue(phone(1));
  await send();
  expect(asked()).toEqual([...Array(10).fill(phone(0)), phone(1)]);
  expect(text(ids[10] as number)).toMatchObject({ sentAt: null, error: OVER });
});

test("the caps count from when a text went, however long it had waited", async () => {
  vi.stubEnv("SMS_MAX_PER_DAY", "1");
  queue(phone(0));
  later(2 * DAY);
  await send();
  // To the end of the day after it went, the cap is reached.
  later(DAY);
  queue(phone(1));
  await send();
  expect(asked()).toEqual([phone(0)]);
  later(1);
  queue(phone(2));
  await send();
  expect(asked()).toEqual([phone(0), phone(2)]);
});

test("a text that may have gone counts in the app's cap and the number's; a refused one does not", async () => {
  provider.mockImplementationOnce(noAnswer);
  for (let n = 0; n < 11; n++) queue(phone(0));
  await send();
  expect(provider).toHaveBeenCalledTimes(10);

  later(DAY + 1);
  provider.mockClear();
  vi.stubEnv("SMS_MAX_PER_DAY", "2");
  provider.mockImplementationOnce(async () => new Response("", { status: 403 }));
  provider.mockImplementationOnce(noAnswer);
  for (const n of [1, 2, 3, 4]) queue(phone(n));
  await send();
  expect(asked()).toEqual([phone(1), phone(2), phone(3)]);
});

const viewer = { id: "u1", role: "member", name: "Maja", email: "maja@example.test" };
/** Asks for a code, and reads it from the text the provider was given. */
async function askCode() {
  kit.sendPhoneCode(viewer, phone(0));
  await send();
  return /\d{6}/.exec(provider.mock.lastCall?.[1].body.get("message") ?? "")?.[0] ?? "";
}
const wrong = (code: string) => (code === "000000" ? "111111" : "000000");
const confirmed = () => kit.smsChoices(viewer, []).confirmed;
const GONE = "The code has run out. Ask for a new one.";

test("the code typed back confirms the number, once; the code itself is not kept", async () => {
  const code = await askCode();
  expect(asked()).toEqual([phone(0)]);
  expect(confirmed()).toBe(false);
  const kept = [...rows("select * from userPhones"), ...rows("select * from outgoingSms")];
  expect(kept).toHaveLength(2);
  for (const row of kept) expect(Object.values(row).join(" ")).not.toContain(code);
  expect(kit.confirmPhone(viewer, ` ${code} `)).toBe(true);
  expect(confirmed()).toBe(true);
  expect(() => kit.confirmPhone(viewer, code)).toThrow(GONE);
});

test("four wrong tries leave the code good", async () => {
  const code = await askCode();
  for (let n = 0; n < 4; n++) expect(kit.confirmPhone(viewer, wrong(code))).toBe(false);
  expect(kit.confirmPhone(viewer, code)).toBe(true);
});

test("the fifth wrong try ends the code, and a new one has its own five", async () => {
  const code = await askCode();
  for (let n = 0; n < 5; n++) expect(kit.confirmPhone(viewer, wrong(code))).toBe(false);
  expect(() => kit.confirmPhone(viewer, code)).toThrow(GONE);
  expect(confirmed()).toBe(false);
  later(MINUTE);
  const next = await askCode();
  for (let n = 0; n < 4; n++) expect(kit.confirmPhone(viewer, wrong(next))).toBe(false);
  expect(kit.confirmPhone(viewer, next)).toBe(true);
});

test("a code is good for ten minutes and no longer", async () => {
  const late = await askCode();
  later(10 * MINUTE + 1);
  expect(() => kit.confirmPhone(viewer, late)).toThrow(GONE);
  expect(confirmed()).toBe(false);
  const code = await askCode();
  later(10 * MINUTE);
  expect(kit.confirmPhone(viewer, code)).toBe(true);
});

test("a person gets one code a minute and three a day", async () => {
  const LIMIT = "Three codes a day, one a minute: try again later.";
  await askCode();
  later(MINUTE - 1);
  await expect(askCode()).rejects.toThrow(LIMIT);
  later(1);
  await askCode();
  later(MINUTE);
  await askCode();
  later(MINUTE);
  await expect(askCode()).rejects.toThrow(LIMIT);
  expect(provider).toHaveBeenCalledTimes(3);
  // A day after the first there is room for one more.
  later(DAY - 3 * MINUTE + 1);
  await askCode();
  expect(provider).toHaveBeenCalledTimes(4);
});

test("a text the provider gave no answer to is not sent again by itself, only by a person", async () => {
  provider.mockImplementationOnce(noAnswer);
  const id = queue(phone(0));
  await send();
  expect(text(id)).toMatchObject({ sentAt: null, unknown: true, error: UNKNOWN });
  expect(m.lines).toEqual([
    { action: "text unknown", details: { outgoing: "ready", sms: id, error: UNKNOWN } },
  ]);
  for (const wait of [MINUTE, DAY, 7 * DAY]) {
    later(wait);
    await send();
  }
  await start();
  await send();
  expect(provider).toHaveBeenCalledTimes(1);

  // Send again is a new text beside the old one, which stays as it was.
  m.lines.length = 0;
  expect(lanes.appSmsAgain?.(id, admin)).toBe(true);
  // Activity names who asked, and a second press sends no second text.
  expect(m.lines).toEqual([
    { action: "text sent again", by: admin, details: { outgoing: "ready", sms: id } },
  ]);
  expect(lanes.appSmsAgain?.(id, admin)).toBe(false);
  expect(m.lines).toHaveLength(1);
  await send();
  expect(asked()).toEqual([phone(0), phone(0)]);
  expect(provider.mock.calls[1]?.[1].body.get("message")).toBe("It is ready");
  expect(text(id)).toMatchObject({ sentAt: null, unknown: true });
});

test("an app stopped while the provider is asked does not send the text again when it starts", async () => {
  const id = queue(phone(0));
  let row: Row | undefined;
  provider.mockImplementationOnce(() => {
    row = text(id);
    return new Promise(() => {});
  });
  void send();
  // Kept as one that may have gone before the provider has it.
  expect(row).toMatchObject({ failedAt: new Date(), unknown: true, sentAt: null });
  await start();
  later(DAY);
  await send();
  expect(provider).toHaveBeenCalledTimes(1);
});

test("a text whose success could not be recorded is not sent again", async () => {
  database.exec(
    "create trigger locked before update on outgoingSms when new.sentAt is not null begin select raise(abort, 'database is locked'); end",
  );
  const id = queue(phone(0));
  await expect(send()).rejects.toThrow("database is locked");
  database.exec("drop trigger locked");
  expect(text(id)).toMatchObject({ sentAt: null, unknown: true });
  // The lane itself goes on, with the next text.
  queue(phone(1));
  await send();
  expect(asked()).toEqual([phone(0), phone(1)]);
});

test("a text on its way is not taken by a second round, nor sent again when it has gone", async () => {
  let answer = (_: Response) => {};
  provider.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
  );
  const ids = [queue(phone(0)), queue(phone(1))];
  const first = send();
  await send();
  expect(asked()).toEqual([phone(0)]);
  answer(new Response("{}"));
  await first;
  later(DAY);
  await send();
  expect(asked()).toEqual([phone(0), phone(1)]);
  for (const id of ids) {
    expect(text(id)).toMatchObject({ failedAt: null, unknown: false, error: null });
    expect(lanes.appSmsAgain?.(id, admin)).toBe(false);
  }
});

test("a text the provider says it did not take is tried again after a pause, for a day", async () => {
  provider.mockImplementation(async () => new Response("", { status: 429 }));
  const id = queue(phone(0));
  await send();
  expect(text(id)).toMatchObject({ failedAt: null, unknown: false, tries: 1 });
  later(MINUTE - 1);
  await send();
  expect(provider).toHaveBeenCalledTimes(1);
  later(1);
  await send();
  expect(provider).toHaveBeenCalledTimes(2);
  later(DAY);
  await send();
  later(DAY);
  await send();
  expect(provider).toHaveBeenCalledTimes(3);
  expect(text(id)).toMatchObject({ sentAt: null, unknown: false, tries: 3 });
  expect(text(id)?.failedAt).not.toBeNull();
});

test("a text the provider refuses is given up at once", async () => {
  provider.mockImplementation(async () => new Response("", { status: 403 }));
  const id = queue(phone(0));
  await send();
  later(DAY);
  await send();
  expect(provider).toHaveBeenCalledTimes(1);
  expect(text(id)).toMatchObject({ unknown: false, error: "The text provider answered 403." });
});

test("an unsupported provider's value is in neither the text's reason nor Activity", async () => {
  vi.stubEnv("SMS_PROVIDER", "pasted-key-secret");
  const id = queue(phone(0));
  await send();
  expect(text(id)?.error).toContain("SMS_PROVIDER is not supported (46elks is)");
  expect(text(id)?.error).not.toContain("pasted-key-secret");
  const activity = JSON.stringify(m.lines);
  expect(activity).toContain("SMS_PROVIDER is not supported");
  expect(activity).not.toContain("pasted-key-secret");
});

test.each([
  ["46elks", "46elks"],
  ["pasted-key-secret", null],
  ["46ELKS", null],
  ["", null],
  [undefined, null],
])("the provider the app says it has is a supported one or none (%s)", (set, said) => {
  vi.stubEnv("SMS_PROVIDER", set);
  warn.mockReset();
  expect(kit.smsProvider()).toBe(said);
  expect(warn).not.toHaveBeenCalled();
});

test.each([
  [{ SMS_SECRET: "", SMS_FROM: "" }, { missing: ["SMS_SECRET", "SMS_FROM"] }],
  [{ SMS_PROVIDER: "acme-secret" }, undefined],
])("texts that are not set up name the settings in the log, never a value", async (set, values) => {
  for (const [name, value] of Object.entries({ SMS_KEY: "key-secret", ...set }))
    vi.stubEnv(name, value);
  warn.mockReset();
  queue(phone(0));
  await send();
  expect(provider).not.toHaveBeenCalled();
  expect(warn).toHaveBeenCalledTimes(1);
  expect(warn.mock.calls[0]?.[1]).toEqual(values);
  expect(JSON.stringify(warn.mock.calls)).not.toMatch(/-secret|test|\+467/);
});
