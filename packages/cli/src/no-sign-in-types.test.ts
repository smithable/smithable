// An app without sign-in type-checks (T3691): no record has an owner there, so the generated code
// may not name a row it does not read, write an owner column, or import a file only sign-in brings.
// And a booking closed to its owner (T3699): every call of the change's check passes what it takes.
// The real compiler reads the app's own files; its packages are not installed, so what is theirs is left out.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { generateApp } from "@smithable/adapter-tanstack";
import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";

const TSC = resolve(import.meta.dirname, "../../../node_modules/.bin/tsc");

/**
 * A name not there, read before it is made, or declared and not read, a key written twice, a call with too few or too many values, a list
 * of no known kind, a field read of what cannot be there, or one of the app's own modules missing (the route tree and the stylesheet's address are the build's to make).
 */
const OWN =
  /error TS(2304|2448|6133|6192|6196|6198|1117|2554|7034|7005):|on type .never.|Cannot find module '(#|\.)(?!\/(routeTree\.gen|styles\.css\?url)')/;

const minimal = `smithable: 0.1
app: { name: Timing Shop }
models:
  Item: { fields: { name: string! } }
pages:
  items: { crud: Item }
`;

const full = `smithable: 0.1
app: { name: Counter }
models:
  Customer: { trash: true, fields: { name: string!, note: text, orders: "Order[]" } }
  Order:
    trash: true
    fields:
      title: string!
      state: open | closed
      day: date
      number: { type: int!, sequence: true }
      customer: Customer!
      lines: Line[]
  Line: { trash: true, fields: { what: string!, order: Order } }
  Plain: { fields: { name: string!, photo: picture } }
actions:
  mergeCustomers: { merge: Customer, fields: { note: append } }
  combineCustomers: { merge: Customer, into: new, fields: { note: append } }
  splitOrder: { split: Order, move: lines, copy: [title, customer] }
  sendOrder: { on: Order, confirm: true, set: { state: closed } }
  duplicate: { on: Order, copy: {}, with: [lines] }
  closeOrder:
    on: Order
    when: { state: open }
    set: { state: closed }
    add:
      Line: { what: closed }
pages:
  customers: { crud: Customer }
  orders: { crud: Order, filters: [day, state, customer] }
  lines: { crud: Line }
  plains: { crud: Plain }
`;

const closes = `smithable: 0.1
app: { name: Barbers, timezone: Europe/Mariehamn }
models:
  Service: { fields: { name: string!, minutes: int! } }
  Barber:
    fields: { name: string! }
    schedule: { hours: { mon-fri: "09:00-17:00" } }
  Visit: { trash: true, fields: { name: string!, appointments: "Appointment[]" } }
  Reminder: { fields: { text: string!, appointment: Appointment! } }
  Appointment:
    trash: true
    fields:
      service: Service!
      barber: Barber!
      visit: Visit!
      startsAt: datetime!
      phone: phone
      status: { type: requested | confirmed | cancelled, by: app }
    occupies:
      resource: barber
      starts: startsAt
      duration: service.minutes
      while: { status: [requested, confirmed] }
      cancelUntil: 12h
      closesChanges: true
actions:
  confirm: { on: Appointment, when: { status: requested }, set: { status: confirmed } }
  drop: { on: Appointment, set: { status: cancelled } }
  mergeAppointments: { merge: Appointment }
  splitVisit: { split: Visit, move: appointments, copy: [name] }
  tidy: { custom: true, input: { appointment: Appointment! }, touches: { writes: [Appointment] } }
pages:
  appointments: { crud: Appointment, actions: [confirm, drop, mergeAppointments] }
  visits: { crud: Visit }
`;

const places = `smithable: 0.1
app: { name: Studio }
models:
  Session: { trash: true, fields: { name: string!, startsAt: datetime! } }
  Series: { trash: true, fields: { name: string!, bookings: "Booking[]" } }
  Log: { fields: { text: string!, booking: Booking! } }
  Booking:
    trash: true
    fields:
      session: Session! unique
      series: Series!
      phone: phone
      status: confirmed | canceled
    capacity:
      per: session
      max: 2
      where: { status: confirmed }
      cancelUntil: 2 hours before session.startsAt
      closesChanges: true
actions:
  drop: { on: Booking, set: { status: canceled } }
  noted: { on: Booking, set: { status: canceled }, add: { Log: { text: dropped } } }
  mergeBookings: { merge: Booking }
  splitSeries: { split: Series, move: bookings, copy: [name] }
  tidy: { custom: true, input: { booking: Booking! }, touches: { writes: [Booking] } }
pages:
  bookings: { crud: Booking, actions: [drop, noted, mergeBookings] }
  series: { crud: Series }
`;

