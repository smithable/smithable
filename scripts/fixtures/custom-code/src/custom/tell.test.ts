// What custom code mails through the app's own settings (docs/design/custom-code-surface.md §2).
import { desc } from "drizzle-orm";
import { expect, test } from "vitest";
import { db } from "#/db";
import { outgoingMail } from "#/db/schema";
import { tellMail } from "#/kit/tell.server";
import { caller } from "#/kit/testing";

test("tellMail queues a mail for everyone with the role", async () => {
  caller("admin");
  const before = db.select().from(outgoingMail).all().length;
  await tellMail("admin", "Late orders", "Two orders are late.");
  const [newest] = db.select().from(outgoingMail).orderBy(desc(outgoingMail.id)).all();
  expect(db.select().from(outgoingMail).all().length).toBeGreaterThan(before);
  expect(JSON.stringify(newest)).toContain("Late orders");
});
