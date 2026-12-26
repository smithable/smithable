import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { db } from "#/db";
import { sheets } from "#/db/schema";
import { runApprove, runApproveMany } from "#/generated/actions/approve.server";
import { runCheck } from "#/generated/actions/check.server";
import { runSettle } from "#/generated/actions/settle.server";
import { AccessDenied, type Viewer } from "#/kit/access";
import { caller } from "#/kit/testing";
import { w } from "#/kit/words";

// A key is a role and no person: what says who runs it (ME() in the spec) is a person's to run.
const admin = caller("admin");
const key: Viewer = { id: "key:1", name: "Import", email: "", role: "admin" };
const sheet = () =>
  db
    .insert(sheets)
    .values({ note: "Week 1", status: "draft", workerId: caller("worker").id })
    .returning()
    .get().id;
const now = (id: number) => db.select().from(sheets).where(eq(sheets.id, id)).get();

test("a key is refused an action that says who runs it, whatever its role, and told that a person must", async () => {
  const id = sheet();
  // By its condition (worker: not ME()), and by what it sets (checker: ME()).
  for (const run of [runApprove, runCheck]) {
    const refused = await run(key, id).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(AccessDenied);
    expect((refused as Error).message).toBe(w.needsPerson);
  }
  await runApproveMany(key, [id]);
  expect(now(id)).toMatchObject({ status: "draft", checkerId: null });
});

test("a person with the same role runs it, and the key an action that names nobody", async () => {
  const [approved, settled] = [sheet(), sheet()];
  await runCheck(admin, approved);
  await runApprove(admin, approved);
  expect(now(approved)).toMatchObject({ status: "approved", checkerId: admin.id });
  await runSettle(key, settled);
  expect(now(settled)?.status).toBe("approved");
});
