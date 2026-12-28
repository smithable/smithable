// biome-ignore lint/correctness/noNodejsModules: the test runs on Node and strips the types of generated code
import { stripTypeScriptTypes } from "node:module";
import { type AuthIR, type SpecIR, validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

const zonedPath: string = "../templates/src/kit/zoned.ts";
const { timerNoticeExpired } = (await import(zonedPath)) as {
  timerNoticeExpired(deadline: number | undefined, now: number): boolean;
};

// Timers (docs/design/timed-actions.md §5): the tick's module, its table, and the outgoing entry
// that listens to a timer, kept out of what writes fire.
test("a record timer, a clock timer and an outgoing entry on a timer", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Studio }
models:
  Session:
    fields:
      startsAt: datetime
  Booking:
    ownedBy: member
    fields:
      member: User
      session: Session
      status: confirmed | cancelled
  Invoice:
    fields:
      dueOn: date
      status: sent | overdue
actions:
  markOverdue:
    on: Invoice
    when: { status: sent }
    set: { status: overdue }
  digest:
    custom: true
timers:
  remind:
    on: Booking
    at: 1 day before session.startsAt
    where: { status: confirmed }
  markOverdue:
    on: Invoice
    at: 7 days after dueOn
    run: markOverdue
  weekly:
    every: monday
    at: "08:00"
    run: digest
  chase:
    on: Invoice
    every: monday
    at: "09:00"
    where: { status: sent }
outgoing:
  reminder:
    when: remind
    to: mail
    recipient: owner
`,
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\nroles: { admin: {} }\n",
    },
    ir,
  ).auth as AuthIR;
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth });
  const file = (path: string) => files.find((f) => f.path === path)?.content ?? "";
  const timers = file("src/generated/timers.server.ts");
  // A date one reference away, with its offset, among the records that fit.
  expect(timers).toContain(
    'q.select({ id: schema.bookings.id, at: schema.sessions.startsAt, createdAt: schema.bookings.createdAt, updatedAt: schema.bookings.updatedAt, relatedCreatedAt: schema.sessions.createdAt, relatedUpdatedAt: schema.sessions.updatedAt }).from(schema.bookings).innerJoin(schema.sessions, eq(schema.bookings.sessionId, schema.sessions.id)).where(and(only === undefined ? undefined : eq(schema.bookings.id, only), gt(schema.sessions.startsAt, new Date(from - (-86400000))), lte(schema.sessions.startsAt, new Date(now.getTime() - (-86400000))), eq(schema.bookings.status, "confirmed"))).all()',
  );
  expect(timers).toContain(
    'const dueOf = (at: NonNullable<ReturnType<typeof rows>[number]["at"]>) => {\n    const row = { at };\n    return row.at.getTime() - 86400000;\n  };',
  );
  // Of a kind that an action's write passes on, so the run is told apart from one that failed.
  expect(timers).toContain("export class NotOurs extends Conflict {}");
  // Read again at the claimed run, after earlier runs were awaited: moved or no longer fitting is skipped (T2187).
  expect(timers).toContain(
    "const again = rows(row.id, q)[0];\n        return again?.at != null && dueOf(again.at) === due;",
  );
  expect(timers).toContain('if (!still()) return Promise.resolve("skipped");');
  // And inside the action's own write: the claim still this attempt's, the record still due then (T2245).
  expect(timers).toContain(
    "return remindRecord(row.id, (tx) => {\n        owned(tx);\n        if (!still(tx)) throw new NotOurs();\n      }, owned, canTell);",
  );
  expect(timers).toContain("dueOf(again.at) === due && !arrivedAfter(again, due)");
  expect(timers).toContain('if (!canTell()) return "skipped";');
  expect(timers).toContain(
    'const owned: OwnRun = (tx) => {\n    if (tx.update(runs).set({ outcome: "acting" }).where(mine).run().changes === 0) throw new NotOurs();\n  };',
  );
  // The run is marked acting in its effect's own commit: a stale acting run is never taken again,
  // and a failure after acting is given up, not tried again (T2271).
  expect(timers).toContain(
    'const mine = and(at(run), inArray(runs.outcome, ["running", "acting"]), eq(runs.ranAt, claimed));',
  );
  expect(timers).toContain(
    'const given = tries >= TRIES || row?.outcome === "acting" || error instanceof TooLong;',
  );
  expect(timers).toMatch(
    /or\(eq\(runs\.outcome, "failed"\), and\(eq\(runs\.outcome, "running"\), lt\(runs\.ranAt, stale\)\)\)/,
  );
  expect(timers).toContain(
    "const outcome = await outsideTrace(() => within(limit, run, work(owned, once)));",
  );
  // The outgoing entry's transaction checks it first; a run no longer its own counts no failed try.
  expect(timers).toMatch(
    /db\.transaction\(\(tx\) => \{\n\s*owned\(tx\);\n\s*const now = tx\.select\(\)/,
  );
  expect(timers).toContain(
    'if (error instanceof NotOurs) {\n      // Its run taken over, or its record no longer due then: nothing was written, nothing to count.\n      if (db.update(runs).set({ outcome: "skipped", ranAt: new Date() }).where(mine).run().changes === 0)',
  );
  // A clock timer's condition, again on the record as it is at the claimed run (T2187).
  expect(timers).toContain(
    'const again = await invoiceData.get(as("chase"), row.id);\n        if (!again || !(again.status === "sent")) return "skipped";',
  );
  // A result is written only by the attempt whose claim the row still is (T2187).
  // And inside the write itself (T2271).
  expect(timers).toContain(
    'const now = tx.select().from(schema.invoices).where(eq(schema.invoices.id, row.id)).get();\n          if (!now || !(now.status === "sent")) throw new NotOurs();',
  );
  expect(timers).toContain(".where(mine).run().changes === 0)");
  expect(timers).not.toMatch(/\.where\(at\(run\)\)\.run\(\)/);
  // The event for outgoing, in the record's own transaction.
  expect(timers).toContain('outgoing(tx, as("remind"), "Booking", "timer:remind", now)');
  // A date is its day's start in the app's zone; the action where it fits, else a skip in Activity.
  // A week after a date is seven calendar days, then that day's midnight in the app's zone.
  expect(timers).toContain(
    "instantOf(`${new Date(Date.parse(`${row.at}T00:00:00Z`) + 604800000).toISOString().slice(0, 10)}T00:00`, app.timeZone).getTime()",
  );
  expect(timers).toContain('if (!markOverdue_fits(row, as("markOverdue"))) {');
  expect(timers).toContain('await markOverdue_run(as("markOverdue"), id, owned);');
  // A retry, or a run a stopped process left running, is taken by one tick only.
  expect(timers).toContain(
    'lt(runs.tries, TRIES), or(eq(runs.outcome, "failed"), and(eq(runs.outcome, "running"), lt(runs.ranAt, stale)))',
  );
  expect(timers).toContain(
    'const sighting = (timer: string) => ({ timer, record: 0, due: "seen" });',
  );
  expect(timers).toContain("const first = firstSeen(name, RULES.get(name)!, now);");
  expect(timers).toContain("const since = new Date(Math.max(first, last));");
  expect(file("src/generated/timers.test.ts")).toContain(
    "a timer has a new starting time when its rule changes",
  );
  // A failed clock run is tried again by its time; one left running on its last try is given up.
  expect(timers).toContain("if (run.due === due?.wall) continue;");
  expect(timers).toContain("addRecovery(summary, await timer.run(run.due, scheduled));");
  expect(timers).toContain("gte(runs.tries, TRIES - 1)");
  // A clock timer running a custom action, once.
  expect(timers).toContain('clock: {"every":"monday","at":"08:00"}');
  expect(timers).toContain('await once(() => digest_run(as("weekly"), {}));');
  // The table, the kit's clock, the data modules loading the tick.
  expect(file("src/db/schema.ts")).toContain('"timer_runs"');
  expect(file("src/db/schema.ts")).toContain('"_smithable_timer_steps"');
  expect(file("src/generated/timer-steps.server.ts")).toContain("export function timerWork");
  const stepTests = file("src/generated/timer-steps.test.ts");
  expect(stepTests).toContain("failed fourth message");
  expect(() => stripTypeScriptTypes(stepTests)).not.toThrow();
  expect(timers).toContain("withTimerWork(timerWork(current.id, owned), action)");
  expect(files.some((f) => f.path === "src/kit/clock.ts")).toBe(true);
  expect(file("src/generated/booking.server.ts")).toContain('import "./timers.server";');
  // The entry on a timer is in the outgoing table under a name no write says.
  expect(file("src/generated/outgoing.server.ts")).toContain('when: "timer:remind"');
});

test("an app without timers has no tick, no table and no clock", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Plain }\nmodels:\n  Note:\n    fields:\n      text: string\n",
  }).ir as SpecIR;
  const auth = validateAuth(
    { path: "smithable.auth.yml", text: "smithableAuth: 0.1\nsignIn: none\n" },
    ir,
  ).auth as AuthIR;
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth });
  expect(files.some((f) => f.path.includes("timers") || f.path === "src/kit/clock.ts")).toBe(false);
  expect(files.find((f) => f.path === "src/db/schema.ts")?.content).not.toContain("timer_runs");
});

test("a date on a parent record of the same model is read through another name for the table", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Tasks }
models:
  Task:
    fields:
      title: string
      dueAt: datetime
      parent: Task
timers:
  nudge:
    on: Task
    at: 1 hour before parent.dueAt
`,
  }).ir as SpecIR;
  const auth = validateAuth(
    { path: "smithable.auth.yml", text: "smithableAuth: 0.1\nsignIn: none\n" },
    ir,
  ).auth as AuthIR;
  const timers =
    generateApp(ir, { smithableVersion: "0.0.0", auth }).find(
      (f) => f.path === "src/generated/timers.server.ts",
    )?.content ?? "";
  expect(timers).toContain('import { alias } from "drizzle-orm/sqlite-core";');
  expect(timers).toContain('const referenced = alias(schema.tasks, "referenced");');
  expect(timers).toContain(".innerJoin(referenced, eq(schema.tasks.parentId, referenced.id))");
});

