import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { db } from "#/db";
import { answers, letters } from "#/db/schema";
import { runAnswerLetter } from "#/generated/actions/answer-letter.server";
import { runKeepMain } from "#/generated/actions/keep-main.server";
import { runRedirect } from "#/generated/actions/redirect.server";
import { runTidy } from "#/generated/actions/tidy.server";
import { AccessDenied } from "#/kit/access";
import { caller } from "#/kit/testing";
import { w } from "#/kit/words";

// A formula that reads an empty address (T5811): the field is left empty, and whose the record is
// holds as for any other value.
const owner = "ada@example.test";
const letter = (values: Partial<typeof letters.$inferInsert> = {}) =>
  db
    .insert(letters)
    .values({ name: "Hello", main: "main@example.test", reply: owner, ...values })
    .returning()
    .get().id;
const now = (id: number) => db.select().from(letters).where(eq(letters.id, id)).get();
const answered = (id: number) => db.select().from(answers).where(eq(answers.letterId, id)).all();

test("an optional address, web address or phone number is stored as empty", async () => {
  const id = letter();
  await runTidy(caller("admin"), id);
  expect(now(id)).toMatchObject({ second: null, site: null, tel: null, reply: owner });
});

test("an optional date, date and time or choice is stored as empty, and a given one as it is (T6143)", async () => {
  const old = new Date("2026-01-01T08:00:00Z");
  const none = letter({ sent: old, other: "2026-01-01", mood: "plain" });
  await runTidy(caller("admin"), none);
  expect(now(none)).toMatchObject({ sent: null, other: null, mood: null });
  const due = new Date("2026-03-01T10:30:00Z");
  const both = letter({ due, day: "2026-03-31", tone: "warm" });
  await runTidy(caller("admin"), both);
  expect(now(both)).toMatchObject({ sent: due, other: "2026-04-01", mood: "warm" });
});

test("a required address refuses it, and nothing changes", async () => {
  const [none, one] = [letter({ name: "None" }), letter()];
  await expect(runKeepMain(caller("admin"), none)).rejects.toThrow(w.enterValidEmail);
  expect(now(none)?.main).toBe("main@example.test");
  await runKeepMain(caller("admin"), one);
  expect(now(one)?.main).toBe("main@example.test");
});

test("who may choose whose a record is may leave it nobody's; who only runs the action may not", async () => {
  const id = letter();
  await expect(runRedirect(caller("helper"), id)).rejects.toBeInstanceOf(AccessDenied);
  expect(now(id)?.reply).toBe(owner);
  await runRedirect(caller("admin"), id);
  expect(now(id)?.reply).toBeNull();
  // Nobody's already: it stays so, and does not become the runner's.
  await runRedirect(caller("helper"), id);
  expect(now(id)?.reply).toBeNull();
});

test("a record's own owner cannot leave it nobody's", async () => {
  const worker = caller("worker");
  const id = letter({ reply: worker.email });
  await expect(runRedirect(worker, id)).rejects.toBeInstanceOf(AccessDenied);
  expect(now(id)?.reply).toBe(worker.email);
});

test("a record added with an empty address is nobody's by who may choose, never the runner's", async () => {
  const id = letter();
  await runAnswerLetter(caller("admin"), id);
  expect(answered(id).map((a) => a.to)).toEqual([null]);
  await runAnswerLetter(caller("helper"), id).catch((error: unknown) =>
    expect(error).toBeInstanceOf(AccessDenied),
  );
  expect(answered(id).map((a) => a.to)).not.toContain(caller("helper").email);
});
