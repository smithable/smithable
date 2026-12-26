import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

const SPEC = `smithable: 0.1
app: { name: Barbers, timezone: Europe/Mariehamn }
models:
  Service:
    fields: { name: string!, minutes: int!, price: money }
  Barber:
    fields: { name: string!, phone: phone }
    schedule:
      hours: { mon-fri: "09:00-17:00", sat: "10:00-14:00" }
      breaks: "12:00-12:30"
      gap: 10
      away: TimeOff
  TimeOff:
    fields: { barber: Barber!, from: datetime!, until: datetime!, note: string }
  Appointment:
    fields:
      service: Service!
      barber: Barber!
      startsAt: datetime!
      name: string!
      status: { type: requested | confirmed | cancelled, by: app }
    occupies:
      resource: barber
      starts: startsAt
      duration: service.minutes
      while: { status: [requested, confirmed] }
      cancelUntil: 12h
pages:
  appointments: { crud: Appointment }
  day: { calendar: { model: Appointment, starts: startsAt, duration: service.minutes } }
  barbers: { crud: Barber }
`;
const generate = (text: string) => {
  const ir = validateSpec({ path: "smithable.yml", text }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\nroles: { member: { pages: [appointments], create: [Appointment] } }\npublic: { read: [Service, Barber] }\n",
    },
    ir,
  ).auth as AuthIR;
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  return (path: string) => files.find((f) => f.path === path)?.content;
};
const file = generate(SPEC);