test("a clock timer with a list mail sends it, one with nothing to do takes its run (reports.md §2.2)", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Studio }
models:
  Booking:
    fields:
      title: string!
      startsAt: datetime
timers:
  morning: { every: day, at: "06:30" }
  quiet: { cron: "0 6 1 * *" }
outgoing:
  todaysBookings:
    when: morning
    to: mail
    recipient: admin
    list: { model: Booking, when: startsAt, within: today, columns: [title] }
`,
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\nroles: { admin: {} }\n",
    },
    ir,
  ).auth as AuthIR;
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth });
  const timers = files.find((f) => f.path === "src/generated/timers.server.ts")?.content ?? "";
  // The clock with a list mail reads its records as the app and queues the mail; one with nothing
  // to do still takes its run.
  expect(timers).toContain('listMail(tx, "todaysBookings"');
  expect(timers).toContain("withinRange(due.slice(0, 10)");
  expect(timers).toContain(
    'await attempt({ timer: "quiet", record: 0, due }, undefined, async () => {\n      return "done";',
  );
  expect(timers).toContain('clock: {"every":"day","at":"06:30"}');
});

test("a list mail may be called what the written code calls something else", () => {
  const names = ["listMail", "db", "as", "due", "tx", "bookingData"];
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Studio }
models:
  Booking: { fields: { title: string! } }
timers:
  morning: { every: day, at: "06:30" }
outgoing:
${names.map((n) => `  ${n}: { when: morning, to: mail, recipient: admin, list: { model: Booking, columns: [title] } }`).join("\n")}
`,
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\nroles: { admin: {} }\n",
    },
    ir,
  ).auth as AuthIR;
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth });
  const timers = files.find((f) => f.path === "src/generated/timers.server.ts")?.content ?? "";
  for (const name of names) {
    // Its records go by a name no entry can have, and nothing the code uses is declared again.
    expect(timers).toContain(`listMail(tx, "${name}", mail_${name}, due.slice(0, 10));`);
    expect(timers).not.toMatch(new RegExp(`const ${name} = await`));
  }
});

