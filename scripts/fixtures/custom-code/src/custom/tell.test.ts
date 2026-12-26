// What custom code mails through the app's own settings (docs/design/custom-code-surface.md §2).
import { and, desc, eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { db } from "#/db";
import { auditLog, outgoingMail, timerRuns } from "#/db/schema";
import { runTimer, tick } from "#/generated/timers.server";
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

test("a timer's run that a stopped app left is not run again, and Activity says which (T5799)", async () => {
  caller("admin");
  const run = { timer: "morning", record: 0, due: "2026-01-05T06:30" };
  const calls = ran.length;
  db.insert(timerRuns)
    .values({ ...run, outcome: "acting", ranAt: new Date(Date.now() - 60 * 60 * 1000) })
    .run();
  await tick();
  await tick();
  expect(ran.length).toBe(calls);
  const left = db.select().from(timerRuns).where(eq(timerRuns.due, run.due)).get();
  expect(left?.outcome).toBe("given up");
  const lines = db
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.who, "timer:morning"), eq(auditLog.action, "timer given up")))
    .all();
  expect(lines.map((line) => line.details)).toEqual([
    { due: "2026-01-05 06:30", error: "started, but the app stopped: it may not have finished" },
  ]);
});
