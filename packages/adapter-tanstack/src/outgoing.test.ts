import {
  type AuthIR,
  emptyContent,
  fillText,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";
import { entryMark, marksExplained } from "./outgoing.js";

// The kit's outgoing.ts, as the generated apps get it (a path the build does not follow).
const path: string = "../templates/src/kit/outgoing.ts";
const kit = (await import(path)) as {
  counts(
    when: string,
    what: string,
    fits: ((r: Record<string, unknown>) => boolean) | undefined,
    record: Record<string, unknown>,
    before?: Record<string, unknown>,
    fields?: string[],
  ): boolean;
  pauseAfter(tries: number): number;
  withoutTokens(text: string): string;
  fillText(
    text: string,
    values: Record<string, string | undefined> | ((path: string) => string | undefined),
    oneLine?: boolean,
  ): string;
  picked(row: Record<string, unknown>, show?: string[] | "none"): Record<string, unknown>;
  changedBefore(
    before: Record<string, unknown>,
    after: Record<string, unknown>,
    show?: string[] | "none",
  ): Record<string, unknown>;
};

test("the kit fills placeholders as Smithable does, and picks what a call carries", () => {
  const { fillText: kitFill, picked, changedBefore } = kit;
  const cases: [string, Record<string, string | undefined>][] = [
    ["Your booking #{number} on {date}", { number: "12", date: "Mon" }],
    ["{missing} stays {  spaced }", { spaced: "x" }],
    ["no braces", {}],
    ["{a}", { a: "two\nlines" }],
  ];
  for (const [text, values] of cases) {
    expect(kitFill(text, values)).toBe(fillText(text, values));
    expect(kitFill(text, values, true)).toBe(fillText(text, values, true));
  }
  expect(kitFill("{a}", { a: "two\nlines" }, true)).toBe("two lines");
  expect(picked({ id: 1, status: "x", note: "n" }, ["status"])).toEqual({ id: 1, status: "x" });
  expect(picked({ id: 1, status: "x" }, "none")).toEqual({ id: 1 });
  expect(picked({ id: 1, status: "x" })).toEqual({ id: 1, status: "x" });
  // What the listed fields were: those that changed, never the stamps.
  expect(
    changedBefore(
      { id: 1, status: "a", note: "n", updatedAt: "t1" },
      { id: 1, status: "b", note: "n", updatedAt: "t2" },
    ),
  ).toEqual({ status: "a" });
  expect(changedBefore({ status: "a", note: "m" }, { status: "b", note: "n" }, ["note"])).toEqual({
    note: "m",
  });
  expect(changedBefore({ status: "a" }, { status: "b" }, "none")).toEqual({});
});

test("a sent mail's view and pay tokens are cut from the stored text, other links kept (T1323)", () => {
  const token = "A".repeat(42) + "_";
  const text = `See it: https://shop.test/d/${token}\nPay: /p/${token}\nHome: /d/short /docs/x`;
  expect(kit.withoutTokens(text)).toBe(
    "See it: https://shop.test/d/…\nPay: /p/…\nHome: /d/short /docs/x",
  );
  // A token followed by a word character ("_See /d/<token>_") is cut all the same.
  expect(kit.withoutTokens(`_See /d/${token}_`)).toBe("_See /d/…_");
});

test("an entry counts when the record comes to fit, not on every edit of one that fits", () => {
  const { counts, pauseAfter } = kit;
  const shipped = (r: Record<string, unknown>) => r.status === "shipped";
  expect(counts("changed", "changed", shipped, { status: "shipped" }, { status: "placed" })).toBe(
    true,
  );
  expect(counts("changed", "changed", shipped, { status: "shipped" }, { status: "shipped" })).toBe(
    false,
  );
  expect(counts("changed", "changed", shipped, { status: "placed" }, { status: "shipped" })).toBe(
    false,
  );
  // An action's change is a change; a creation is not.
  expect(
    counts("changed", "markShipped", shipped, { status: "shipped" }, { status: "placed" }),
  ).toBe(true);
  expect(counts("changed", "created", undefined, {})).toBe(false);
  // Without a condition, every change counts.
  expect(counts("changed", "changed", undefined, { a: 1 }, { a: 1 })).toBe(true);
  // With fields, only a change of one of them; a date by its instant; with a condition too.
  const t = new Date("2026-11-01T10:00:00Z");
  const moved = { startsAt: new Date("2026-11-01T11:00:00Z"), title: "Yoga" };
  expect(
    counts("changed", "changed", undefined, moved, { startsAt: t, title: "Yoga" }, ["startsAt"]),
  ).toBe(true);
  expect(
    counts(
      "changed",
      "changed",
      undefined,
      { startsAt: new Date(t), title: "Pilates" },
      { startsAt: t, title: "Yoga" },
      ["startsAt"],
    ),
  ).toBe(false);
  expect(
    counts(
      "changed",
      "changed",
      undefined,
      { startsAt: t, title: "Pilates" },
      { startsAt: t, title: "Yoga" },
      ["startsAt", "title"],
    ),
  ).toBe(true);
  expect(
    counts("changed", "changed", shipped, { status: "shipped", n: 2 }, { status: "placed", n: 2 }, [
      "n",
    ]),
  ).toBe(false);
  expect(
    counts("changed", "changed", shipped, { status: "shipped", n: 2 }, { status: "placed", n: 1 }, [
      "n",
    ]),
  ).toBe(true);
  // A creation, deletion or action counts when the record fits.
  expect(counts("created", "created", shipped, { status: "placed" })).toBe(false);
  expect(counts("deleted", "deleted", shipped, { status: "shipped" })).toBe(true);
  expect(counts("markShipped", "markShipped", undefined, {})).toBe(true);
  expect(counts("markShipped", "changed", undefined, {})).toBe(false);
  expect([1, 2, 3, 9, 20].map(pauseAfter)).toEqual([
    60_000, 120_000, 240_000, 10_800_000, 10_800_000,
  ]);
});

const ir = validateSpec({
  path: "smithable.yml",
  text: `smithable: 0.1
app: { name: Shop }
models:
  Customer:
    fields:
      name: string!
      email: email!
      orders: Order[]
  Order:
    fields:
      customer: Customer!
      status: placed | shipped
      note: text
      receipt: file
    trash: true
  Session:
    fields:
      title: string!
      startsAt: datetime!
      bookings: Booking[]
  Booking:
    fields:
      session: Session!
      contact: email
outgoing:
  sessionMoved:
    when: Session changed
    fields: [startsAt]
    to: mail
    recipient: bookings.owner
  sessionNamed:
    when: Session changed
    fields: [title]
    to: mail
    recipient: bookings.contact
  customerMoved:
    when: Customer changed
    to: mail
    recipient: orders.owner

  orderShipped:
    when: Order changed
    where: { status: shipped }
    to: mail
    recipient: customer.email
  orderPlaced:
    when: Order created
    to: mail
    recipient: owner
  orderMoved:
    when: Order changed
    fields: [customer, note]
    to: mail
    recipient: owner
pages:
  orders: { crud: Order }
  customers: { crud: Customer }
`,
}).ir as SpecIR;
const auth = validateAuth(
  {
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\n",
  },
  ir,
).auth as AuthIR;

test("the generated app queues outgoing mail in the change's transaction", () => {
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  const file = (p: string) => files.find((f) => f.path === p)?.content ?? "";
  const module = file("src/generated/outgoing.server.ts");
  expect(module).toContain('when: "changed",\n    fits: (r) => r.status === "shipped",');
  // A list's records, each told: the bookings' owners as people, the contacts as addresses; the
  // orders of a customer without the trashed ones; only a change of the fields named counts.
  expect(module).toContain('fields: ["startsAt"],');
  // A reference is watched by its column.
  expect(module).toContain('fields: ["customerId","note"],');
  expect(module).toContain(
    "((ids) => (ids.length ? people(tx, inArray(schema.user.id, ids)) : []))(tx.select({ v: schema.bookings.ownerId }).from(schema.bookings).where(eq(schema.bookings.sessionId, r.id as number)).all().map((x) => x.v).filter((v) => v != null).map(String))",
  );
  expect(module).toContain(
    "tx.select({ v: schema.bookings.contact }).from(schema.bookings).where(eq(schema.bookings.sessionId, r.id as number)).all().map((x) => ({ email: x.v as string | null }))",
  );
  expect(module).toContain(
    "and(eq(schema.orders.customerId, r.id as number), isNull(schema.orders.deletedAt))",
  );
  expect(module).toContain("counts(entry.when, what, entry.fits, record, before, entry.fields)");
  expect(module).toMatch(/import \{ and, eq, inArray, isNull(, type SQL)? \} from "drizzle-orm";/);
  // The customer's address, one reference away; the owner's from the users.
  expect(module).toContain(
    "one(tx, schema.customers, schema.customers.id, schema.customers.email, r.customerId)",
  );
  expect(module).toContain("people(tx, eq(schema.user.id, String(r.ownerId)))");
  // The record as its page shows it, without the document, and a link to it.
  expect(module).toContain('"customer": String(one(tx, schema.customers');
  expect(module).not.toContain('"receipt"');
  expect(module).toContain("link: `/orders/${r.id}`");
  const data = file("src/generated/order.server.ts");
  expect(data).toContain('outgoing(tx, viewer, "Order", "created", made);');
  expect(data).toContain('outgoing(tx, viewer, "Order", what, after, before);');
  expect(data).toContain('outgoing(tx, viewer, "Order", "deleted", gone);');
  // A model nobody is told about has no calls.
  expect(files.some((f) => f.path === "src/generated/booking.server.ts")).toBe(true);
  expect(file("src/generated/booking.server.ts")).not.toContain("outgoing");
  expect(file("src/db/schema.ts")).toContain(
    'export const outgoingMail = sqliteTable(\n  "outgoing_mail"',
  );
  expect(files.some((f) => f.path === "src/kit/outgoing.server.ts")).toBe(true);
});

test("an entry's show, previous and placeholders reach the generated module", () => {
  const spec = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Shop }
models:
  Customer:
    fields:
      name: string!
      email: email
      orders: Order[]
  Order:
    fields:
      customer: Customer!
      status: placed | shipped
      note: text
outgoing:
  orderShipped:
    when: Order changed
    where: { status: shipped }
    show: [status, note]
    previous: true
    to: mail
    recipient: customer.email
  orderFeed:
    when: Order changed
    show: [status]
    previous: true
    to: feed
pages:
  orders: { crud: Order }
  customers: { crud: Customer }
`,
  }).ir as SpecIR;
  const content = emptyContent();
  content.outgoing = {
    orderShipped: {
      subject: "Order {title} shipped to {customer.name}",
      text: "Status {status}, was {before.status}. {customer.email} {link} {by}",
    },
  };
  const files = generateApp(spec, { smithableVersion: "0.0.0", auth, content });
  const module = files.find((f) => f.path === "src/generated/outgoing.server.ts")?.content ?? "";
  // The record's values by name, with the labels beside, so an entry can list some of them.
  expect(module).toContain(
    'labels: [["customer", "Customer"], ["status", "Status"], ["note", "Note"]],',
  );
  expect(module).toContain('show: ["status","note"],\n    previous: true,\n    before: true,');
  // A placeholder one reference away is read with the record, formatted as its page shows it.
  expect(module).toContain(
    'more: (tx, r) => ({ "customer.name": formatValue({ name: "name", label: "Name", kind: "string", required: false }, one(tx, schema.customers, schema.customers.id, schema.customers.name, r.customerId), app), "customer.email": formatValue(',
  );
  expect(module).toContain(
    "fields: shownFields(labels, values, prior?.values, entry.show, entry.previous)",
  );
  expect(module).toContain("subject: entry.subject ? fill(entry.subject, true) : rest.subject");
  // A call carries the listed fields and what they were.
  expect(module).toContain("record: picked(sent, entry.show)");
  expect(module).toContain("before: changedBefore(SENT[model]?.(before) ?? {}, sent, entry.show)");
});

test("a worked-out field a mail names is worked out in the change's transaction, with the lines it sums (record-documents.md §3)", () => {
  const spec = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Bills }
models:
  Invoice:
    trash: true
    fields:
      number: string!
      email: email
      status: draft | sent
      lines: Line[]
      total: { type: money, formula: SUM(lines.amount) }
  Line:
    trash: true
    fields:
      invoice: Invoice!
      amount: money!
actions:
  send:
    on: Invoice
    when: { status: draft }
    set: { status: sent }
outgoing:
  invoiceSent:
    when: send
    show: [number, total]
    to: mail
    recipient: email
  plain:
    when: Invoice created
    to: mail
    recipient: email
pages:
  invoices: { crud: Invoice }
`,
  }).ir as SpecIR;
  const content = emptyContent();
  content.outgoing = { invoiceSent: { subject: "Invoice {number}", text: "You owe {total}." } };
  const files = generateApp(spec, { smithableVersion: "0.0.0", auth, content });
  const module = files.find((f) => f.path === "src/generated/outgoing.server.ts")?.content ?? "";
  // Read again in the transaction, after the action's writes, with its live lines only.
  expect(module).toContain(
    "const row = tx.query.invoices.findFirst({ where: (t, { eq }) => eq(t.id, id), with: { lines: { where: (t, { isNull }) => isNull(t.deletedAt) } } }).sync();",
  );
  // Written as the record page writes it, by the kit's one formatter.
  expect(module).toContain(
    '"total": ["total", "Total", () => row && invoiceFormulas.total(row), (v) => formatValue({ name: "total", label: "Total", kind: "money", required: false }, v, app)],',
  );
  expect(module).toContain(
    "return workedOut(named.flatMap((name) => (all[name] ? [all[name]] : [])), said);",
  );
  expect(module).toContain('import { invoiceFormulas } from "./invoice.formulas";');
  // Listed under the text only where show names it.
  expect(module).toContain(
    "const labels = worked && Array.isArray(entry.show) ? [...pageLabels, ...worked.labels] : pageLabels;",
  );
  expect(module).toContain('type Tx = Pick<typeof db, "select" | "insert" | "query">;');
  // Named once though show and the text both name it; an entry naming none has no list.
  expect(module).toContain(
    'show: ["number","total"],\n    worked: ["total"],\n    said: ["total"],',
  );
  expect(module.match(/worked: \[/g)).toHaveLength(1);
  expect(module).toContain(
    "const worked = entry.worked ? WORKED[model]?.(tx, record.id as number, entry.worked, entry.said) : undefined;",
  );
  // Recipients first: an entry with nobody to send to never refuses for a value it cannot work out.
  const nobody = module.indexOf("if (!to.length) continue;");
  expect(nobody).toBeGreaterThan(0);
  expect(nobody).toBeLessThan(module.indexOf("const worked = entry.worked"));
});