test("a list mail is queued, and a custom action called, only with their timer's claim (T5794, T5799)", async () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Studio }
models:
  Booking: { fields: { title: string! } }
actions:
  tidyUp: { custom: true }
timers:
  morning: { every: day, at: "06:30" }
  night: { every: day, at: "23:30", run: tidyUp }
outgoing:
  bookings: { when: morning, to: mail, recipient: admin, list: { model: Booking, columns: [title] } }
  tidied: { when: night, to: mail, recipient: admin, list: { model: Booking, columns: [title] } }
`,
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\nroles: { admin: {} }\n",
    },
    ir,
  ).auth as AuthIR;
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth });
  const timers = files.find((f) => f.path === "src/generated/timers.server.ts")?.content ?? "";
  for (const [timer, before] of [
    ["morning", []],
    ["night", ["claim", "action"]],
  ] as const) {
    // The written timer itself, run with stand-ins for the database, the action and the mail.
    const code = new RegExp(`const ${timer}Timer: ClockTimer = (\\{[\\s\\S]*?^\\});`, "m").exec(
      timers,
    )?.[1];
    const ran = async (ours: boolean) => {
      const steps: string[] = [];
      const work = new Function(
        "attempt",
        "db",
        "listMail",
        "as",
        "bookingData",
        "tidyUp_run",
        "singleRecovery",
        `return (${code});`,
      )(
        (
          _run: object,
          _model: undefined,
          act: (
            owned: () => void,
            once: (action: () => Promise<unknown>) => Promise<void>,
          ) => Promise<string>,
        ) => {
          const owned = () => {
            steps.push("claim");
            if (!ours) throw new Error("not ours");
          };
          return act(owned, async (action) => {
            owned();
            await action();
          });
        },
        { transaction: (write: (tx: object) => void) => write({}) },
        () => steps.push("mail"),
        () => ({}),
        { list: async () => [] },
        async () => steps.push("action"),
        () => ({ madeUp: 0, expired: 0, arrivedLate: 0, records: [] }),
      ) as { run(due: string): Promise<void> };
      await work.run("2026-12-26T06:30:00.000Z").catch((error: Error) => steps.push(error.message));
      return steps;
    };
    expect(await ran(true)).toEqual([...before, "claim", "mail"]);
    expect(await ran(false)).toEqual(["claim", "not ours"]);
  }
});

test("a timer whose time falls while its record waits for the payment runs once it is paid", async () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Fund, currency: EUR }
models:
  Gift:
    fields: { name: string!, amount: money!, thankAt: datetime, thanked: bool }
  Note:
    fields: { gift: Gift!, text: string! }
actions:
  thank: { on: Gift, set: { thanked: true } }
timers:
  thanks: { on: Gift, at: thankAt, run: thank }
  noted: { on: Note, at: gift.thankAt }
  morning: { every: day, at: "06:30" }
payments:
  gift: { on: Gift, amount: amount, when: created, description: "Gift" }
outgoing:
  note: { when: noted, to: mail, recipient: admin }
  today:
    when: morning
    to: mail
    recipient: admin
    list: { model: Note, when: gift.thankAt, within: today, columns: [text] }
`,
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\nroles: { admin: {} }\n",
    },
    ir,
  ).auth as AuthIR;
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth });
  const timers = files.find((f) => f.path === "src/generated/timers.server.ts")?.content ?? "";
  // The written timer itself, run on rows, with stand-ins for the claim and the action.
  const code = /^const thanksTimer: RecordTimer = ([\s\S]*?^\});/m.exec(timers)?.[1];
  type Row = Record<string, unknown>;
  type Test = (row: Row) => boolean;
  const due = new Date("2026-12-26T10:00:00Z").getTime();
  const gift: Row = {
    id: 1,
    thankAt: new Date(due),
    payHeldAt: new Date(due - 60_000),
    name: "Ann's gift",
  };
  const db = {
    select: (columns: Record<string, string>) => ({
      from: () => ({
        where: (test: Test) => ({
          all: () =>
            [gift]
              .filter(test)
              .map((row) =>
                Object.fromEntries(Object.entries(columns).map(([k, name]) => [k, row[name]])),
              ),
        }),
      }),
    }),
  };
  const compared =
    (fits: (a: number, b: number) => boolean) =>
    (name: string, value: number | Date): Test =>
    (row) =>
      fits(Number(row[name]), Number(value));
  const claims: string[] = [];
  const acted: number[] = [];
  const timer = new Function(
    "db",
    "schema",
    "and",
    "eq",
    "gt",
    "lte",
    "isNull",
    "attempt",
    "emptyRecovery",
    "giftData",
    "as",
    "thanksRecord",
    `return (${stripTypeScriptTypes(`const timer = ${code}`).replace("const timer = ", "")});`,
  )(
    db,
    { gifts: new Proxy({}, { get: (_, name) => name }) },
    (...all: (Test | undefined)[]): Test =>
      (row) =>
        all.every((test) => !test || test(row)),
    compared((a, b) => a === b),
    compared((a, b) => a > b),
    compared((a, b) => a <= b),
    (name: string): Test =>
      (row) =>
        row[name] == null,
    // A run is taken once, whatever came of it.
    async (run: { due: string }, _model: string, work: (owned: () => void) => Promise<string>) => {
      if (claims.includes(run.due)) return;
      claims.push(run.due);
      return work(() => {});
    },
    () => ({ madeUp: 0, expired: 0, arrivedLate: 0, records: [] }),
    { get: async () => gift },
    (name: string) => name,
    async (id: number) => {
      acted.push(id);
      return "done";
    },
  ) as (
    now: Date,
    from: number,
    ordinaryFrom: number,
    actualNow: () => number,
  ) => Promise<{ madeUp: number; expired: number; arrivedLate: number; records: string[] }>;
  const tick = (minutes: number) => {
    const now = due + minutes * 60_000;
    return timer(new Date(now), due - 60_000, now - 60_000, () => now);
  };
  await tick(1);
  expect([claims, acted]).toEqual([[], []]);
  gift.payHeldAt = null;
  const threeDays = 3 * 24 * 60;
  expect(await tick(threeDays)).toMatchObject({ madeUp: 1, records: ["Ann's gift"] });
  expect(await tick(threeDays + 1)).toMatchObject({ madeUp: 0, records: [] });
  expect([claims, acted]).toEqual([["2026-12-26T10:00:00.000Z"], [1]]);
  // What refers to one that waits, by its date, waits with it: a timer's record, and a list mail's.
  expect(timers).toMatch(/from\(schema\.notes\)\.innerJoin\(.*isNull\(schema\.gifts\.payHeldAt\)/);
  expect(timers).toMatch(/_at = new Map\(.*, isNull\(schema\.gifts\.payHeldAt\)\)\)\.all\(\)/);
});

