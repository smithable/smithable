// T5589: whom `tellMail` mails and what Activity says of it, with the kit's own tell, caller,
// trace and outbox modules; the database is a stand-in that keeps what is written.
import { beforeEach, expect, test, vi } from "vitest";

type Row = Record<string, unknown>;
type Who = { id: string; name: string; email: string; role: string; system?: true };
const m = vi.hoisted(() => {
  // The outbox is not drained here: what waits in it is what is looked at.
  Object.assign(globalThis, { appOutbox: { sending: true, soon: 1, timers: [] } });
  return {
    mails: [] as Record<string, unknown>[],
    lines: [] as [string | undefined, unknown, unknown][],
    users: [] as { id: string; email: string }[],
    /** The session the request has; undefined where there is no request to read one from. */
    session: undefined as object | null | undefined,
  };
});
// The conditions only: which rows a read finds is said by the test.
vi.mock("drizzle-orm", () => {
  const none = () => undefined;
  return { and: none, count: none, eq: none, gt: none, isNotNull: none, isNull: none, lte: none };
});
vi.mock("../templates/src/kit/mail", () => ({ mailAddress: () => "app@acme.example" }));
vi.mock("#/db/schema", () => ({
  auditLog: {},
  outgoingCall: {},
  outgoingMail: {},
  user: { role: "role" },
}));
vi.mock("#/db", () => {
  const db = {
    transaction: (run: (tx: unknown) => unknown) => run(db),
    insert: () => ({
      values: (row: Row) => ({ run: () => ({ lastInsertRowid: m.mails.push(row) }) }),
    }),
    select: () => ({ from: () => ({ where: () => ({ all: () => m.users }) }) }),
  };
  return { db };
});
vi.mock("#/generated/outgoing.server", () => ({ TARGETS: ["crm"] }));
vi.mock("#/lib/viewer.server", () => ({
  async currentViewer() {
    if (m.session === undefined) throw new Error("No request to read headers from.");
    return m.session;
  },
}));
vi.mock("../templates/src/kit/audit.server", () => ({
  audit: (_tx: unknown, viewer: Who | null, line: { action: string; details: unknown }) =>
    m.lines.push([viewer?.id, line.action, line.details]),
}));

const at = (file: string): string => `../templates/src/kit/${file}.server.ts`;
const { tellMail, tell } = (await import(at("tell"))) as {
  tellMail(to: string, subject: string, body: string): Promise<void>;
  tell(target: string, body: unknown): Promise<void>;
};
const { asApp, asCaller } = (await import(at("caller"))) as {
  asApp<T>(job: string, run: () => T): T;
  asCaller<T>(viewer: Who | null, run: () => T): T;
};
const { traced } = (await import(at("trace"))) as {
  traced(request: Request, address: undefined, run: () => Promise<Response>): Promise<Response>;
};

const request = (run: () => Promise<unknown>) =>
  traced(new Request("http://app.test/"), undefined, async () => {
    await run();
    return new Response();
  });
const member: Who = { id: "u1", name: "Maja", email: "maja@example.com", role: "member" };
const timer: Who = { id: "timer:morning", name: "", email: "", role: "", system: true };
const reminder = (to = "customer@example.com") => tellMail(to, "Your invoice", "It is due.");
const NOT_A_VISITOR = "A visitor's request mails a role, not an address";

beforeEach(() => {
  m.mails.length = m.lines.length = 0;
  m.users = [];
  m.session = undefined;
});

test("a daily job and a timer mail an address, and Activity names them", async () => {
  await asApp("daily", () => reminder());
  await asCaller(timer, () => reminder());
  expect(m.mails.map((mail) => mail.to)).toEqual(["customer@example.com", "customer@example.com"]);
  expect(m.lines).toEqual([
    ["timer:daily", "mailed", { to: "an address" }],
    ["timer:morning", "mailed", { to: "an address" }],
  ]);
});

test("a daily job's mail goes out also when a request started its clock", async () => {
  // A session that is no part of the job: a visitor's, then a person's.
  for (const session of [null, member]) {
    m.session = session;
    await request(() => asApp("daily", () => reminder()));
  }
  expect(m.mails).toHaveLength(2);
  expect(m.lines.map(([who]) => who)).toEqual(["timer:daily", "timer:daily"]);
});

test("the app's other work outside a request mails an address", async () => {
  await reminder();
  // An app without sign-in: nobody is signed in, wherever it is asked.
  m.session = null;
  await reminder();
  expect(m.mails).toHaveLength(2);
  expect(m.lines).toEqual([
    [undefined, "mailed", { to: "an address" }],
    [undefined, "mailed", { to: "an address" }],
  ]);
});

test("a visitor's request mails a role and never an address, also in the app's name", async () => {
  m.users = [{ id: "a", email: "admin@example.com" }];
  // No session, and one that could not be read.
  for (const session of [null, undefined]) {
    m.session = session;
    await expect(request(() => reminder())).rejects.toThrow(NOT_A_VISITOR);
    await expect(request(() => asCaller(timer, () => reminder()))).rejects.toThrow(NOT_A_VISITOR);
    await request(() => reminder("admin"));
  }
  expect(m.mails.map((mail) => mail.to)).toEqual(["admin@example.com", "admin@example.com"]);
});

test("a signed-in person's request mails an address, and is named", async () => {
  m.session = member;
  await request(() => reminder());
  expect(m.mails).toHaveLength(1);
  expect(m.lines).toEqual([["u1", "mailed", { to: "an address" }]]);
});

test("a role nobody has is not said to be mailed", async () => {
  await asApp("daily", () => reminder("accountant"));
  expect(m.mails).toEqual([]);
  expect(m.lines).toEqual([
    ["timer:daily", "mail to nobody", { outgoing: "tellMail", role: "accountant" }],
  ]);
});

test("a daily job's call to a target is told as the job's", async () => {
  await asApp("daily", () => tell("crm", { planned: 2 }));
  expect(m.lines).toEqual([["timer:daily", "told", { target: "crm" }]]);
});
