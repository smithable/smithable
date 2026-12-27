// Who may change a message of a conversation (docs/design/conversation.md §2), on a real database:
// the other side its own, and never ours, whoever the record says it belongs to.
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { db } from "#/db";
import { messages, requests } from "#/db/schema";
import { messageData } from "#/generated/message.server";
import { AccessDenied, type Viewer } from "#/kit/access";
import { caller } from "#/kit/testing";

const [worker, other] = [caller("worker"), caller("worker")];
/** A message on a request of the worker's, so that only the message itself decides. */
function message(ownerId: string | null, direction: "in" | "out") {
  const request = db
    .insert(requests)
    .values({ title: "Late", email: "ada@example.com", ownerId: worker.id })
    .returning()
    .get();
  return db
    .insert(messages)
    .values({ requestId: request.id, body: "Before", direction, ownerId })
    .returning()
    .get();
}
type Row = ReturnType<typeof message>;
const change = (viewer: Viewer | null, row: Row, direction: "in" | "out" = "out") =>
  messageData.update(viewer, row.id, { requestId: row.requestId, body: "After", direction });
const stored = (row: Row) => db.select().from(messages).where(eq(messages.id, row.id)).get();

test("their own on the other side is changed, and stays on it whatever is sent", async () => {
  const own = message(worker.id, "out");
  await change(worker, own, "in");
  expect(stored(own)).toMatchObject({ body: "After", direction: "out" });
});

test("one on our side, another's and a mail's are refused and left as they were", async () => {
  for (const row of [
    message(worker.id, "in"),
    message(other.id, "out"),
    message(null, "in"),
    message(null, "out"),
  ]) {
    await expect(change(worker, row)).rejects.toThrow(AccessDenied);
    expect(stored(row)).toEqual(row);
  }
});

test("a visitor changes none, a role without the grant adds none, and an administrator changes ours", async () => {
  const [own, ours] = [message(worker.id, "out"), message(null, "in")];
  await expect(change(null, own)).rejects.toThrow(AccessDenied);
  expect(stored(own)).toEqual(own);
  const values = { requestId: own.requestId, body: "New" };
  for (const role of ["viewer", "guest"])
    await expect(messageData.create(caller(role), values)).rejects.toThrow(AccessDenied);
  await change(caller("admin"), ours, "in");
  expect(stored(ours)).toMatchObject({ body: "After", direction: "in" });
});