test("recovery checks reminders against the time spent in earlier timers of the same tick", async () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Studio }
models:
  Booking: { fields: { title: string!, startsAt: datetime } }
timers:
  remind: { on: Booking, at: 1 day before startsAt }
outgoing:
  reminder: { when: remind, to: mail, recipient: admin }
`,
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\nroles: { admin: {} }\n",
    },
    ir,
  ).auth as AuthIR;
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth });
  const timers = files.find((f) => f.path === "src/generated/timers.server.ts")?.content ?? "";
  const code = /^const remindTimer: RecordTimer = ([\s\S]*?^\});/m.exec(timers)?.[1];
  const tickingTime = /^function tickingTime\([\s\S]*?^}/m.exec(timers)?.[0] ?? "";
  const tickCode = /^export async function tick\([\s\S]*?^}/m.exec(timers)?.[0] ?? "";
  const day = 86_400_000;
  const now = Date.parse("2026-12-27T18:00:00Z");
  const rows = [
    { id: 1, title: "Past class", startsAt: new Date(now - 1), createdAt: new Date(now - day * 2) },
    {
      id: 2,
      title: "Upcoming class",
      startsAt: new Date(now + day / 2),
      createdAt: new Date(now - day),
    },
    {
      id: 3,
      title: "Moved class",
      startsAt: new Date(now + day / 2),
      createdAt: new Date(now - day),
      updatedAt: new Date(now - day / 4),
    },
    {
      id: 4,
      title: "New class",
      startsAt: new Date(now + day / 2),
      createdAt: new Date(now - day / 4),
    },
    {
      id: 5,
      title: "Class starting in one minute",
      startsAt: new Date(now + 60_000),
      createdAt: new Date(now - day * 2),
    },
  ];
  type Row = (typeof rows)[number];
  type Filter = (row: Row) => boolean;
  const claims = new Set<number>();
  const sent: number[] = [];
  const run = new Function(
    "db",
    "schema",
    "and",
    "eq",
    "gt",
    "lte",
    "attempt",
    "emptyRecovery",
    "timerNoticeExpired",
    "bookingData",
    "as",
    "remindRecord",
    `return (${stripTypeScriptTypes(`const timer = ${code}`).replace("const timer = ", "")});`,
  )(
    {
      select: () => ({
        from: () => ({
          where: (filter: Filter) => ({
            all: () => rows.filter(filter).map((row) => ({ ...row, at: row.startsAt })),
          }),
        }),
      }),
    },
    { bookings: { id: "id" } },
    (...filters: (Filter | undefined)[]): Filter =>
      (row) =>
        filters.every((filter) => !filter || filter(row)),
    (_field: string, id: number): Filter =>
      (row) =>
        row.id === id,
    () => undefined,
    () => undefined,
    async (
      { record }: { record: number },
      _model: string,
      work: (owned: () => void) => Promise<string>,
    ) => {
      if (claims.has(record)) return;
      claims.add(record);
      return work(() => {});
    },
    () => ({ madeUp: 0, expired: 0, arrivedLate: 0, records: [] }),
    timerNoticeExpired,
    { get: (_actor: unknown, id: number) => rows.find((row) => row.id === id) },
    (timer: string) => timer,
    async (id: number, owned: () => void, _claim: () => void, canTell: () => boolean) => {
      owned();
      if (canTell()) sent.push(id);
      return "done";
    },
  ) as (now: Date, from: number, ordinaryFrom: number, actualNow: () => number) => Promise<unknown>;
  let elapsed = 0;
  const reported: unknown[] = [];
  const tick = new Function(
    "performance",
    "clockNow",
    "db",
    "runs",
    "at",
    "LAST",
    "RECORD_TIMERS",
    "CLOCK_TIMERS",
    "leftActing",
    "MODELS",
    "firstSeen",
    "RULES",
    "reportRecovery",
    "log",
    `${stripTypeScriptTypes(`${tickingTime}\n${tickCode.replace(/^export /, "")}`)}\nreturn tick;`,
  )(
    { now: () => elapsed },
    () => new Date(now),
    {
      select: () => ({
        from: () => ({ where: () => ({ get: () => ({ ranAt: new Date(now - day) }) }) }),
      }),
      insert: () => ({ values: () => ({ onConflictDoUpdate: () => ({ run: () => {} }) }) }),
    },
    {},
    () => ({}),
    {},
    {
      earlier: async () => {
        elapsed += 90_000;
      },
      remind: run,
    },
    {},
    () => {},
    {},
    () => now - 7 * day,
    new Map(),
    (timer: string, summary: unknown) => {
      if (timer === "remind") reported.push(summary);
    },
    {
      error: (_message: string, { error }: { error: unknown }) => {
        throw error;
      },
    },
  ) as (now: Date) => Promise<void>;
  await tick(new Date(now));
  expect(reported[0]).toEqual({
    madeUp: 1,
    expired: 2,
    arrivedLate: 2,
    records: [
      "Past class",
      "Upcoming class",
      "Moved class",
      "New class",
      "Class starting in one minute",
    ],
  });
  await tick(new Date(now + 120_000));
  expect(reported[1]).toEqual({
    madeUp: 0,
    expired: 0,
    arrivedLate: 0,
    records: [],
  });
  expect(sent).toEqual([2]);
});

// A timer has nobody to ask, so its action is told so instead of being given the timer's claim as the values.
test("a timer runs actions that ask for something", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Billing }
models:
  Client:
    fields: { name: string! }
  Note:
    fields: { text: text, invoice: Invoice! }
  Invoice:
    fields:
      name: string!
      dueOn: date
      status: sent | overdue
      client: { type: Client, required: { status: overdue } }
actions:
  markOverdue:
    on: Invoice
    when: { status: sent }
    set: { status: overdue }
    add: { Note: { text: } }
  again:
    on: Invoice
    copy: { dueOn: }
  remindLater:
    on: Invoice
    set: { dueOn: }
  review:
    on: Invoice
    set: { dueOn: }
timers:
  overdue: { on: Invoice, at: 7 days after dueOn, run: markOverdue }
  monthly: { on: Invoice, cron: "0 8 1 * *", run: again }
  yearly: { on: Invoice, cron: "0 8 1 1 *", run: review }
`,
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\n",
    },
    ir,
  ).auth as AuthIR;
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth });
  const file = (path: string) => files.find((f) => f.path === path)?.content ?? "";
  const timers = file("src/generated/timers.server.ts");
  expect(timers).toMatch(/await markOverdue_run\(as\("overdue"\), id, null, owned\);/);
  expect(timers).toMatch(/await again_run\(as\("monthly"\), id, null, owned\);/);
  const overdue = file("src/generated/actions/mark-overdue.server.ts");
  expect(overdue).toContain("asked: z.output<typeof markOverdue_asks> | null");
  expect(overdue).toContain('...(asked && { clientId: asked["clientId"] }),');
  expect(overdue).toContain('...(asked && { text: asked["Note.text"] }),');
  expect(file("src/generated/actions/again.server.ts")).toContain(
    'dueOn: asked ? asked["dueOn"] : row.dueOn,',
  );
  // One that only asks gives nothing: only the time of change moves.
  expect(file("src/generated/actions/review.server.ts")).toContain(
    '...(asked && { dueOn: asked["dueOn"] }),',
  );
  // The timers load the dialog before the models' own modules are ready.
  const fields = (name: string) =>
    /_ask_ui: ModelUi = \{[\s\S]*?columns: \[\],\n {2}(.*)/.exec(
      file(`src/generated/actions/${name}.ts`),
    )?.[1];
  expect(fields("mark-overdue")).toBe("get fields() { return [");
  expect(fields("remind-later")).toBe("fields: [");
  // An action no timer runs is always given what was asked.
  const later = file("src/generated/actions/remind-later.server.ts");
  expect(later).toContain('dueOn: asked["dueOn"],');
  expect(later).not.toContain("remindLater_asks> | null");
});