test("an app whose only mail goes to a list's addresses still imports what the query needs", () => {
  const only = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Studio }
models:
  Session:
    fields:
      title: string!
      bookings: Booking[]
  Booking:
    fields:
      session: Session!
      contact: email
outgoing:
  named:
    when: Session changed
    to: mail
    recipient: bookings.contact
pages:
  sessions: { crud: Session }
`,
  }).ir as SpecIR;
  const files = generateApp(only, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  const module = files.find((f) => f.path === "src/generated/outgoing.server.ts")?.content ?? "";
  expect(module).toContain('import { eq } from "drizzle-orm";');
  expect(module).toContain("where(eq(schema.bookings.sessionId, r.id as number))");
  // A mail on any change of a session: saving any changed field asks first (A 134).
  expect(files.find((f) => f.path === "src/routes/sessions/$id.tsx")?.content).toContain(
    'tells={[{"fields":[],"list":"bookings","label":"Bookings"}]}',
  );
});

test("a message that asks who made its record may read the history, whatever else the app has (T6906)", () => {
  const { ir } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Trips }
models:
  Trip:
    fields:
      name: string!
      days: decimal
      long: bool
incoming:
  tripReceived:
    create: Trip
    as: admin
    set: { name: "{name}", long: (10 / days > 5) }
outgoing:
  tripShort: { when: Trip created, where: { long: false }, to: mail, recipient: admin }
pages:
  trips: { crud: Trip }
`,
  });
  const files = generateApp(ir as SpecIR, {
    smithableVersion: "0.0.0",
    auth,
    content: emptyContent(),
  });
  const module = files.find((f) => f.path === "src/generated/outgoing.server.ts")?.content ?? "";
  expect(module).toContain('madeBy(tx, "Trip", r.id as number, ["key:incoming-tripReceived"])');
  expect(module).toContain('type Tx = Pick<typeof db, "select" | "insert" | "query">;');
});

