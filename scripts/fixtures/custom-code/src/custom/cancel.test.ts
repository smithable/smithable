import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { db } from "#/db";
import { courses, renters, rooms, seats, stays } from "#/db/schema";
import { seatData } from "#/generated/seat.server";
import { stayData } from "#/generated/stay.server";
import { AccessDenied } from "#/kit/access";
import { caller } from "#/kit/testing";

test("a person's seats of one course are told apart by their guest, and one is given up at a time", async () => {
  const [viewer, other] = [caller("sales"), caller("sales")];
  const course = db.insert(courses).values({ title: "Knots" }).returning().get();
  const seat = (owner: typeof viewer, name: string) => {
    const guest = db
      .insert(renters)
      .values({ name, email: owner.email.toLowerCase() })
      .returning()
      .get();
    return db
      .insert(seats)
      .values({ courseId: course.id, guestId: guest.id, ownerId: owner.id })
      .returning()
      .get().id;
  };
  const [ada, bo] = [seat(viewer, "Ada"), seat(viewer, "Bo")];
  seat(other, "Cy");
  expect(await seatData.ownFor(viewer, course.id)).toEqual([
    { id: ada, name: "Ada" },
    { id: bo, name: "Bo" },
  ]);
  await seatData.remove(viewer, bo);
  expect(await seatData.ownFor(viewer, course.id)).toEqual([{ id: ada, name: "Ada" }]);
  expect(seatData.places(course.id).taken).toBe(2);
});

test("a stay known by an address is cancelled by whoever proved it, and by nobody else", async () => {
  const [viewer, other] = [caller("sales"), caller("sales")];
  const room = db.insert(rooms).values({ name: "Loft" }).returning().get();
  const stay = db
    .insert(stays)
    .values({
      roomId: room.id,
      startsAt: new Date("2099-01-12T09:00:00Z"),
      contact: viewer.email.toLowerCase(),
    })
    .returning()
    .get();
  const status = () => db.select().from(stays).where(eq(stays.id, stay.id)).get()?.status;
  expect(stayData.cancelState(other, stay.id)).toBeNull();
  expect(stayData.cancelState({ ...viewer, proven: false }, stay.id)).toBeNull();
  await expect(stayData.cancelOwn(other, stay.id)).rejects.toThrow(AccessDenied);
  expect(status()).toBe("booked");
  expect(stayData.cancelState(viewer, stay.id)).toEqual({ can: true, late: false });
  await stayData.cancelOwn(viewer, stay.id);
  expect(status()).toBe("cancelled");
});