test("every clock starts with the server: one module loads them, and it asks for its own health (T5591)", () => {
  const clocks = (more: string, sections = "") => {
    const ir = validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1\napp: { name: Clocks }\nmodels:\n  Bill:\n    fields: { title: string!${more} }\n${sections}`,
    }).ir as SpecIR;
    const auth = validateAuth(
      {
        path: "smithable.auth.yml",
        text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\n",
      },
      ir,
    ).auth as AuthIR;
    const files = generateApp(ir, { smithableVersion: "0.0.0", auth });
    const at = (path: string) => files.find((f) => f.path === path)?.content ?? "";
    expect(at("src/routes/health.ts")).toContain('import("#/generated/clocks.server")');
    expect(at("server.mjs")).toContain('app.fetch(new Request("http://localhost/health"))');
    // What a file of the app starts by itself is among them, whichever file it is in.
    const starts = files
      .filter((f) => /^if \(import\.meta\.env\.SSR\b/m.test(f.content))
      .map((f) => `#/${f.path.slice("src/".length).replace(/\.ts$/, "")}`);
    const loaded = [...at("src/generated/clocks.server.ts").matchAll(/^import "(.*)";$/gm)].map(
      ([, module]) => module,
    );
    expect(loaded.toSorted()).toEqual(starts.toSorted());
    return loaded;
  };
  expect(clocks("")).not.toContain("#/generated/timers.server");
  const all = clocks(
    ", dueOn: date",
    "timers:\n  due: { on: Bill, at: dueOn }\noutgoing:\n  told: { when: due, to: feed }\n",
  );
  expect(all).toContain("#/generated/timers.server");
  expect(all).toContain("#/kit/outgoing.server");
});