test.each(["", "    trash: true\n"])("a list's mail goes to those who paid (%j)", (trash) => {
  const paid = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Fund, currency: EUR }
models:
  Campaign:
    fields:
      name: string!
      gifts: Gift[]
  Gift:
${trash}    fields: { campaign: Campaign!, contact: email!, amount: money! }
payments:
  gift: { on: Gift, amount: amount, when: created, description: "Gift" }
outgoing:
  told: { when: Campaign changed, to: mail, recipient: gifts.contact }
pages:
  campaigns: { crud: Campaign }
  gifts: { crud: Gift }
`,
  }).ir as SpecIR;
  const files = generateApp(paid, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  const module = files.find((f) => f.path === "src/generated/outgoing.server.ts")?.content ?? "";
  expect(module).toContain('import { and, eq, isNull } from "drizzle-orm";');
  // The receivers' own code, run on rows.
  const code = module.match(/^ {4}to: (\(tx, r\) => .*),$/m)?.[1]?.replace(/ as [a-z| ]+/g, "");
  type Row = Record<string, unknown>;
  type Test = (row: Row) => boolean;
  const at = new Date();
  const rows: Row[] = [
    { campaignId: 1, contact: "paid@example.com", payHeldAt: null, deletedAt: null },
    { campaignId: 1, contact: "waits@example.com", payHeldAt: at, deletedAt: null },
    { campaignId: 2, contact: "other@example.com", payHeldAt: null, deletedAt: null },
    ...(trash
      ? [{ campaignId: 1, contact: "gone@example.com", payHeldAt: null, deletedAt: at }]
      : []),
  ];
  const tx = {
    select: ({ v }: { v: string }) => ({
      from: () => ({
        where: (test: Test) => ({ all: () => rows.filter(test).map((row) => ({ v: row[v] })) }),
      }),
    }),
  };
  const to = new Function("schema", "and", "eq", "isNull", `return ${code};`)(
    { gifts: new Proxy({}, { get: (_, name) => name }) },
    (...all: Test[]): Test =>
      (row) =>
        all.every((test) => test(row)),
    (name: string, value: unknown): Test =>
      (row) =>
        row[name] === value,
    (name: string): Test =>
      (row) =>
        row[name] == null,
  ) as (tx_: typeof tx, r: Row) => unknown;
  expect(to(tx, { id: 1 })).toEqual([{ email: "paid@example.com" }]);
});

test("a customer in the trash is neither mailed nor named, and its orders show a dash", () => {
  const customer = ir.models.find((m) => m.name === "Customer");
  const order = ir.models.find((m) => m.name === "Order");
  const trashed = {
    ...ir,
    models: ir.models.map((m) =>
      m === customer
        ? { ...m, trash: true }
        : m === order
          ? {
              ...m,
              fields: m.fields.map((f) => (f.name === "customer" ? { ...f, required: false } : f)),
            }
          : m,
    ),
  } as SpecIR;
  const files = generateApp(trashed, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  const file = (p: string) => files.find((f) => f.path === p)?.content ?? "";
  const module = file("src/generated/outgoing.server.ts");
  expect(module).toContain(
    "one(tx, schema.customers, schema.customers.id, schema.customers.email, r.customerId, schema.customers.deletedAt)",
  );
  expect(module).toContain("trashed ? and(eq(id, value), isNull(trashed)) : eq(id, value)");
  const data = file("src/generated/order.server.ts");
  expect(data).toContain("customer: { columns: { id: true, name: true, deletedAt: true } }");
  expect(file("src/generated/order.ts")).toContain(
    "(row) => (row.customer && !row.customer.deletedAt ? row.customer.name : null)",
  );
});

test("an entry to a target queues a call with the record as the API gives it", () => {
  const withTarget = {
    ...ir,
    outgoing: [
      ...ir.outgoing,
      { name: "orderFeed", when: { model: "Order", event: "created" as const }, to: "orderFeed" },
    ],
  };
  const files = generateApp(withTarget, {
    smithableVersion: "0.0.0",
    auth,
    content: emptyContent(),
  });
  const module = files.find((f) => f.path === "src/generated/outgoing.server.ts")?.content ?? "";
  expect(module).toContain('target: "orderFeed",');
  expect(module).toContain("queueCall(tx, {");
  // The record by its API names: the reference by id, no document.
  expect(module).toContain("customer: row.customerId ?? null,");
  expect(module).not.toContain("receipt: row");
  const schema = files.find((f) => f.path === "src/db/schema.ts")?.content ?? "";
  expect(schema).toContain('export const outgoingCall = sqliteTable(\n  "outgoing_call"');
});

/** An app with a timer and an outgoing section of these lines, each entry to the target `feed`. */
const marked = (lines: string, more = "") =>
  validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Desk }
models:
  Case:
    fields:
      title: string!
      phone: string
      status: open | urgent | closed
      dueAt: datetime
${more}
timers:
  overdue: { on: Case, where: { status: open }, at: dueAt }
  stale: { on: Case, where: { status: open }, at: dueAt }
outgoing:
${lines}
pages:
  cases: { crud: Case }
`,
  });