test("the time a record takes is checked in its write's transaction, and a move is checked again", () => {
  const data = file("src/generated/appointment.server.ts") ?? "";
  expect(data).toContain("const SCHEDULE: Schedule = {");
  expect(data).toContain(
    'const holdsTime = (row: Record<string, unknown>) => ["requested","confirmed"].includes(String(row.status));',
  );
  // The barber's appointments that hold time, with each service's minutes, and time away.
  expect(data).toContain(
    ".innerJoin(schema.services, eq(schema.services.id, schema.appointments.serviceId))",
  );
  expect(data).toContain("eq(schema.timeOffs.barberId, barberId)");
  // A create's checks, the time's among them, run in its transaction (A 153).
  expect(data).toMatch(
    /row = db\.transaction\(\(tx\) => \{\n(?:\s+guard\?\.\(tx\);\n)?\s+values = \w+\.checkCreate\(tx, viewer, values\);/,
  );
  // What is given as undefined is stored as the default, so that is what is checked.
  expect(data).toContain(
    'checkTime(tx, { status: "requested", ...Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined)) });',
  );
  expect(data).toContain('["barberId", "startsAt", "serviceId", "status"].some((k) => k in moving');
  expect(data).toContain("checkTime(tx, { ...before, ...moving }, id);");
  expect(data).toContain("throw new Conflict(`not-free:");
});

test("the picker's free times, and the owner's Cancel inside its window", () => {
  const client = file("src/generated/appointment.ts") ?? "";
  expect(client).toContain("export const appointmentTimes = createServerFn()");
  expect(client).toContain(
    'bindSlots(appointmentTimes, { resource: "barberId", length: "serviceId" })',
  );
  expect(client).toContain(
    'export const cancelOwnAppointment = createServerFn({ method: "POST" })',
  );
  const data = file("src/generated/appointment.server.ts") ?? "";
  expect(data).toContain("const closes = row.startsAt.getTime() - 720 * 60_000;");
  expect(data).toContain('{ status: "cancelled" }, "cancelled"');
  // "Anyone": every barber the viewer may read, in their order.
  expect(data).toContain(
    "db.select({ id: schema.barbers.id }).from(schema.barbers).where(barberData.readable(viewer)).orderBy(asc(schema.barbers.id))",
  );
  expect(file("src/routes/appointments/$id.tsx")).toContain(
    "<CancelOwn id={row.id} load={appointmentCancelState} cancel={cancelOwnAppointment} />",
  );
  expect(file("src/kit/Slots.tsx")).toBeDefined();
  expect(file("src/kit/slots.ts")).toBeDefined();
});

test("a booking owned by an address is cancelled by whoever proved the address", () => {
  const data = generate(
    SPEC.replace("  Appointment:\n", "  Appointment:\n    ownedBy: contact\n").replace(
      /( {2}Appointment:\n[\s\S]*? {4}fields:\n)/,
      "$1      contact: email!\n",
    ),
  )("src/generated/appointment.server.ts");
  expect(data).toContain(
    "if (!row || addressOwner(row.contact, viewer) !== viewer.id || !holdsTime(row)) return null;",
  );
  expect(file("src/generated/appointment.server.ts")).toMatch(
    /if \(!row \|\| row\.\w+ !== viewer\.id \|\| !holdsTime\(row\)\) return null;/,
  );
});

test("a start that has passed is refused, but to who may change everyone's", () => {
  const data = file("src/generated/appointment.server.ts") ?? "";
  expect(data).toContain(
    "if (row.startsAt == null || !holdsTime(row) || allows(appointmentAccess.write, viewer)) return;",
  );
  expect(data).toContain(
    'if (new Date(row.startsAt as Date | string | number).getTime() < now().getTime()) throw new Conflict("time-passed");',
  );
  // A new one, and one whose start is moved; a change of anything else asks nothing of the clock.
  // Before the free times, or the refusal would offer others that have passed.
  expect(data).toMatch(/checkPast\(viewer, \{ status: "requested".*\);\n\s+checkTime\(tx, /);
  expect(data).toMatch(
    /if \(moving\.startsAt !== undefined && .*\)\n\s+checkPast\(viewer, \{ \.\.\.before, \.\.\.moving \}\);/,
  );
});

test("time off laid over booked visits is asked about with how many, and ends after it starts", () => {
  const client = file("src/generated/time-off.ts") ?? "";
  expect(client).toContain(
    'asks: asksBooked(timeOffBooked, { resource: "barberId", from: "from", until: "until" })',
  );
  expect(client).toContain(
    "if (!allows(timeOffAccess.create, viewer) && !allows(timeOffAccess.write, viewer)) return 0;",
  );
  expect(client).toContain(
    "return appointmentData.bookedUnder(viewer, data.resource, data.from, data.until);",
  );
  expect(client).toContain('import { appointmentData } from "./appointment.server";');
  const data = file("src/generated/time-off.server.ts") ?? "";
  expect(data).toContain('throw new BadInput(w.comesAfter("Until", "From"));');
  expect(data).toContain(
    "const [from, until] = [updated.from ?? before.from, updated.until ?? before.until];",
  );
  // Only a time away asks.
  expect(file("src/generated/appointment.ts")).not.toContain("asksBooked");
  expect(file("src/generated/appointment.server.ts")).toMatch(
    /bookedUnder\(viewer: Viewer \| null, resource: number.*\n {4}if \(!barberData\.canRead\(viewer, resource\)\) return 0;/,
  );
});

test("a booking being moved is not in its own way, for who may read it", () => {
  const data = file("src/generated/appointment.server.ts") ?? "";
  expect(data).toContain(
    "const own = input.record !== undefined && appointmentData.canRead(viewer, input.record) ? input.record : undefined;",
  );
  expect(data).toContain("takenOf(db, resource, from, until, own)");
  expect(file("src/generated/appointment.ts")).toContain(
    "record: z.number().int().positive().optional() })",
  );
});

test("a length the app fills in reaches the picker, and a booking changed keeps its own", () => {
  const fixed = generate(
    SPEC.replace(
      "      name: string!\n      status",
      "      minutes: { type: int!, default: 120, by: app }\n      name: string!\n      status",
    ).replace("duration: service.minutes\n      while", "duration: minutes\n      while"),
  );
  expect(fixed("src/generated/appointment.ts")).toContain(
    'bindSlots(appointmentTimes, { resource: "barberId", length: "minutes", minutes: 120 })',
  );
  expect(fixed("src/generated/appointment.server.ts")).toContain(
    "const minutes = (own === undefined ? undefined : db.select({ n: schema.appointments.minutes }).from(schema.appointments).where(eq(schema.appointments.id, own)).get()?.n) ?? input.length;",
  );
});

test("the calendar has a day view with a column for each barber", () => {
  const route = file("src/routes/day/index.tsx") ?? "";
  expect(route).toContain("lane: row.barberId,");
  expect(route).toContain(
    'lanes: (await barberData.list(viewer)).map((r) => ({ id: r.id, title: String(r.name ?? "") })).sort((a, b) => a.id - b.id),',
  );
  expect(route).toContain("day: shaped(s.day,");
  expect(route).toContain("lanes={lanes}");
});

test("the access test books a time the schedule has, and the same time twice is refused", () => {
  const access = file("src/generated/access.test.ts") ?? "";
  // Monday 12 January 2099 opens at 09:00; a service of thirty minutes fits it.
  expect(access).toContain('startsAt: instantOf("2099-01-12T09:00", app.timeZone)');
  expect(access).toMatch(/function serviceValues[\s\S]*?minutes: 30,/);
  expect(access).toContain('describe("Appointment takes its barber\'s time", () => {');
  expect(access).toContain(".rejects.toThrow(/^not-free:/);");
});

test("without occupies, nothing of it", () => {
  const plain = generate(
    SPEC.replace(/ {4}occupies:[\s\S]*?cancelUntil: 12h\n/, "").replace(
      / {4}schedule:[\s\S]*?away: TimeOff\n/,
      "",
    ),
  );
  expect(plain("src/kit/Slots.tsx")).toBeUndefined();
  expect(plain("src/generated/appointment.server.ts")).not.toContain("checkTime");
  expect(plain("src/routes/day/index.tsx")).not.toContain("lanes");
});

test("closesChanges: every way the owner could move or release the time asks the clock; without it, nothing of it", () => {
  const CLOSES = SPEC.replace("cancelUntil: 12h\n", "cancelUntil: 12h\n      closesChanges: true\n")
    .replace(
      "pages:\n",
      "actions:\n  drop: { on: Appointment, set: { status: cancelled } }\n  confirm: { on: Appointment, when: { status: requested }, set: { status: confirmed } }\npages:\n",
    )
    .replace("{ crud: Appointment }", "{ crud: Appointment, actions: [drop, confirm] }");
  const on = generate(CLOSES);
  expect(on("src/generated/appointment.closes.ts")).toContain(
    "now().getTime() >= new Date(row.startsAt as Date).getTime() - 720 * 60_000",
  );
  const data = on("src/generated/appointment.server.ts") ?? "";
  const remove =
    "!appointmentGranted(appointmentAccess.delete, viewer) && appointmentClosed(current)";
  // One and many, each in its own transaction, and a change in the check every change passes.
  expect(data.split(remove)).toHaveLength(3);
  expect(data).toContain("if (!granted && appointmentClosed(before)) {");
  expect(data).toContain("byGrant || appointmentGranted(appointmentAccess.write, viewer)");
  // An action that releases the time asks by its own access; one that keeps it does not.
  expect(on("src/generated/actions/drop.server.ts")).toContain(
    'throw new Conflict("change-closed")',
  );
  expect(on("src/generated/actions/drop.ts")).toContain("appointmentClosed(row)) return false;");
  expect(on("src/generated/actions/confirm.server.ts")).not.toContain("change-closed");
  expect(on("src/generated/actions/confirm.ts")).not.toContain("appointmentClosed");
  // The pages: no late Delete, and the time shown unchanged in the form.
  expect(on("src/generated/appointment.ts")).toContain("closed: (!appointmentGranted(");
  expect(on("src/routes/appointments/$id.tsx")).toContain(
    'fixed={closed ? ["barberId", "startsAt", "serviceId", "status"] : undefined}',
  );
  expect(on("src/routes/appointments/index.tsx")).toContain("appointmentClosed(row)");
  // The app's own test of it, on records far ahead.
  const access = on("src/generated/access.test.ts") ?? "";
  expect(access).toContain("is closed to its owner from 12h before its start");
  expect(access).toContain('instantOf("2099-01-12T09:00", app.timeZone)');
  expect(new Date("2099-01-12T00:00:00Z").getUTCDay()).toBe(1);

  const off = generate(CLOSES.replace("closesChanges: true", "closesChanges: false"));
  const unsaid = generate(CLOSES.replace("      closesChanges: true\n", ""));
  expect(off("src/generated/appointment.closes.ts")).toBeUndefined();
  for (const path of [
    "appointment.server.ts",
    "appointment.ts",
    "actions/drop.server.ts",
    "actions/drop.ts",
    "access.test.ts",
  ]) {
    expect(off(`src/generated/${path}`)).toBe(unsaid(`src/generated/${path}`));
    expect(off(`src/generated/${path}`)).not.toMatch(/appointmentClosed|change-closed|byGrant/);
  }
});

test("closesChanges: a custom action granted by name writes through its own grant", () => {
  const custom = generate(
    SPEC.replace("cancelUntil: 12h\n", "cancelUntil: 12h\n      closesChanges: true\n").replace(
      "pages:\n",
      "actions:\n  tidy:\n    custom: true\n    touches: { writes: [Appointment] }\npages:\n",
    ),
  );
  const server = custom("src/generated/actions/tidy.server.ts") ?? "";
  expect(server).toContain(
    "appointmentData.update(accepted(viewer as Caller | null), id, values, undefined, undefined, undefined, undefined, true)",
  );
  expect(server).toContain(
    "appointmentData.remove(accepted(viewer as Caller | null), id, undefined, undefined, true)",
  );
});

test("closesChanges: an update by grant is held to the fields its contract names, a reference by its key", () => {
  const custom = generate(
    SPEC.replace("cancelUntil: 12h\n", "cancelUntil: 12h\n      closesChanges: true\n").replace(
      "pages:\n",
      "actions:\n  tidy:\n    custom: true\n    touches: { writes: [Appointment.barber] }\npages:\n",
    ),
  );
  const server = custom("src/generated/actions/tidy.server.ts") ?? "";
  expect(server).toContain('id, contracted("Appointment", "update", values), undefined');
  expect(server).toContain('{ action: "tidy", writes: { Appointment: ["barberId"] } }');
});

test("an appointment that comes back or moves with a merge finds its time free, whatever the hours are now", () => {
  const appointment = generate(
    `${SPEC.replace(/ {2}(Appointment|Barber):\n/g, "$&    trash: true\n")}actions:
  joinBarbers: { merge: Barber }
`,
  );
  const data = appointment("src/generated/appointment.server.ts") as string;
  expect(data).toContain(
    "function checkTime(tx: Tx, row: Record<string, unknown>, except?: number, was = false) {",
  );
  expect(data).toContain("fitsTime(was ? ANY_TIME : SCHEDULE,");
  expect(data).toContain("checkTime(tx, values, id, true);");
  expect(data).toContain("appointmentData.checkPlace(tx, row.id);");
  expect(data).toContain('import { now } from "#/kit/now";');
  expect(appointment("src/generated/actions/join-barbers.server.ts")).toContain(
    'if (m.model === "Appointment" && m.key === "barberId") appointmentData.checkPlace(tx, m.id);',
  );
  // Its form says how many before it is pressed, counted as the check counts.
  expect(appointment("src/generated/actions/join-barbers.server.ts")).toContain(
    'const overlaps = appointmentData.overlapping(raw.map((r) => r.id), plan.moved.filter((m) => m.model === "Appointment" && m.key === "barberId").map((m) => m.id));',
  );
  expect(appointment("src/generated/actions/join-barbers.server.ts")).toContain(
    "refused: overlaps ? w.mergeOverlaps(overlaps) : null,",
  );
  expect(data).toContain("resources.flatMap((r) => takenOf(tx, r, from, until, id))");
  // The undo of a merge too, on the other module, imported once.
  const barber = appointment("src/generated/barber.server.ts") as string;
  expect(barber).toContain('if (d.model === "Appointment") appointmentData.checkPlace(tx, d.id);');
  expect(barber.match(/^import .*\bappointmentData\b/gm)).toHaveLength(1);
  expect(appointment("src/generated/access.test.ts")).toContain(
    'expect(() => appointmentData.restore(signedIn("admin"), [trashed.id])).toThrow(/^not-free:/);',
  );
  // Without either, the check is as it was.
  expect(file("src/generated/appointment.server.ts")).not.toMatch(
    /checkPlace|ANY_TIME|overlapping/,
  );
});
