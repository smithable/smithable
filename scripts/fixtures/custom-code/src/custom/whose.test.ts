import { expect, test } from "vitest";
import { db } from "#/db";
import { rentals, renters, sites, visits } from "#/db/schema";
import { rentalData } from "#/generated/rental.server";
import { visitData } from "#/generated/visit.server";
import { AccessDenied, type Viewer } from "#/kit/access";
import { caller } from "#/kit/testing";

const site = (name: string) => db.insert(sites).values({ name }).returning().get().id;

test("a visit is saved by its technician with the site they may not read, and not moved to another", async () => {
  const [viewer, kept, other] = [caller("sales"), site("North"), site("South")];
  const visit = db
    .insert(visits)
    .values({ title: "Yearly", siteId: kept, technicianId: viewer.id })
    .returning()
    .get();
  const sent = { title: "Yearly", siteId: kept, technicianId: viewer.id, report: "Done" };
  expect(await visitData.update(viewer, visit.id, sent)).toMatchObject({
    report: "Done",
    siteId: kept,
  });
  const moved = visitData.update(viewer, visit.id, { ...sent, siteId: other });
  await expect(moved).rejects.toThrow(AccessDenied);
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
