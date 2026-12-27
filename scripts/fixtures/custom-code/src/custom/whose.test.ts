import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { db } from "#/db";
import { calls, rentals, renters, sites, visits } from "#/db/schema";
import { runHandOver, runHandOverMany } from "#/generated/actions/hand-over.server";
import { runSendBack } from "#/generated/actions/send-back.server";
import { rentalData } from "#/generated/rental.server";
import { visitData } from "#/generated/visit.server";
import { AccessDenied, type Viewer } from "#/kit/access";
import { caller } from "#/kit/testing";

const site = (name: string) => db.insert(sites).values({ name }).returning().get().id;

test("a visit is saved by its technician with the site and the people they may not choose, and not moved to another", async () => {
  const [viewer, admin] = [caller("sales"), caller("admin")];
  const [kept, other] = [site("North"), site("South")];
  const visit = db
    .insert(visits)
    .values({ title: "Yearly", siteId: kept, technicianId: viewer.id, checkerId: admin.id })
    .returning()
    .get();
  const own = { siteId: kept, technicianId: viewer.id, checkerId: admin.id };
  const sent = { title: "Yearly", ...own, report: "Done" };
  expect(await visitData.update(viewer, visit.id, sent)).toMatchObject({
    report: "Done",
    ...own,
  });
  const moved = visitData.update(viewer, visit.id, { ...sent, siteId: other });
  await expect(moved).rejects.toThrow(AccessDenied);
  // Whose it is never passes on by them, whatever is sent.
  const given = await visitData.update(viewer, visit.id, { ...sent, technicianId: admin.id });
  expect(given.technicianId).toBe(viewer.id);
});

test("a role that is not given the people leaves them as they are, and names nobody", async () => {
  const [mine, own, admin] = [caller("sales"), caller("sales"), { ...caller("admin") }];
  // As a request has them: a copy is no caller, which only your own code is given.
  const viewer: Viewer = { ...mine };
  const required = { title: "First", siteId: site("West"), technicianId: viewer.id };
  const add = (who: Viewer, people: { checkerId: string; helperId?: string | null }) =>
    visitData.create(who, { ...required, technicianId: who.id, ...people } as never);
  const refused = (does: Promise<unknown>) =>
    expect(does).rejects.toThrow("Your role may not choose");

  // A new one: not even themselves, since the field may say who approves.
  await refused(add(viewer, { checkerId: admin.id }));
  await refused(add(viewer, { checkerId: viewer.id }));
  // A key acts by its role, and a caller made by hand is none the app handed out.
  const key = (role: string): Viewer => ({ id: "key:1", name: "Sync", email: "", role });
  await refused(add(key("sales"), { checkerId: admin.id }));
  await refused(add(Object.freeze({ ...mine }) as typeof mine, { checkerId: admin.id }));
  const visit = await add(admin, { checkerId: admin.id });
  db.update(visits).set({ technicianId: viewer.id }).where(eq(visits.id, visit.id)).run();

  // A change: the one it has, or left out; another, themselves or nobody is refused, whole.
  await visitData.update(viewer, visit.id, {
    title: "Second",
    checkerId: admin.id,
    helperId: null,
  });
  await refused(visitData.update(viewer, visit.id, { title: "Third", checkerId: viewer.id }));
  await refused(visitData.update(viewer, visit.id, () => ({ helperId: viewer.id })));
  await visitData.update(admin, visit.id, { helperId: admin.id });
  await refused(visitData.update(viewer, visit.id, { helperId: null }));
  const now = () => db.select().from(visits).where(eq(visits.id, visit.id)).get();
  expect(now()).toMatchObject({ title: "Second", checkerId: admin.id, helperId: admin.id });

  // An action that asks: the visit's own person and nobody for the call it adds, or it is refused.
  const asked = (checkerId: string, taker: string | null) => ({ checkerId, "Call.takerId": taker });
  await refused(runHandOver(viewer, visit.id, asked(viewer.id, null)));
  await refused(runHandOver(viewer, visit.id, asked(admin.id, admin.id)));
  await expect(runHandOverMany(viewer, [visit.id], asked(viewer.id, null))).rejects.toThrow(
    'Visit "Second": Your role may not choose',
  );
  expect(db.select().from(calls).where(eq(calls.visitId, visit.id)).all()).toEqual([]);
  await runHandOver(viewer, visit.id, asked(admin.id, null));
  // The app's own choice in an action is no choice of theirs.
  await runSendBack(viewer, visit.id);
  expect(now()).toMatchObject({ checkerId: admin.id, helperId: viewer.id });

  // Who may change every visit chooses, and so does your own code for whomever it runs.
  await runHandOver(admin, visit.id, asked(own.id, own.id));
  expect(now()).toMatchObject({ checkerId: own.id });
  await visitData.update(mine, visit.id, { helperId: own.id });
  expect(now()).toMatchObject({ helperId: own.id });
  await visitData.update(key("admin"), visit.id, { helperId: admin.id });
  expect(now()).toMatchObject({ helperId: admin.id });
});

test("the people a visit can be given to are named for who may change every visit, and nobody else", () => {
  const admin = caller("admin");
  expect(visitData.people(admin)?.map((p) => p.value)).toContain(admin.id);
  expect(visitData.people(caller("sales"))).toBeNull();
});

test("a rental is the renter's, not that of who wrote it down", () => {
  const [admin, member] = [caller("admin"), caller("sales")];
  const renter = db
    .insert(renters)
    .values({ name: "R", email: member.email.toLowerCase() } as never)
    .returning()
    .get();
  const rental = db
    .insert(rentals)
    .values({ title: "Tent", renterId: renter.id, ownerId: admin.id })
    .returning()
    .get();
  const mine = (viewer: Viewer) =>
    db
      .select()
      .from(rentals)
      .where(rentalData.belongTo(viewer))
      .all()
      .map((r) => r.id);
  expect(mine(member)).toEqual([rental.id]);
  expect(mine(admin)).toEqual([]);
  expect(mine({ ...member, proven: false })).toEqual([]);
});
