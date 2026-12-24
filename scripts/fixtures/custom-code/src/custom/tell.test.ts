// What custom code mails through the app's own settings (docs/design/custom-code-surface.md §2).
import { desc } from "drizzle-orm";
import { expect, test } from "vitest";
import { db } from "#/db";
import { outgoingMail } from "#/db/schema";
import { runTimer } from "#/generated/timers.server";
import { tellMail } from "#/kit/tell.server";
import { caller } from "#/kit/testing";
import { ran } from "./actions/count-orders";

test("tellMail queues a mail for everyone with the role", async () => {
  caller("admin");
  const before = db.select().from(outgoingMail).all().length;
  await tellMail("admin", "Late orders", "Two orders are late.");
  const [newest] = db.select().from(outgoingMail).orderBy(desc(outgoingMail.id)).all();
  expect(db.select().from(outgoingMail).all().length).toBeGreaterThan(before);
  expect(JSON.stringify(newest)).toContain("Late orders");
});

test("a timer runs a custom action as its button does: as the app, and what it tells is told", async () => {
  caller("admin");
  const before = db.select().from(outgoingMail).all().length;
  await runTimer("morning");
  expect(ran).toEqual([{ by: "timer:morning", input: {} }]);
  const mails = db.select().from(outgoingMail).orderBy(desc(outgoingMail.id)).all();
  expect(mails.length).toBeGreaterThan(before);
  expect(mails[0]?.entry).toBe("counted");
});
