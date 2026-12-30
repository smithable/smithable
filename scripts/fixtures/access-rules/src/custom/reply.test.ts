// A reply and what it changes on its record are one step, on a real database (T5599).
import { and, eq, sql } from "drizzle-orm";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { db } from "#/db";
import { auditLog, mailThreads, messages, requests } from "#/db/schema";
import { Route } from "#/routes/incoming/support";

beforeAll(() => {
  vi.stubEnv("INCOMING_SUPPORT_SECRET", "a-secret");
});
afterEach(() => db.run(sql`drop trigger if exists stops`));

const { POST } = (
  Route.options.server as unknown as {
    handlers: { POST: (c: { request: Request }) => Promise<Response> };
  }
).handlers;
let sent = 0;
/** Ada's answer to a request, as the mail service passes it on; the same mail again with its id. */
const answers = (id: number, more: object = {}, messageId = `<answer-${++sent}@example.test>`) =>
  POST({
    request: new Request("https://app.example.test/incoming/support", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer a-secret" },
      body: JSON.stringify({
        from: "Ada <ada@example.test>",
        subject: `Re: Lost key [Rules #${id}]`,
        text: "It is still lost.",
        messageId,
        ...more,
      }),
    }),
  });
const request = (archived = false) =>
  db
    .insert(requests)
    .values({ title: "Lost key", email: "ada@example.test", state: "closed", archived })
    .returning()
    .get().id;
const stateOf = (id: number) => db.select().from(requests).where(eq(requests.id, id)).get()?.state;
const replies = (id: number) =>
  db.select().from(messages).where(eq(messages.requestId, id)).all().length;
const kept = (id: number) =>
  db.select().from(mailThreads).where(eq(mailThreads.recordId, id)).all().length;
const said = (id: number) =>
  db
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.action, "reply changed nothing"), eq(auditLog.recordId, id)))
    .all();

test("a reply joins its request and opens it again (T5599)", async () => {
  const id = request();
  expect((await answers(id)).status).toBe(201);
  expect([replies(id), stateOf(id), kept(id), said(id).length]).toEqual([1, "open", 1, 0]);
});

test("a change that is refused leaves the reply, and Activity says so on the request (T5599)", async () => {
  const id = request(true);
  expect((await answers(id)).status).toBe(201);
  expect([replies(id), stateOf(id), kept(id)]).toEqual([1, "closed", 1]);
  const lines = said(id);
  expect(lines).toHaveLength(1);
  expect(lines[0]).toMatchObject({ model: "Request", details: { error: expect.any(String) } });
});

test.each(["insert on mail_threads", "update on requests"])(
  "a fault during %s rolls back the reply and a retry applies it once",
  async (step) => {
    const id = request();
    db.run(
      sql`create trigger stops before ${sql.raw(step)} begin select raise(abort, 'stopped'); end`,
    );
    const key = `<retry-${id}@example.test>`;
    expect((await answers(id, {}, key)).status).toBe(500);
    expect([replies(id), stateOf(id), kept(id)]).toEqual([0, "closed", 0]);
    db.run(sql`drop trigger stops`);
    expect((await answers(id, {}, key)).status).toBe(201);
    expect((await answers(id, {}, key)).status).toBe(200);
    expect([replies(id), stateOf(id), kept(id)]).toEqual([1, "open", 1]);
  },
);

test("an automatic answer joins and changes nothing, and nothing is said of it (T5599)", async () => {
  const id = request();
  expect((await answers(id, { autoSubmitted: "auto-replied" })).status).toBe(201);
  expect([replies(id), stateOf(id), said(id).length]).toEqual([1, "closed", 0]);
});