const marks = (lines: string, more?: string): Record<string, string> => {
  const { ir, diagnostics } = marked(lines, more);
  if (!ir) throw new Error(JSON.stringify(diagnostics));
  return Object.fromEntries(ir.outgoing.map((o) => [o.name, entryMark(ir, o as never)]));
};

test("an entry's mark is the same until the entry sends something else, or at another time", () => {
  const entry = (rest: string) => `  told: { ${rest}, to: feed }`;
  const said = "when: Case created, where: { status: urgent }, show: [title, status]";
  const mark = marks(entry(said)).told as string;
  // Written down: a release that changes it stops every target that is limited to it.
  expect(mark).toBe("e6ef25fde6fc0bafffb231a969997508");
  // The order things are written in, a field that is not sent and another entry change nothing.
  expect(
    marks(entry("show: [status, title], where: { status: urgent }, when: Case created")).told,
  ).toBe(mark);
  expect(marks(entry(said), "      email: email").told).toBe(mark);
  expect(marks(`${entry(said)}\n  other: { when: Case deleted, to: feed }`).told).toBe(mark);
  const others = [
    "when: Case changed, where: { status: urgent }, show: [title, status]",
    "when: Case deleted, where: { status: urgent }, show: [title, status]",
    "when: Case created, show: [title, status]",
    "when: Case created, where: { status: [urgent, open] }, show: [title, status]",
    "when: Case created, where: { status: urgent }, show: [title, status, phone]",
    "when: Case created, where: { status: urgent }, show: none",
    "when: Case created, where: { status: urgent }",
    "when: overdue, show: [title, status]",
    "when: stale, show: [title, status]",
    "when: Case changed, where: { status: urgent }, show: [title, status], previous: true",
    "when: Case changed, where: { status: urgent }, show: [title, status], fields: [title]",
  ].map((rest) => marks(entry(rest)).told);
  expect(new Set([mark, ...others]).size).toBe(others.length + 1);
  // A timer's own rule is part of it: which records it comes for, and when.
  const { ir: timed } = marked(entry("when: overdue, show: [title]"));
  if (!timed) throw new Error("not valid");
  const rule = { ...timed, timers: timed.timers.map((x) => ({ ...x, where: undefined })) };
  expect(entryMark(rule, timed.outgoing[0] as never)).not.toBe(
    entryMark(timed, timed.outgoing[0] as never),
  );
  // Its name and its target are part of it.
  expect(marks(`  said: { ${said}, to: feed }`).said).not.toBe(mark);
  expect(marks(`  told: { ${said}, to: other }`).told).not.toBe(mark);
  // A sent field that becomes another type sends something else under the same name.
  const typed = (type: string) =>
    marks("  told: { when: Case created, show: [detail], to: feed }", `      detail: ${type}`).told;
  const types = ["int", "decimal", "string", "text", "email", "phone", "date", "datetime", "bool"];
  types.push("open | closed", "open | closed | urgent", "User");
  expect(new Set(types.map(typed)).size).toBe(types.length);
  // So a yes to a number lets no address through, nor a yes to two choices a third.
  const { notAllowed } = kit as unknown as {
    notAllowed(call: { entry: string; model: string; body: string }, only: string): unknown;
  };
  const tried = (type: string, approved: string) =>
    notAllowed(
      { entry: "told", model: "Case", body: JSON.stringify({ mark: typed(type) }) },
      typed(approved) as string,
    );
  expect(tried("int", "int")).toBeUndefined();
  for (const [now, approved] of [
    ["email", "int"],
    ["string", "int"],
    ["open | closed | urgent", "open | closed"],
  ] as const)
    expect(tried(now, approved)).toMatch(/not one of/);
  // Not the order of its choices, nor what its record must hold.
  expect(typed("closed | open")).toBe(typed("open | closed"));
  expect(typed("int!")).toBe(typed("int"));
  // Without `show` everything is sent, so a new field makes another mark.
  const all = "when: Case created";
  expect(marks(entry(all), "      email: email").told).not.toBe(marks(entry(all)).told);
});

