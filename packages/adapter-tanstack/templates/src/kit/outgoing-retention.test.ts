// A call that has begun its transport must not be pruned while the transport is pending.
import { eq } from "drizzle-orm";
import { afterEach, expect, test, vi } from "vitest";
import { db } from "#/db";
import { auditLog, outgoingCall } from "#/db/schema";
import { pruneAudit } from "./audit.server";

const transport = vi.hoisted(() => ({ started: () => {}, finish: (_status: number) => {} }));
vi.mock("./call.server", async (original: () => Promise<typeof import("./call.server")>) => ({
  ...(await original()),
  post: () =>
    new Promise<number>((resolve) => {
      transport.finish = resolve;
      transport.started();
    }),
}));

import { sendDue } from "./outgoing.server";

afterEach(() => {
  delete process.env.OUTGOING_RETENTIONTEST_URL;
  delete process.env.OUTGOING_RETENTIONTEST_SECRET;
  db.delete(outgoingCall).where(eq(outgoingCall.target, "retentiontest")).run();
  db.delete(auditLog).where(eq(auditLog.model, "RetentionTest")).run();
});

test("pruning leaves a waiting call alone while its transport is under way", async () => {
  const now = Date.now(),
    day = 24 * 60 * 60 * 1000;
  process.env.OUTGOING_RETENTIONTEST_URL = "https://example.test/";
  process.env.OUTGOING_RETENTIONTEST_SECRET = "test-secret";
  const id = db
    .insert(outgoingCall)
    .values({
      createdAt: new Date(now - 91 * day),
      entry: "test",
      model: "RetentionTest",
      target: "retentiontest",
      body: "{}",
      error: "waiting for its address",
      nextAt: new Date(now - 1000),
    })
    .returning()
    .get().id;
  const started = new Promise<void>((resolve) => {
    transport.started = resolve;
  });
  const sending = sendDue(now);
  await started;
  try {
    pruneAudit(now, { client: 90, lines: 365 });
    expect(db.select().from(outgoingCall).where(eq(outgoingCall.id, id)).get()).toBeDefined();
  } finally {
    transport.finish(200);
    await sending;
  }
  expect(db.select().from(outgoingCall).where(eq(outgoingCall.id, id)).get()?.sentAt).toBeTruthy();
});