/** The compiler's own words about the app's code in files. */
function ownErrors(files: { path: string; content: string }[]): string[] {
  const dir = mkdtempSync(join(tmpdir(), "smithable-types-"));
  try {
    for (const f of files) {
      mkdirSync(dirname(join(dir, f.path)), { recursive: true });
      writeFileSync(join(dir, f.path), f.content);
    }
    // Without its packages the compiler stops at the type libraries the app names, and reads no code.
    const config = join(dir, "tsconfig.json");
    const text = readFileSync(config, "utf8");
    expect(text).toContain('"types": [');
    writeFileSync(config, text.replace(/"types": \[[^\]]*\]/, '"types": []'));
    const { stdout, error } = spawnSync(TSC, ["--noEmit", "--pretty", "false", "-p", dir], {
      cwd: dir,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    expect(error).toBeUndefined();
    // It did read the app: without its packages there is always something of theirs to report.
    expect(stdout).toMatch(
      /^src\/(generated|db)\/.*error TS2307: Cannot find module 'drizzle-orm/m,
    );
    expect(stdout).not.toContain("error TS2688");
    return stdout.split("\n").filter((line) => OWN.test(line));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function generated(
  text: string,
  pages: string,
  models: string,
  signIn = `signIn: none\npublic: { pages: [${pages}], read: [${models}], create: [${models}] }`,
) {
  const spec = validateSpec({ path: "smithable.yml", text });
  expect(spec.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const ir = spec.ir as SpecIR;
  const auth = validateAuth(
    { path: "smithable.auth.yml", text: `smithableAuth: 0.1\n${signIn}\n` },
    ir,
  ).auth as AuthIR;
  return generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
}

test.each([
  ["one model", minimal, "items", "Item"],
  [
    "trash, references and every kind of action",
    full,
    "customers, orders, lines, plains",
    "Customer, Order, Line, Plain",
  ],
])("%s", { timeout: 120_000 }, (_, text, pages, models) => {
  const files = generated(text, pages, models);
  // The compiler cannot see an unknown column without the database's types.
  for (const f of files.filter((f) => f.path.startsWith("src/generated/")))
    expect(f.content, f.path).not.toContain("ownerId");
  expect(ownErrors(files)).toEqual([]);
});

test.each([
  ["nothing locked", closes],
  [
    "a locked field",
    closes.replace("phone: phone", "phone: { type: phone, locked: { status: confirmed } }"),
  ],
])("a booking closed to its owner, %s", { timeout: 120_000 }, (_, text) => {
  const signIn =
    "signIn: { providers: [email] }\ndefaultAccess: private\nroles: { member: { pages: [appointments], create: [Appointment, Visit] } }\npublic: { read: [Service, Barber] }";
  const files = generated(text, "", "", signIn);
  for (const name of ["merge-appointments", "split-visit", "drop"])
    expect(files.map((f) => f.path)).toContain(`src/generated/actions/${name}.server.ts`);
  expect(ownErrors(files)).toEqual([]);
});

test.each([
  ["nothing locked", places],
  [
    "a locked field",
    places.replace("phone: phone", "phone: { type: phone, locked: { status: confirmed } }"),
  ],
])("a place kept by its owner, %s", { timeout: 120_000 }, (_, text) => {
  const signIn =
    "signIn: { providers: [email] }\ndefaultAccess: private\nroles: { member: { pages: [bookings], create: [Booking, Series, Log] } }\npublic: { read: [Session] }";
  const files = generated(text, "", "", signIn);
  for (const name of ["merge-bookings", "split-series", "drop", "noted"])
    expect(files.map((f) => f.path)).toContain(`src/generated/actions/${name}.server.ts`);
  expect(ownErrors(files)).toEqual([]);
});

/** An app of models and actions, each model with its list page; the first one runs the actions on its records. */
const small = (models: Record<string, string>, actions: string) => `smithable: 0.1
app: { name: Small }
models:
${Object.entries(models)
  .map(([name, body]) => `  ${name}: ${body}\n`)
  .join("")}${actions ? `actions:\n  ${actions}\n` : ""}pages:
${Object.keys(models)
  .map((name, i) => {
    const on = i ? undefined : actions.match(/^(\w+): \{ (merge|split|.*\[\])/)?.[1];
    return `  ${name.toLowerCase()}s: { crud: ${name}${on ? `, actions: [${on}]` : ""} }\n`;
  })
  .join("")}`;
const line = "{ fields: { what: string!, note: Note! } }";

// What only some apps use is named only there (T3752): each of these left a name unused.
test.each([
  [
    "a merge of a model nothing refers to",
    small({ Note: "{ fields: { text: string! } }" }, "mergeNotes: { merge: Note }"),
  ],
  [
    "a merge of a model nothing refers to, with a trash",
    small({ Note: "{ trash: true, fields: { text: string! } }" }, "mergeNotes: { merge: Note }"),
  ],
  [
    "a merge into a new record of a model nothing refers to",
    small({ Note: "{ fields: { text: string! } }" }, "mergeNotes: { merge: Note, into: new }"),
  ],
  [
    "a merge of a model without a trash that another refers to",
    small(
      { Note: '{ fields: { text: string!, lines: "Line[]" } }', Line: line },
      "mergeNotes: { merge: Note }",
    ),
  ],
  [
    "a split of a record without a trash",
    small(
      { Note: '{ fields: { text: string!, lines: "Line[]" } }', Line: line },
      "splitNote: { split: Note, move: lines, copy: [text] }",
    ),
  ],
  [
    "a custom action without a record to run on",
    small({ Note: "{ fields: { text: string! } }" }, "tidy: { custom: true }"),
  ],
  [
    "a custom action on the rows picked",
    small(
      { Note: "{ fields: { text: string! } }" },
      'tidy: { custom: true, input: { notes: "Note[]" } }',
    ),
  ],
  [
    "a custom action that asks for a text",
    small(
      { Note: "{ fields: { text: string! } }" },
      "tidy: { custom: true, input: { why: string! } }",
    ),
  ],
  [
    "a field that is locked whatever the record says",
    small({ Note: "{ fields: { text: { type: string!, locked: true } } }" }, ""),
  ],
  [
    "a field that is locked whatever the record says, trashed along with another record",
    small(
      {
        Note: '{ trash: true, fields: { text: string!, lines: "Line[]" } }',
        Line: "{ trash: true, fields: { what: { type: string!, locked: true }, note: Note! } }",
      },
      "",
    ),
  ],
])("%s", { timeout: 120_000 }, (_, text) => {
  const { models, pages } = {
    models: [...text.matchAll(/^ {2}([A-Z]\w+):/gm)].map((m) => m[1]).join(", "),
    pages: [...text.matchAll(/^ {2}([\w-]+): \{ crud/gm)].map((m) => m[1]).join(", "),
  };
  expect(ownErrors(generated(text, pages, models))).toEqual([]);
  const signedIn = "signIn: { providers: [email] }\ndefaultAccess: private";
  expect(ownErrors(generated(text, "", "", signedIn))).toEqual([]);
});

// An app that keeps no records (T4782): its activity has no record to look up, and with the landing page
// not at "/" its frame asks about no page.
test.each([
  ["at /, with sign-in", "/", "signIn: { providers: [email] }\ndefaultAccess: private"],
  ["elsewhere, with sign-in", "/welcome", "signIn: { providers: [email] }\ndefaultAccess: private"],
  ["at /, without sign-in", "/", "signIn: none"],
  ["elsewhere, without sign-in", "/welcome", "signIn: none"],
])(
  "a custom incoming call, no models and a landing page %s",
  { timeout: 120_000 },
  (_, route, signIn) => {
    const text = `smithable: 0.1
app: { name: Relay }
incoming:
  deployed: { custom: true }
pages:
  home: { route: ${route}, landing: { hero: {} } }
`;
    const files = generated(text, "", "", `${signIn}\npublic: { pages: [home] }`);
    expect(ownErrors(files)).toEqual([]);
  },
);

// An articles page with no author, date or landing page (T5049).
const rooms = `smithable: 0.1
app: { name: Rooms, timezone: Europe/Mariehamn }
models:
  House:
    fields: { name: string!, sessions: "Session[]", sessionsShown: { type: int, formula: COUNT(sessions) } }
  Session:
    window: true
    unique: [[shown, room]]
    fields:
      title: string!
      body: markdown!
      shown: { type: draft | published, required: true }
      room: { type: a | b | c, required: true }
      house: House!
pages:
  sessions: { crud: Session }
  houses: { crud: House }
  news: { articles: Session }
`;

test("an articles page with no author, date or landing page", { timeout: 120_000 }, () => {
  const signIn =
    "signIn: { providers: [email] }\ndefaultAccess: private\nroles:\n  admin: { description: Runs it. }\n  office: { pages: [sessions, houses], create: [Session, House], write: [Session], read: [Session, House] }\n  member: { pages: [sessions], create: [Session] }\ndefaultRole: member\npublic:\n  pages: [sessions, news]\n  read:\n    - House\n    - Session: { where: { shown: published, room: a } }";
  expect(ownErrors(generated(rooms, "", "", signIn))).toEqual([]);
});

// Nor an address or a window: then the reads go by the record's number alone.
test("an articles page of records with only a title and a body", { timeout: 120_000 }, () => {
  const text = `smithable: 0.1
app: { name: Notes }
models:
  Note: { fields: { title: string!, body: markdown! } }
pages:
  notes: { crud: Note }
  news: { articles: Note }
`;
  const signIn =
    "signIn: { providers: [email] }\ndefaultAccess: private\npublic: { pages: [news], read: [Note] }";
  expect(ownErrors(generated(text, "", "", signIn))).toEqual([]);
});
