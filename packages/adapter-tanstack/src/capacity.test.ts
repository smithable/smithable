import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateContent,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

const spec = `smithable: 0.1
app: { name: Studio }
models:
  Session:
    fields:
      startsAt: datetime!
      capacity: int! = 12
      bookings: Booking[]
  Booking:
    fields:
      session: Session! unique
      status: confirmed | canceled
    capacity: { per: session, max: session.capacity, where: { status: confirmed } }
pages:
  sessions: { crud: Session }
  bookings: { crud: Booking }
`;
const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
const auth = validateAuth(
  {
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: private\n",
  },
  ir,
).auth as AuthIR;
const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
const file = (path: string) => files.find((f) => f.path === path)?.content ?? "";

test("the deadlines are read from the referenced record in the write's transaction; staff pass", () => {
  const timed = validateSpec({
    path: "smithable.yml",
    text: spec.replace(
      "capacity: { per: session, max: session.capacity, where: { status: confirmed } }",
      "capacity: { per: session, max: session.capacity, closes: 2 hours before session.startsAt, cancelUntil: session.startsAt }",
    ),
  }).ir as SpecIR;
  const made = generateApp(timed, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  const booking = made.find((f) => f.path === "src/generated/booking.server.ts")?.content ?? "";
  expect(booking).toContain(
    "if (!(!!viewer && (!!viewer.system || bookingAccess.write.roles.includes(viewer.role)))) {",
  );
  expect(booking).toContain("return at ? new Date(at.getTime() - 7200000) : undefined;");
  expect(booking).toContain('throw new Conflict("closed")');
  expect(booking).toContain(
    "if (!(!!viewer && (!!viewer.system || bookingAccess.delete.roles.includes(viewer.role)))) {",
  );
  expect(booking).toContain("return at ? new Date(at.getTime() - 0) : undefined;");
  expect(booking).toContain('throw new Conflict("cancel-closed")');
  // Deleting many is held to the same deadline as one (T819).
  const many = booking.slice(booking.indexOf("async removeMany("));
  expect(many.slice(0, many.indexOf("\n  },"))).toContain('throw new Conflict("cancel-closed")');
  // A change: a move or an entry into the count is checked like a new record; leaving it is a cancel.
  expect(booking).toContain("const counted = (_r: Record<string, unknown>) => true;");
  // With a where, the row is read.
  expect(file("src/generated/booking.server.ts")).toContain(
    'const counted = (r: Record<string, unknown>) => r.status === "confirmed";',
  );
  expect(booking).toContain("if (will && (moving || !was)) {");
  expect(booking).toContain(
    "if (was && !will && !moving && !(!!viewer && (!!viewer.system || bookingAccess.write.roles.includes(viewer.role)))) {",
  );
  // The places tell the block the deadlines.
  const module = made.find((f) => f.path === "src/generated/booking.ts")?.content ?? "";
  expect(module).toContain("closesAt: closesAt?.toISOString() ?? null,");
  // Without deadlines nothing of it is written.
  expect(file("src/generated/booking.server.ts")).not.toContain('Conflict("closed")');
});

test("a capacity is checked in the write's transaction, and the referenced record guards its number", () => {
  const booking = file("src/generated/booking.server.ts");
  expect(booking).toContain("row = db.transaction((tx) => {");
  expect(booking).toContain(
    'eq(schema.bookings.sessionId, values.sessionId), eq(schema.bookings.status, "confirmed")',
  );
  expect(booking).toContain("tx.select({ n: schema.sessions.capacity }).from(schema.sessions)");
  expect(booking).toContain('throw new Conflict("full")');
  expect(booking).toContain("ne(schema.bookings.id, id)");
  expect(booking).toContain(
    "error instanceof Conflict ? error : refusal(error, () => missingReference(values))",
  );
  const session = file("src/generated/session.server.ts");
  expect(session).toContain(
    "if (values.capacity < booked) throw new Conflict(`booked:$" + "{booked}`);",
  );
  expect(session).toContain(
    'eq(schema.bookings.sessionId, id), eq(schema.bookings.status, "confirmed")',
  );
  // With a where, the generated access test leaves the capacity case out (its values may not count).
  expect(file("src/generated/access.test.ts")).not.toContain("a capacity:");
});

test("the app's tests give a record the places are read from at least one, whatever its least is", () => {
  const none = validateSpec({
    path: "smithable.yml",
    text: spec.replace("capacity: int! = 12", "capacity: { type: int!, min: 0 }"),
  }).ir as SpecIR;
  const made = generateApp(none, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  const tests = made.find((f) => f.path === "src/generated/access.test.ts")?.content ?? "";
  expect(tests).toContain("capacity: 1");
  expect(tests).not.toContain("capacity: 0 ");
});

test("without a capacity nothing of it is generated", () => {
  const plain = validateSpec({
    path: "smithable.yml",
    text: spec.replace(/\n {4}capacity: \{.*\n/, "\n"),
  }).ir as SpecIR;
  const app = generateApp(plain, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  const booking = app.find((f) => f.path === "src/generated/booking.server.ts")?.content ?? "";
  // Every write has its transaction (for its audit line); the capacity's count is not in it.
  expect(booking).not.toContain("tx.select({ n: sessions.capacity })");
  expect(booking).not.toContain('Conflict("full")');
});

test("the reservation block: a session's page books and cancels through the data functions; no sample places", () => {
  // Numbers only, never whose: the places counted over every booking, and the viewer's own.
  const data = file("src/generated/booking.server.ts");
  expect(data).toContain(
    "places(sessionId: number): { taken: number; max: number; closesAt?: Date; cancelUntilAt?: Date }",
  );
  expect(data).toContain('eq(schema.bookings.status, "confirmed")');
  expect(data).toContain(
    "ownFor(viewer: Viewer, sessionId: number): Promise<{ id: number; name: string }[]>",
  );
  // Nothing tells one from another here but its number.
  // biome-ignore lint/suspicious/noTemplateCurlyInString: generated code.
  expect(data).toContain("({ id: row.id, name: `Booking #${row.id}` })");
  const module = file("src/generated/booking.ts");
  expect(module).toContain("export const bookingPlaces = createServerFn()");
  expect(module).toContain("if (!sessionData.canRead(viewer, id)) return null;");
  expect(module).toContain(
    "bookingData.create(await writer(), { sessionId: id } as BookingValues)",
  );
  const page = file("src/routes/sessions/$id.tsx");
  expect(page).toContain(
    '<Reserve id={row.id} load={bookingPlaces} book={reserveBooking} cancel={deleteBooking} texts="models.Booking.reserve" timeZone={app.timeZone} />',
  );
  expect(files.some((f) => f.path === "src/kit/Reserve.tsx")).toBe(true);
  expect(file("src/db/seed.ts")).not.toContain("db.insert(bookings)");
});

test("without sign-in there is no one to book: no block and no kit file", () => {
  const none = validateAuth(
    { path: "smithable.auth.yml", text: "smithableAuth: 0.1\nsignIn: none\n" },
    ir,
  ).auth as AuthIR;
  const open = generateApp(ir, { smithableVersion: "0.0.0", auth: none, content: emptyContent() });
  expect(open.some((f) => f.path === "src/kit/Reserve.tsx")).toBe(false);
  expect(open.find((f) => f.path === "src/routes/sessions/$id.tsx")?.content).not.toContain(
    "Reserve",
  );
});

test("the block's words come from the content file", () => {
  const content = validateContent(
    {
      path: "smithable.content.yml",
      text: "smithableContent: 0.1\nmodels:\n  Booking:\n    reserve: { book: Book a mat, full: No mats left }\n",
    },
    ir,
  ).content;
  const app = generateApp(ir, { smithableVersion: "0.0.0", auth, content });
  expect(app.find((f) => f.path === "src/routes/sessions/$id.tsx")?.content).toContain(
    'cancel={deleteBooking} bookLabel="Book a mat" fullLabel="No mats left" texts="models.Booking.reserve" timeZone={app.timeZone} />',
  );
});

test("a reference to a record that is not there is bad input naming its field, not a record in use", () => {
  const booking = file("src/generated/booking.server.ts");
  expect(booking).toContain(
    'if (values.sessionId != null && !db.select({ id: schema.sessions.id }).from(schema.sessions).where(eq(schema.sessions.id, values.sessionId as never)).get()) return "Session";',
  );
  // On an add and a change; a delete keeps "still used by other records".
  // The add with what it was given, the change with what it is in its transaction (T2187).
  expect(booking.match(/refusal\(error, \(\) => missingReference\(values\)\)/g)).toHaveLength(1);
  expect(booking.match(/refusal\(error, \(\) => missingReference\(given\)\)/g)).toHaveLength(1);
  const log = file("src/kit/log.server.ts");
  expect(log).toContain('if (!missing) return new Conflict("in-use");');
  expect(log).toContain("return new BadInput(field ? w.notThere(field) : w.someNotThere);");
});

test("closesChanges: a counted place is kept by the stored session's deadline; without it, nothing of it", () => {
  const CAPACITY =
    "capacity: { per: session, max: session.capacity, where: { status: confirmed }, cancelUntil: 2 hours before session.startsAt, closesChanges: true }";
  // A member who reads the sessions changes their own bookings.
  const members = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: private\nroles: { member: { pages: [bookings], read: [Session], create: [Booking] } }\n",
    },
    ir,
  ).auth as AuthIR;
  const app = (capacity: string) => {
    const read = validateSpec({
      path: "smithable.yml",
      text: spec
        .replace(/capacity: \{ per.*\}/, capacity)
        .replace(
          "pages:\n",
          "actions:\n  drop: { on: Booking, set: { status: canceled } }\n  confirm: { on: Booking, set: { status: confirmed } }\n  tidy: { custom: true, touches: { writes: [Booking] } }\npages:\n",
        )
        .replace("{ crud: Booking }", "{ crud: Booking, actions: [drop, confirm] }"),
    }).ir as SpecIR;
    const all = generateApp(read, {
      smithableVersion: "0.0.0",
      auth: members,
      content: emptyContent(),
    });
    return (path: string) => all.find((f) => f.path === path)?.content ?? "";
  };
  const on = app(CAPACITY);
  const data = on("src/generated/booking.server.ts");
  const role = "(!!viewer && (!!viewer.system || bookingAccess.write.roles.includes(viewer.role)))";
  expect(data).toContain("if (was && (!will || moving) && !granted) {");
  expect(data).toContain("eq(schema.sessions.id, before.sessionId)");
  expect(data).toContain('throw new Conflict(moving ? "change-closed" : "cancel-closed")');
  expect(data).toContain(`byGrant || ${role}`);
  // The place given up is asked before the one taken.
  expect(data.indexOf("!granted)")).toBeLessThan(data.indexOf("if (will && (moving || !was)) {"));
  // An action goes on by its own grant, a custom one was granted by name; a delete keeps its own.
  expect(on("src/generated/actions/drop.server.ts")).toContain(
    "drop_access.roles.includes(viewer.role))",
  );
  expect(on("src/generated/actions/tidy.server.ts")).toContain(
    "undefined, undefined, undefined, undefined, true)",
  );
  expect(on("src/generated/actions/tidy.server.ts")).toContain("remove: bookingsUse.remove,");
  // Its page: no move, no Delete, since when; the action that gives it up is not offered, the other is.
  const page = on("src/routes/bookings/$id.tsx");
  expect(page).toContain('fixed={closed ? ["sessionId", "status"] : undefined}');
  expect(page).toContain("{closedAt && <PlaceClosed at={closedAt} timeZone={app.timeZone} />}");
  expect(page).toMatch(/drop_fits\(row, viewer\) && !\(closed && !/);
  expect(page).not.toMatch(/confirm_fits\(row, viewer\) && !\(closed/);
  expect(on("src/generated/booking.ts")).toContain("bookingData.closedSince(id)");
  expect(on("src/generated/access.test.ts")).toContain(
    "Booking keeps its place from 2 hours before",
  );

  const off = app(CAPACITY.replace("closesChanges: true", "closesChanges: false"));
  const unsaid = app(CAPACITY.replace(", closesChanges: true", ""));
  for (const path of [
    "src/generated/booking.server.ts",
    "src/generated/booking.ts",
    "src/generated/actions/drop.server.ts",
    "src/generated/actions/tidy.server.ts",
    "src/generated/access.test.ts",
    "src/routes/bookings/$id.tsx",
  ]) {
    expect(off(path)).toBe(unsaid(path));
    expect(off(path)).not.toMatch(/closedSince|closedAt|change-closed|granted|byGrant/);
  }
  // Both deadlines are closed at their own moment, with the key or without.
  expect(unsaid("src/generated/booking.server.ts")).not.toContain("> cancelUntilAt.getTime()");
});

test("the access test covers the cancelling deadline whoever may read the referenced record", () => {
  const text = spec
    .replace(
      "max: session.capacity,",
      "max: session.capacity, cancelUntil: session.startsAt, closesChanges: true,",
    )
    .replace("startsAt: datetime!", "startsAt: datetime!\n      state: draft | published");
  const tested = (read: string, open: string, before = "", spec = text) => {
    const timed = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
    const access = validateAuth(
      {
        path: "smithable.auth.yml",
        text: `smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: private\nroles: { ${before}member: { pages: [bookings], ${read}create: [Booking] } }\n${open}`,
      },
      timed,
    ).auth as AuthIR;
    const made = generateApp(timed, {
      smithableVersion: "0.0.0",
      auth: access,
      content: emptyContent(),
    });
    const text = made.find((f) => f.path === "src/generated/access.test.ts")?.content ?? "";
    return text.split('describe("Booking keeps its place from session.startsAt on"')[1];
  };
  const byRole = tested("read: [Session], ", "");
  expect(byRole).toContain('rejects.toThrow("cancel-closed")');
  expect(tested("", "public: { read: [Session] }\n")).toBe(byRole);
  // The kept session's deadline is told from the other's, which is later.
  expect(byRole).toContain("startsAt: new Date(kept.startsAt.getTime() + year)");
  // Only some are public: both sessions are such ones.
  const some = tested("", "public:\n  read:\n    - Session: { where: { state: published } }\n");
  expect(some).toContain('db.update(schema.sessions).set({ state: "published" })');
  expect(some).toContain('insertSession(viewer.id, { state: "published", startsAt: new Date(');
  // Two of them share no compound key: the other one takes another value that is public, if there is one.
  const paired = text
    .replace("  Session:\n", "  Session:\n    unique: [[state, room]]\n")
    .replace("state: draft | published", "state: draft | published\n      room: a | b | c");
  const rooms = "public:\n  read:\n    - Session: { where: { state: published, room: [a, b] } }\n";
  const pair = tested("", rooms, "", paired);
  expect(pair).toContain('+ year) }, { room: ["a", "b"] })?.id;');
  expect(pair).toContain("if (other !== undefined) await bookingData.update(viewer, row.id");
  // A role that is given all of them is not held to the public ones: no move is left out.
  const all = tested("read: [Session], ", rooms, "", paired);
  expect(all).toBe(tested("read: [Session], ", "", "", paired));
  expect(all).not.toContain("if (other");
  // A role that is given the sessions comes before one that reads them as anyone does.
  const guest = "guest: { pages: [bookings], create: [Booking] }, ";
  expect(
    tested("read: [Session], ", "public: { read: [Session] }\ndefaultRole: member\n", guest),
  ).toBe(byRole);
  // Members read their own sessions only: the test's are theirs.
  expect(tested("", "")).toBe(byRole);
});

test("a counted field sent as undefined stays as stored: it frees no place and skips no check", () => {
  expect(file("src/generated/booking.server.ts")).toContain("filter(([, v]) => v !== undefined)");
});

test("a record that comes back or moves with a merge takes its place as a new one does", () => {
  const kept = `${spec.replace("  Booking:\n", "  Booking:\n    trash: true\n")}actions:
  joinSessions: { merge: Session }
`;
  const app = (given: string) => {
    const { ir: read, diagnostics } = validateSpec({ path: "smithable.yml", text: given });
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const made = generateApp(read as SpecIR, {
      smithableVersion: "0.0.0",
      auth,
      content: emptyContent(),
    });
    return (end: string) => made.find((f) => f.path.endsWith(end))?.content ?? "";
  };
  const timed = app(
    kept.replace("max: session.capacity,", "max: session.capacity, closes: session.startsAt,"),
  )("/booking.server.ts");
  const place = timed.slice(
    timed.indexOf("  checkPlace(tx:"),
    timed.indexOf("\n  },", timed.indexOf("  checkPlace(tx:")),
  );
  expect(place).toContain('throw new Conflict("closed")');
  expect(place).toContain("bookingAccess.write.roles.includes(viewer.role)");
  expect(timed).toContain("bookingData.checkPlace(tx, row.id, viewer);");
  const text = app(kept);
  const booking = text("/booking.server.ts");
  const check = booking.slice(booking.indexOf("  checkPlace(tx: Tx, id: number): void {"));
  const body = check.slice(0, check.indexOf("\n  },"));
  // Counted without itself, only when it holds a place, and not while it is in the trash.
  expect(body).toContain("if (!values || values.deletedAt) return;");
  expect(body).toContain("if (values.sessionId != null && counted(values)) {");
  expect(body).toContain("ne(schema.bookings.id, id)");
  expect(body).toContain('throw new Conflict("full");');
  // In the transaction that takes it out of the trash, after it is out.
  const restore = booking.slice(booking.indexOf("  restore(viewer"));
  const back = restore.slice(0, restore.indexOf("throw refusal(error)"));
  expect(back.indexOf("deletedAt: null")).toBeGreaterThan(0);
  expect(back.indexOf("bookingData.checkPlace(tx, row.id);")).toBeGreaterThan(
    back.indexOf("deletedAt: null"),
  );
  // A merge: what moved to the kept session, once all of it is there.
  const merge = text("/actions/join-sessions.server.ts");
  expect(merge).toContain(
    'for (const m of plan.moved) if (m.model === "Booking" && m.key === "sessionId") bookingData.checkPlace(tx, m.id);',
  );
  expect(merge.indexOf("bookingData.checkPlace")).toBeGreaterThan(merge.indexOf("checkUpdate("));
  // The app's own access test tries it on its database.
  const again =
    'expect(() => bookingData.restore(signedIn("admin"), [trashed.id])).toThrow("full");';
  const always = kept.replace(", where: { status: confirmed } }", " }");
  const trial = app(always)("/access.test.ts");
  expect(trial).toContain(again);
  // Somebody else's, so that one booking for each person is not what refuses it; left out where
  // a session may be booked once in the whole app, which would be.
  expect(trial).toContain('const trashed = insertBooking(signedIn("admin").id, {');
  expect(
    app(always.replace("session: Session! unique", "session: { type: Session!, unique: app }"))(
      "/access.test.ts",
    ),
  ).not.toContain(again);
  expect(file("src/generated/access.test.ts")).not.toContain(again);
  // Without a trash or a merge no record comes back, and nothing of it is generated.
  expect(file("src/generated/booking.server.ts")).not.toContain("checkPlace");
});

test("a new record that the where does not count takes no place; one that it counts by default does", () => {
  const booking = file("src/generated/booking.server.ts");
  const create = booking.slice(
    booking.indexOf("  checkCreate("),
    booking.indexOf("  checkUpdate("),
  );
  // The status left out is its default, the counted one.
  expect(create).toMatch(
    /const r: Record<string, unknown> = \{ status: "confirmed", .*\};\n +if \(r\.status === "confirmed"\) \{\n +const taken = /,
  );
});

test("a booking that needs more than its place is booked in its form, with the place filled in", () => {
  const make = (text: string) =>
    generateApp(validateSpec({ path: "smithable.yml", text }).ir as SpecIR, {
      smithableVersion: "0.0.0",
      auth: validateAuth(
        {
          path: "smithable.auth.yml",
          text: `smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: private\n`,
        },
        validateSpec({ path: "smithable.yml", text }).ir as SpecIR,
      ).auth as AuthIR,
      content: emptyContent(),
    });
  const child = spec
    .replace("models:\n", "models:\n  Child:\n    fields:\n      name: string!\n")
    .replace("      status: confirmed", "      child: Child!\n      status: confirmed")
    .replace("pages:\n", "pages:\n  children: { crud: Child }\n");
  const text = (files: ReturnType<typeof make>, path: string) =>
    files.find((f) => f.path === path)?.content ?? "";
  const asks = make(child);
  // Bookings of the same session are told apart by whom they are for, as the viewer may read it.
  expect(text(asks, "src/generated/booking.server.ts")).toContain(
    "name: [(row.child as Record<string, unknown> | null)?.name].filter(Boolean).join(",
  );
  const module = text(asks, "src/generated/booking.ts");
  expect(module).toContain("const own = viewer ? await bookingData.ownFor(viewer, id) : [];");
  expect(module).not.toContain("reserveBooking");
  expect(module).toContain('allows(pageAccess["bookings"], viewer)');
  const page = asks.map((f) => f.content).find((c) => c.includes("<Reserve ")) ?? "";
  expect(page).toContain("form={`/bookings/new?session=${row.id}`}");
  expect(page).not.toContain("book={");
  // Without a page to book on there is no button.
  const none = make(child.replace("  bookings: { crud: Booking }\n", ""));
  const bare = none.map((f) => f.content).find((c) => c.includes("<Reserve ")) ?? "";
  expect(bare).toContain("<Reserve ");
  expect(bare).not.toMatch(/ (book|form)=\{/);
});

test("the places are counted by the values a new record is stored with", () => {
  const staged = validateSpec({
    path: "smithable.yml",
    text: `${spec.replace("sessions: { crud: Session }", "sessions: { crud: Session }\n  desk: { crud: Booking, actions: [cancel] }").replace("  bookings: { crud: Booking }\n", "")}actions:
  cancel: { on: Booking, set: { status: canceled } }
`,
  });
  expect(staged.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const roles = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nroles:\n  admin: all\n  member: { pages: all, create: [Booking], actions: none }\npublic: { create: [Booking] }\n",
    },
    staged.ir as SpecIR,
  );
  expect(roles.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const booking =
    generateApp(staged.ir as SpecIR, {
      smithableVersion: "0.0.0",
      auth: roles.auth as AuthIR,
      content: emptyContent(),
    }).find((f) => f.path === "src/generated/booking.server.ts")?.content ?? "";
  const inserted =
    /tx\.insert\(schema\.bookings\)\.values\((.*)\)\.returning/.exec(booking)?.[1] ?? "";
  const asked = /bookingData\.checkCreate\(tx, viewer, (.*)\);/.exec(booking)?.[1] ?? "";
  // For a visitor, and for a role that does not run the action: the start value, whatever is sent.
  const fixed = inserted.match(/\.\.\.\(viewer.*?\{ status: "confirmed" \}(?: : \{\})?\)/g) ?? [];
  expect(fixed).toHaveLength(2);
  for (const entry of fixed) expect(asked).toContain(entry);
});
