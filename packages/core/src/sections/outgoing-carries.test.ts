import { expect, test } from "vitest";
import { applyOperation, type ProjectFiles } from "../apply.js";
import { validateAuth } from "../auth.js";
import { appCard } from "../card.js";
import { renderCard } from "../card-render.js";
import { emptyContent } from "../content.js";
import { validateSpec } from "../spec.js";
import { verificationBefore } from "../verification.js";
import { carriesExplained } from "./outgoing.js";

const SPEC = `smithable: 0.1
app: { name: Salon }
models:
  Booking:
    fields:
      day: date!
      phone: phone
      photo: picture
      ssn: string
      twice: { type: int, formula: seats * 2 }
      seats: int
pages:
  bookings: { crud: Booking }
timers:
  morning: { every: day, at: "06:30" }
outgoing:
  bookingMade: { when: Booking created, to: mail, recipient: owner }
  named: { when: Booking created, to: mail, recipient: owner, show: [day] }
  textOnly: { when: Booking deleted, to: mail, recipient: admin, show: none }
  pushed: { when: Booking created, to: push, recipient: admin }
  ledger: { when: Booking changed, to: ledgerHook, previous: true }
  ledgerDay: { when: Booking created, to: ledgerHook, show: [day] }
  ledgerId: { when: Booking deleted, to: ledgerHook, show: none }
  today: { when: morning, to: mail, recipient: admin, list: { model: Booking, columns: [day] } }
`;
const AUTH = `smithableAuth: 0.1
signIn:
  providers: [email]
defaultAccess: private
roles:
  admin: {}
  member:
    pages: [bookings]
    read: [Booking]
    create: [Booking]
defaultRole: member
`;
const files: ProjectFiles = { spec: SPEC, auth: AUTH };

const irOf = (spec: string) => {
  const { ir, diagnostics } = validateSpec({ path: "smithable.yml", text: spec });
  if (!ir) throw new Error(JSON.stringify(diagnostics));
  return ir;
};

/** The change's words on what leaves the app, and the spec after it. */
function after(op: string, args: Record<string, unknown>) {
  const result = applyOperation(files, op, args as never);
  if (!result.ok) throw new Error(result.message);
  const v = verificationBefore(files, result, {
    base: "b",
    environment: { where: "local", engine: "test" },
    depth: "change",
  });
  return {
    says: v.consequences.filter((c) => c.about === "outside" && c.model).map((c) => c.says),
    outside: v.checks.find((c) => c.id === "outside")?.state,
    ir: irOf(result.files.spec),
  };
}

const RULE =
  "by rule: every field that may leave the app, one added later too; show names them instead";

test("each entry says whom it tells, which fields go and what settled them", () => {
  expect(carriesExplained(irOf(SPEC))).toEqual([
    `outgoing bookingMade: mails its owner, with day, phone, seats (${RULE})`,
    "outgoing named: mails its owner, with day (show)",
    "outgoing textOnly: mails every admin, with the text alone (show: none)",
    "outgoing pushed: pushes to every admin, with its subject alone (a push and a text carry no fields)",
    // A call says which record it is, whatever its show.
    `outgoing ledger: tells ledger hook, with its id, day, phone, seats, and when it was created and updated, and what the changed ones were before (${RULE})`,
    "outgoing ledgerDay: tells ledger hook, with its id, day (show)",
    "outgoing ledgerId: tells ledger hook, with its id alone (show: none)",
    "outgoing today: mails every admin, with day (columns)",
  ]);
});

test("a field added to the model is named where it will go, though no entry changed", () => {
  const added = after("addField", { model: "Booking", field: "internalNote", type: "text" });
  expect(added.says).toEqual([
    "The mail bookingMade to the record's owner will list Internal note.",
    "The call ledger to ledger hook will send Internal note.",
  ]);
  expect(added.outside).toBe("not-run");
  expect(carriesExplained(added.ir)[0]).toBe(
    `outgoing bookingMade: mails its owner, with day, phone, seats, internalNote (${RULE})`,
  );
});

test("a field that may not leave the app changes nothing outside", () => {
  const added = after("addField", { model: "Booking", field: "scan", type: "picture" });
  expect(added.says).toEqual([]);
  expect(added.outside).toBe("not-configured");
});

test("a renamed field, one with another type and one removed are named too", () => {
  expect(after("renameField", { model: "Booking", from: "phone", to: "mobile" }).says).toEqual([
    "The mail bookingMade to the record's owner will list Phone as Mobile.",
    "The call ledger to ledger hook will send Phone as Mobile.",
  ]);
  // A name that looks sensitive stays in the app from then on.
  expect(
    after("renameField", { model: "Booking", from: "phone", to: "passportNumber" }).says,
  ).toEqual([
    "The mail bookingMade to the record's owner will no longer list Phone.",
    "The call ledger to ledger hook will no longer send Phone.",
  ]);
  expect(after("changeField", { model: "Booking", field: "seats", type: "money" }).says).toEqual([
    "The mail bookingMade to the record's owner will list Seats (now money).",
    "The call ledger to ledger hook will send Seats (now money).",
  ]);
  expect(after("removeField", { model: "Booking", field: "phone" }).says).toEqual([
    "The mail bookingMade to the record's owner will no longer list Phone.",
    "The call ledger to ledger hook will no longer send Phone.",
  ]);
});

test("a renamed model carries the same as before", () => {
  expect(after("renameModel", { from: "Booking", to: "Visit" }).says).toEqual([]);
});

test("the app card names the fields that go when the entry names none", () => {
  const ir = irOf(SPEC);
  const { auth } = validateAuth({ path: "smithable.auth.yml", text: AUTH }, ir);
  if (!auth) throw new Error("Invalid fixture");
  const text = [{ name: "smithable.yml", text: SPEC }];
  const card = renderCard(appCard({ ir, auth, content: emptyContent(), files: text }), "md");
  expect(card).toContain("Fields that go: Day, Phone and Seats.");
  expect(card).toContain("Fields that go: ID, Day, Phone, Seats, Created at and Updated at.");
  expect(card).toContain("Fields that go: ID and Day.");
  expect(card).toContain("Fields that go: ID.");
});