test("the mark goes with the call, after what the call had before, and --explain names it", () => {
  const { ir: spec } = marked("  told: { when: Case created, show: [title], to: feed }");
  if (!spec) throw new Error("not valid");
  const mark = entryMark(spec, spec.outgoing[0] as never);
  const files = generateApp(spec, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  const module = files.find((f) => f.path === "src/generated/outgoing.server.ts")?.content ?? "";
  expect(module).toContain(`mark: "${mark}"`);
  expect(module).toMatch(
    /JSON\.stringify\(\{ event: entry\.name, model, happened: what, at: .*, mark: entry\.mark \}\)/,
  );
  expect(marksExplained(spec)).toEqual([
    `outgoing told: its mark is ${mark}, for OUTGOING_FEED_ONLY`,
  ]);
});

test("what a target may be sent: the marks in ONLY, from SINCE on; a limit that says nothing lets nothing through", () => {
  const { notAllowed } = kit as unknown as {
    notAllowed(
      call: { entry: string; model: string | null; body: string },
      only?: string,
      since?: string,
    ): string | undefined;
  };
  const at = "2027-01-05T08:00:00.000Z";
  const call = (body: object, model: string | null = "Case", entry = "told") => ({
    entry,
    model,
    body: JSON.stringify(body),
  });
  const own = call({ at, mark: "aa" });
  for (const [only, since] of [
    [undefined, undefined],
    ["aa", undefined],
    ["bb, aa", undefined],
    ["bb\naa\n", at],
    [undefined, "2027-01-05T10:00:00+02:00"],
  ])
    expect(notAllowed(own, only, since)).toBeUndefined();
  for (const only of ["", " ", "bb", "a", "aaa"])
    expect(notAllowed(own, only)).toMatch(/not one of/);
  // Without a mark, as one queued before there were any.
  expect(notAllowed(call({ at }), "aa")).toMatch(/not one of/);
  expect(notAllowed(call({ at }), "undefined")).toMatch(/not one of/);
  expect(notAllowed(own, undefined, "2027-01-05T08:00:00.001Z")).toMatch(/before the time/);
  expect(notAllowed(call({ mark: "aa" }), "aa", at)).toMatch(/before the time/);
  for (const since of ["", "soon", "2027-01-05", "2027-01-05T08:00:00", "1"])
    expect(notAllowed(own, "aa", since)).toMatch(/cannot be read/);
  // Code's own call may write any mark and time into its body; a custom action's has no mark.
  const code = call({ at, mark: "aa" }, null, "tell");
  expect(notAllowed(code)).toBeUndefined();
  expect(notAllowed(code, "aa")).toMatch(/outgoing section/);
  expect(notAllowed(code, undefined, at)).toMatch(/outgoing section/);
  const action = call({ at, input: {}, mark: "aa" }, null, "merged");
  expect(notAllowed(action, "aa")).toMatch(/not one of/);
  expect(notAllowed(action, undefined, at)).toBeUndefined();
  expect(notAllowed({ ...own, body: "{" }, "aa")).toMatch(/cannot be read/);
  expect(notAllowed({ ...own, body: "null" }, "aa")).toMatch(/not one of/);
});

test("a target's settings, and the addresses the guard refuses", () => {
  const { targetSettings, privateAddress } = kit as unknown as {
    targetSettings(t: string): { url: string; secret: string };
    privateAddress(ip: string): boolean;
  };
  expect(targetSettings("statusFeed")).toEqual({
    url: "OUTGOING_STATUSFEED_URL",
    secret: "OUTGOING_STATUSFEED_SECRET",
    only: "OUTGOING_STATUSFEED_ONLY",
    since: "OUTGOING_STATUSFEED_SINCE",
  });
  for (const ip of [
    "127.0.0.1",
    "10.1.2.3",
    "172.20.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "fd00::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    // IPv4 carried in IPv6, as URL and dns.lookup write it (C, #404): loopback, the metadata
    // service, a home network; and NAT64, the old form, more reserved ranges.
    "::ffff:7f00:1",
    "::ffff:a9fe:a9fe",
    "::ffff:c0a8:101",
    "64:ff9b::7f00:1",
    "::7f00:1",
    "198.18.0.1",
    "203.0.113.5",
    "2001:db8::1",
    // The same written out longer, which a pattern on the short form missed.
    "0:0:0:0:0:ffff:7f00:1",
    "0000:0000:0000:0000:0000:ffff:127.0.0.1",
    "0:0:0:0:0:0:0:1",
    "FE80:0:0:0:0:0:0:1",
    // With a zone, through 6to4 or Teredo, or not an address at all.
    "fe80::1%eth0",
    "2002:7f00:1::1",
    "2001:0:4136:e378::1",
    "1::2::3",
    // Nine groups, the local NAT64 prefix, and the translated form.
    "1:2:3:4:5:6:7:8::9",
    "64:ff9b:1::7f00:1",
    "::ffff:0:127.0.0.1",
    "not an address",
  ])
    expect(privateAddress(ip), ip).toBe(true);
  for (const ip of [
    "93.184.216.34",
    "172.32.0.1",
    "2606:4700::1111",
    "8.8.8.8",
    "::ffff:5db8:d822",
  ])
    expect(privateAddress(ip), ip).toBe(false);
});

test("a custom action's entries are told once it returns: its input and output, no record", () => {
  const custom = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Shop }
models:
  Customer:
    fields: { name: string! }
actions:
  importCustomers:
    custom: true
    input: { file: string! }
    output: { added: int }
outgoing:
  imported: { when: importCustomers, to: crmFeed }
  importMailed: { when: importCustomers, to: mail, recipient: admin }
pages:
  customers: { crud: Customer }
`,
  }).ir as SpecIR;
  const files = generateApp(custom, {
    smithableVersion: "0.0.0",
    auth: validateAuth(
      {
        path: "smithable.auth.yml",
        text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\n",
      },
      custom,
    ).auth as AuthIR,
    content: emptyContent(),
  });
  const module = files.find((f) => f.path === "src/generated/outgoing.server.ts")?.content ?? "";
  expect(module).toContain('export const TARGETS = ["crmFeed"] as const;');
  expect(module).toContain("export function outgoingAfter(");
  expect(module).toContain(
    "body: JSON.stringify({ event: entry.name, action, at: new Date().toISOString(), input, output: output ?? null }),",
  );
  expect(module).toContain(
    'fields: (input, output) => [["File", shownValue(input?.file)], ["Added", shownValue(output?.added)]],',
  );
  const action =
    files.find((f) => f.path === "src/generated/actions/import-customers.server.ts")?.content ?? "";
  expect(action).toContain(
    'db.transaction((tx) => outgoingAfter(tx, viewer, "importCustomers", data, output));',
  );
  // The kit's tell for src/custom code comes with the outbox, and the outbox's record is optional.
  expect(files.some((f) => f.path === "src/kit/tell.server.ts")).toBe(true);
  const schema = files.find((f) => f.path === "src/db/schema.ts")?.content ?? "";
  expect(schema).not.toContain("recordId: integer().notNull()");
});

test("push and texts are sent through the kit (notifications.md §4, §5)", () => {
  const placed = ir.outgoing.find((o) => o.name === "orderPlaced");
  if (!placed) throw new Error("orderPlaced");
  const spec: SpecIR = {
    ...ir,
    outgoing: [
      { ...placed, name: "orderPushed", to: "push", channels: ["push"] },
      { ...placed, name: "orderBoth", to: "mail", channels: ["mail", "push"] },
      { ...placed, name: "orderTexted", to: "sms", channels: ["sms"] },
    ],
  };
  const files = generateApp(spec, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  const module = files.find((f) => f.path === "src/generated/outgoing.server.ts")?.content ?? "";
  const push = files.find((f) => f.path === "src/generated/push.ts")?.content ?? "";
  const sms = files.find((f) => f.path === "src/generated/sms.ts")?.content ?? "";
  for (const writer of [
    push.slice(push.indexOf("export const setPushNotification")),
    sms.slice(sms.indexOf("async function writer()")),
  ]) {
    expect(writer).toContain("if (!viewer.proven) throw new AccessDenied(true);");
    expect(writer.indexOf("!viewer.proven")).toBeLessThan(writer.indexOf("writeAllowed(viewer"));
  }
  // Pushed only: a push, and no mail.
  expect(module).toMatch(/name: "orderPushed",[\s\S]*?push: true,\n\s*mail: false,/);
  // Both: pushed and mailed.
  expect(module).toMatch(/name: "orderBoth",[\s\S]*?push: true,\n\s*\},/);
  expect(module).toContain("if (entry.push) queuePush(tx, viewer, happening, told);");
  expect(module).toContain("pushReaders({");
  // Texted only: a text, and no mail (notifications.md §5).
  expect(module).toMatch(/name: "orderTexted",[\s\S]*?sms: true,\n\s*mail: false,/);
  expect(module).toContain("if (entry.sms) queueSms(tx, viewer, happening, told);");
  const all = files.map((f) => f.content).join("\n");
  expect(all).not.toContain("OUTGOING_PUSH");
  expect(files.some((f) => f.path === "src/kit/push.server.ts")).toBe(true);
  expect(all).toContain('sqliteTable(\n  "push_subscriptions"');
});

test("a page called events and the app's own stream each have their address (T5355)", () => {
  const spec = `smithable: 0.1
app: { name: Yard }
models:
  Event:
    fields: { title: string!, email: email }
pages:
  events: { crud: Event }
outgoing:
  eventMade: { when: Event created, to: mail, recipient: email }
`;
  const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\nroles: { admin: all, member: { pages: all } }\n",
    },
    ir,
  ).auth as AuthIR;
  const files = new Map(
    generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() }).map((f) => [
      f.path,
      f.content,
    ]),
  );
  // The router gives a page's address to the page alone: a stream there was never reached.
  expect([...files.keys()].filter((f) => f.startsWith("src/routes/events")).sort()).toEqual([
    "src/routes/events/$id.tsx",
    "src/routes/events/index.tsx",
    "src/routes/events/new.tsx",
  ]);
  expect(files.get("src/routes/api/live.ts")).toContain('createFileRoute("/api/live")');
  expect(files.get("src/kit/Live.tsx")).toContain('new EventSource("/api/live")');
});
